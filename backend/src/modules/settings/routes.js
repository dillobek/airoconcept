// Tizim sozlamalari: Telegram bot tokeni va WebApp manzili (adminkadan)
import { Router } from 'express';
import { requirePerm } from '../../core/auth.js';
import { emit } from '../../core/events.js';
import { telegramState, saveTelegramSettings, checkToken, setDefaultMenuButton, bossState, saveBossSettings } from '../../core/telegram.js';
import { restartBot, stopBot, botStatus, restartBossBot, stopBossBot, bossBotStatus } from '../../core/bot-runner.js';
import { fillDemo, clearDemo, isDemoFilled } from '../../db/demo-fill.js';
import { broadcast } from '../../core/events.js';

const r = Router();
r.use(requirePerm('settings'));

const mask = (t) => (t ? `${t.split(':')[0]}:••••••••${t.slice(-4)}` : null);

function view() {
  const s = telegramState();
  return {
    configured: !!s.token,
    source: s.source,            // admin | env | none
    tokenMasked: mask(s.token),
    username: s.username || botStatus().username,
    webappUrl: s.webappUrl,
    clientUrl: s.clientUrl,
    staffLink: (s.username || botStatus().username) ? `https://t.me/${s.username || botStatus().username}?start=xodim` : null,
    clientLink: (s.username || botStatus().username) ? `https://t.me/${s.username || botStatus().username}` : null,
    bot: botStatus(),
  };
}

r.get('/telegram', (req, res) => res.json(view()));

// Token va/yoki WebApp manzilini saqlash. Token Telegram'da tekshiriladi, keyin bot qayta ishga tushadi.
r.put('/telegram', async (req, res) => {
  const b = req.body || {};
  const update = {};

  if (b.webappUrl !== undefined) {
    const url = String(b.webappUrl || '').trim();
    if (url && !/^https:\/\/[^\s]+$/i.test(url)) return res.status(400).json({ error: 'WebApp manzili https:// bilan boshlanishi kerak' });
    update.webappUrl = url;
  }
  if (b.clientUrl !== undefined) {
    const url = String(b.clientUrl || '').trim();
    if (url && !/^https:\/\/[^\s]+$/i.test(url)) return res.status(400).json({ error: 'Mijozlar ilovasi manzili https:// bilan boshlanishi kerak' });
    update.clientUrl = url;
  }
  if (b.token) {
    const token = String(b.token).trim();
    const check = await checkToken(token);
    if (!check.ok) return res.status(400).json({ error: check.error });
    update.token = token;
    update.username = check.username;
  }
  if (!Object.keys(update).length) return res.status(400).json({ error: 'O‘zgartirish yo‘q' });

  await saveTelegramSettings(update);
  if (update.token || update.webappUrl !== undefined) await restartBot();
  else if (update.clientUrl !== undefined) await setDefaultMenuButton();
  emit('settings.telegram', { actor: req.user, entity: 'settings', details: update.token ? `bot @${update.username}` : 'webapp url', scope: 'none' });
  // bot ishga tushishi uchun bir lahza kutamiz
  await new Promise((r2) => setTimeout(r2, 1500));
  res.json(view());
});

// Botni uzish (token o'chiriladi)
r.delete('/telegram', async (req, res) => {
  await saveTelegramSettings({ token: null });
  await stopBot();
  await restartBot(); // .env da zaxira token bo'lsa, o'sha bilan ishlaydi
  emit('settings.telegram', { actor: req.user, entity: 'settings', details: 'bot uzildi', scope: 'none' });
  res.json(view());
});

// Botni qayta ishga tushirish
r.post('/telegram/restart', async (req, res) => {
  await restartBot();
  await new Promise((r2) => setTimeout(r2, 1500));
  res.json(view());
});

// ---------- Rahbar boti (alohida token) ----------
function bossView() {
  const s = bossState();
  const st = bossBotStatus();
  const username = s.username || st.username;
  return { configured: !!s.token, source: s.source, tokenMasked: mask(s.token), username, link: username ? `https://t.me/${username}` : null, bot: st };
}
r.get('/telegram/boss', (req, res) => res.json(bossView()));
r.put('/telegram/boss', async (req, res) => {
  const token = String(req.body?.token || '').trim();
  if (!token) return res.status(400).json({ error: 'Tokenni kiriting' });
  if (token === telegramState().token) return res.status(400).json({ error: 'Bu xodimlar botining tokeni. Rahbar uchun @BotFather’da alohida bot oching.' });
  const check = await checkToken(token);
  if (!check.ok) return res.status(400).json({ error: check.error });
  await saveBossSettings({ token, username: check.username });
  await restartBossBot();
  emit('settings.telegram', { actor: req.user, entity: 'settings', details: `rahbar boti @${check.username}`, scope: 'none' });
  await new Promise((r2) => setTimeout(r2, 1500));
  res.json(bossView());
});
r.delete('/telegram/boss', async (req, res) => {
  await saveBossSettings({ token: null });
  await stopBossBot();
  await restartBossBot(); // .env dagi BOSS_BOT_TOKEN bo'lsa, o'sha bilan
  emit('settings.telegram', { actor: req.user, entity: 'settings', details: 'rahbar boti uzildi', scope: 'none' });
  res.json(bossView());
});
r.post('/telegram/boss/restart', async (req, res) => {
  await restartBossBot();
  await new Promise((r2) => setTimeout(r2, 1500));
  res.json(bossView());
});

// Demo ma'lumotlar: qo'shish / o'chirish (faqat is_demo belgili yozuvlar)
r.get('/demo', async (req, res) => res.json({ filled: await isDemoFilled() }));
r.post('/demo', async (req, res) => {
  const stats = await fillDemo();
  emit('demo.filled', { actor: req.user, entity: 'settings', details: JSON.stringify(stats), scope: 'none' });
  broadcast('change', { type: 'demo', scope: 'all', message: null });
  res.json(stats);
});
r.delete('/demo', async (req, res) => {
  await clearDemo();
  emit('demo.cleared', { actor: req.user, entity: 'settings', scope: 'none' });
  broadcast('change', { type: 'demo', scope: 'all', message: null });
  res.json({ ok: true });
});

export default r;
