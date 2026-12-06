// Telegram botni backend ichida ishga tushirish/to'xtatish.
// Token adminkadagi "Sozlamalar" bo'limidan o'zgarsa, bot o'zi qayta ishga tushadi.
import { config } from './config.js';
import { telegramState, setDefaultMenuButton } from './telegram.js';

const runner = { bot: null, token: null, status: 'stopped', username: null, error: null, startedAt: null };

export const botStatus = () => ({ status: runner.status, username: runner.username, error: runner.error, startedAt: runner.startedAt });

export async function stopBot() {
  const b = runner.bot;
  runner.bot = null; runner.token = null;
  if (b) { try { await b.stop(); } catch { /* */ } }
  Object.assign(runner, { status: 'stopped', username: null, startedAt: null });
}

/** Joriy sozlamalar bo'yicha botni (qayta) ishga tushirish */
export async function restartBot() {
  await stopBot();
  runner.error = null;
  if (process.env.BOT_IN_BACKEND === '0') { runner.status = 'disabled'; return botStatus(); }
  const { token } = telegramState();
  if (!token) return botStatus();

  let createBot, BOT_COMMANDS;
  try {
    ({ createBot, BOT_COMMANDS } = await import('../../../bot/src/bot.js'));
  } catch (e) {
    Object.assign(runner, { status: 'error', error: `Bot moduli yuklanmadi: ${e.message}` });
    return botStatus();
  }
  const bot = createBot({ token, apiUrl: `http://127.0.0.1:${config.port}/api`, botKey: config.botKey, apiRoot: config.telegramApiBase });
  runner.bot = bot; runner.token = token; runner.status = 'starting';

  bot.api.setMyCommands(BOT_COMMANDS).catch(() => {});
  setDefaultMenuButton().catch(() => {}); // hamma uchun: mijozlar ilovasi
  bot.start({
    drop_pending_updates: false,
    onStart: (me) => {
      if (runner.bot !== bot) return;
      Object.assign(runner, { status: 'running', username: me.username, startedAt: new Date().toISOString(), error: null });
      console.log(`✔ Telegram bot ishga tushdi: @${me.username}`);
    },
  }).catch((e) => {
    if (runner.bot !== bot) return; // eski bot to'xtatilgan
    const conflict = /409|Conflict/i.test(e.message);
    Object.assign(runner, {
      status: 'error',
      error: conflict
        ? 'Shu token bilan boshqa joyda bot ishlab turibdi (409). Alohida bot xizmatini to‘xtating.'
        : e.message,
    });
    console.error('[bot]', e.message);
  });
  return botStatus();
}
