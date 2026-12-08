// Telegram: sozlamalar (token adminkadan kiritiladi), xabar yuborish, WebApp initData tekshiruvi
import crypto from 'node:crypto';
import { config } from './config.js';
import { get, run } from '../db/index.js';

// Joriy holat (bazadagi sozlamalardan yuklanadi; .env dagi BOT_TOKEN — zaxira variant)
const state = { token: '', webappUrl: config.webappUrl, clientUrl: config.clientWebappUrl, username: null, source: 'none' };

export const telegramEnabled = () => !!state.token;
export const getWebappUrl = () => state.webappUrl;
export const getClientUrl = () => state.clientUrl;
export const telegramState = () => ({ ...state });

/** Server ishga tushganda: bazadan token va WebApp manzilini o'qish */
export async function loadTelegramSettings() {
  const token = (await get(`SELECT value FROM settings WHERE key = 'telegram_bot_token'`))?.value || '';
  const url = (await get(`SELECT value FROM settings WHERE key = 'telegram_webapp_url'`))?.value || '';
  const clientUrl = (await get(`SELECT value FROM settings WHERE key = 'telegram_client_url'`))?.value || '';
  const username = (await get(`SELECT value FROM settings WHERE key = 'telegram_bot_username'`))?.value || null;
  if (token) Object.assign(state, { token, username, source: 'admin' });
  else if (config.telegramToken) Object.assign(state, { token: config.telegramToken, username: null, source: 'env' });
  else Object.assign(state, { token: '', username: null, source: 'none' });
  state.webappUrl = url || config.webappUrl;
  state.clientUrl = clientUrl || config.clientWebappUrl;
  return telegramState();
}

async function saveSetting(key, value) {
  if (value === null) return run('DELETE FROM settings WHERE key = ?', key);
  return run(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, key, value);
}

/** Adminkadan saqlash. token: undefined — o'zgarmaydi, null — o'chiriladi */
export async function saveTelegramSettings({ token, username, webappUrl, clientUrl }) {
  if (token !== undefined) {
    await saveSetting('telegram_bot_token', token);
    await saveSetting('telegram_bot_username', token ? username : null);
  }
  if (webappUrl !== undefined) await saveSetting('telegram_webapp_url', webappUrl || null);
  if (clientUrl !== undefined) await saveSetting('telegram_client_url', clientUrl || null);
  return loadTelegramSettings();
}

/** Token haqiqiyligini Telegram'da tekshirish (getMe) */
export async function checkToken(token) {
  if (!/^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(token)) return { ok: false, error: 'Token formati noto‘g‘ri (masalan: 123456789:AAH...)' };
  try {
    const res = await fetch(`${config.telegramApiBase}/bot${token}/getMe`, { signal: AbortSignal.timeout(10_000) });
    const data = await res.json().catch(() => ({}));
    if (!data.ok) return { ok: false, error: data.description === 'Unauthorized' ? 'Token noto‘g‘ri yoki bekor qilingan' : (data.description || 'Telegram javob bermadi') };
    return { ok: true, username: data.result.username, name: data.result.first_name };
  } catch (e) {
    return { ok: false, error: `Telegram serveriga ulanib bo‘lmadi: ${e.message}` };
  }
}

