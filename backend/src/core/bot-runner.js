// Telegram botlarni backend ichida ishga tushirish/to'xtatish. Ikkita alohida bot:
//  * xodimlar/mijozlar boti — bot/src/bot.js (token: Sozlamalar → Telegram bot)
//  * rahbar boti — modules/boss/bot.js (token: Sozlamalar → Rahbar boti)
// Token adminkadan (yoki rahbar botidan) o'zgarsa, tegishli bot o'zi qayta ishga tushadi.
import { config } from './config.js';
import { telegramState, setDefaultMenuButton, bossState } from './telegram.js';

const mkRunner = () => ({ bot: null, token: null, status: 'stopped', username: null, error: null, startedAt: null });
const staff = mkRunner();
const boss = mkRunner();

const statusOf = (r) => ({ status: r.status, username: r.username, error: r.error, startedAt: r.startedAt });
export const botStatus = () => statusOf(staff);
export const bossBotStatus = () => statusOf(boss);

async function stop(r) {
  const b = r.bot;
  r.bot = null; r.token = null;
  if (b) { try { await b.stop(); } catch { /* */ } }
  Object.assign(r, { status: 'stopped', username: null, startedAt: null });
}

function launch(r, bot, label) {
  bot.start({
    drop_pending_updates: false,
    onStart: (me) => {
      if (r.bot !== bot) return;
      Object.assign(r, { status: 'running', username: me.username, startedAt: new Date().toISOString(), error: null });
      console.log(`✔ ${label} ishga tushdi: @${me.username}`);
    },
  }).catch((e) => {
    if (r.bot !== bot) return; // eski bot to'xtatilgan
    const conflict = /409|Conflict/i.test(e.message);
    Object.assign(r, {
      status: 'error',
      error: conflict ? 'Shu token bilan boshqa joyda bot ishlab turibdi (409). Boshqa xizmatni to‘xtating yoki boshqa token kiriting.' : e.message,
    });
    console.error(`[${label}]`, e.message);
  });
}

export const stopBot = () => stop(staff);
export const stopBossBot = () => stop(boss);

/** Xodimlar/mijozlar botini (qayta) ishga tushirish */
export async function restartBot() {
  await stop(staff);
  staff.error = null;
  if (process.env.BOT_IN_BACKEND === '0') { staff.status = 'disabled'; return botStatus(); }
  const { token } = telegramState();
  if (!token) return botStatus();
  if (token === bossState().token) { Object.assign(staff, { status: 'error', error: 'Rahbar boti bilan bir xil token — har biriga alohida bot oching' }); return botStatus(); }

  let createBot, BOT_COMMANDS;
  try {
    ({ createBot, BOT_COMMANDS } = await import('../../../bot/src/bot.js'));
  } catch (e) {
    Object.assign(staff, { status: 'error', error: `Bot moduli yuklanmadi: ${e.message}` });
    return botStatus();
  }
  const bot = createBot({ token, apiUrl: `http://127.0.0.1:${config.port}/api`, botKey: config.botKey, apiRoot: config.telegramApiBase });
  staff.bot = bot; staff.token = token; staff.status = 'starting';
  bot.api.setMyCommands(BOT_COMMANDS).catch(() => {});
  setDefaultMenuButton().catch(() => {}); // hamma uchun: mijozlar ilovasi
  launch(staff, bot, 'Xodimlar boti');
  return botStatus();
}

/** Rahbar botini (qayta) ishga tushirish */
export async function restartBossBot() {
  await stop(boss);
  boss.error = null;
  const { token } = bossState();
  if (!token) return bossBotStatus();
  if (token === telegramState().token) { Object.assign(boss, { status: 'error', error: 'Xodimlar boti bilan bir xil token — rahbar uchun alohida bot oching' }); return bossBotStatus(); }
  let createBossBot, BOSS_COMMANDS;
  try {
    ({ createBossBot, BOSS_COMMANDS } = await import('../modules/boss/bot.js'));
  } catch (e) {
    Object.assign(boss, { status: 'error', error: `Rahbar boti moduli yuklanmadi: ${e.message}` });
    return bossBotStatus();
  }
  const bot = createBossBot({ token, apiRoot: config.telegramApiBase });
  boss.bot = bot; boss.token = token; boss.status = 'starting';
  bot.api.setMyCommands(BOSS_COMMANDS).catch(() => {});
  launch(boss, bot, 'Rahbar boti');
  return bossBotStatus();
}