async function api(method, body) {
  if (!state.token) return { ok: false };
  try {
    const res = await fetch(`${config.telegramApiBase}/bot${state.token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    return await res.json().catch(() => ({ ok: false }));
  } catch (e) {
    console.error(`[telegram] ${method}:`, e.message);
    return { ok: false };
  }
}

/** Telegram'ga xabar yuborish. Token bo'lmasa yoki xato bo'lsa — jim o'tadi (asosiy ish to'xtamaydi). */
export async function sendMessage(chatId, text, extra = {}) {
  if (!chatId) return false;
  const data = await api('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  if (state.token && !data.ok && data.description) console.error('[telegram] sendMessage:', data.description);
  return !!data.ok;
}

/** Xodim panelini Telegram ichida ochadigan tugma */
/** route — panel ichidagi manzil: 'crm?lead=12', 'vazifalarim?task=5', 'yozishmalar' (tugma bosilganda shu joy ochiladi) */
export const webAppUrl = (route = '') => (route ? `${state.webappUrl.replace(/#.*$/, '')}#/${route}` : state.webappUrl);
export const webAppKeyboard = (text = '🚀 Panelni ochish', route = '') => ({
  reply_markup: { inline_keyboard: [[{ text, web_app: { url: webAppUrl(route) } }]] },
});

/** Chat pastidagi doimiy "Panel" tugmasi */
export async function setMenuButton(chatId) {
  if (chatId) await api('setChatMenuButton', { chat_id: chatId, menu_button: { type: 'web_app', text: 'Panel', web_app: { url: state.webappUrl } } });
}
/** Mijozlar ilovasini ochadigan tugma */
export const clientAppKeyboard = (text = '🛋 Ilovani ochish') => ({
  reply_markup: { inline_keyboard: [[{ text, web_app: { url: state.clientUrl } }]] },
});

/** Bot bo'yicha standart menyu tugmasi — mijozlar ilovasi (xodimlarda chatga alohida "Panel" qo'yiladi) */
export async function setDefaultMenuButton() {
  await api('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Buyurtma', web_app: { url: state.clientUrl } } });
}

export async function resetMenuButton(chatId) {
  if (chatId) await api('setChatMenuButton', { chat_id: chatId, menu_button: { type: 'default' } });
}

// ================================================================ Rahbar boti (alohida token)
// Xodimlar/mijozlar boti va rahbar boti — ikki xil bot. Rahbar boti faqat rahbar va super adminlarga xizmat qiladi:
// AI bo'limlari, tizimni boshqarish, tasdiqlashlar va ogohlantirishlar shu bot orqali keladi.
const boss = { token: '', username: null, source: 'none' };
export const bossState = () => ({ ...boss });

export async function loadBossSettings() {
  const token = (await get(`SELECT value FROM settings WHERE key = 'telegram_boss_token'`))?.value || '';
  const username = (await get(`SELECT value FROM settings WHERE key = 'telegram_boss_username'`))?.value || null;
  if (token) Object.assign(boss, { token, username, source: 'admin' });
  else if (process.env.BOSS_BOT_TOKEN) Object.assign(boss, { token: process.env.BOSS_BOT_TOKEN, username: null, source: 'env' });
  else Object.assign(boss, { token: '', username: null, source: 'none' });
  return bossState();
}

export async function saveBossSettings({ token, username }) {
  await saveSetting('telegram_boss_token', token || null);
  await saveSetting('telegram_boss_username', token ? username : null);
  return loadBossSettings();
}

/** Rahbar botidan xabar (HTML). Rahbar boti ulanmagan bo'lsa — jim o'tadi. */
export async function sendBossMessage(chatId, text, extra = {}) {
  if (!boss.token || !chatId) return false;
  try {
    const res = await fetch(`${config.telegramApiBase}/bot${boss.token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra }),
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json().catch(() => ({}));
    // Rahbar botni hali /start qilmagan bo'lsa Telegram 403 qaytaradi — bu normal
    if (!data.ok && data.error_code !== 403) console.error('[boss-bot] sendMessage:', data.description);
    return !!data.ok;
  } catch (e) { console.error('[boss-bot] sendMessage:', e.message); return false; }
}

export const escHtml = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

/**
 * Telegram WebApp initData'ni tekshirish (rasmiy algoritm):
 * secret = HMAC_SHA256(key="WebAppData", data=bot_token)
 * hash   = HMAC_SHA256(key=secret, data=data_check_string)
 * Qaytaradi: { id, first_name, username, ... } yoki null
 */
export function verifyInitData(initData, maxAgeSec = 24 * 3600) {
  if (!state.token || !initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const dataCheck = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(state.token).digest();
  const calc = crypto.createHmac('sha256', secret).update(dataCheck).digest('hex');
  if (calc.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) return null;
  const authDate = Number(params.get('auth_date'));
  const ageSec = Date.now() / 1000 - authDate;
  if (!authDate || ageSec < -300 || ageSec > maxAgeSec) return null;
  try { return JSON.parse(params.get('user')); } catch { return null; }
}
