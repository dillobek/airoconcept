// AI agent sozlamalari (bazadagi settings jadvalida). Kalit adminkadan kiritiladi.
import { get, run } from '../db/index.js';

/** Agent bajaradigan harakatlar va standart mustaqillik darajasi */
export const ACTIONS = {
  reply_lead: { label: 'Javobsiz lidga javob', default: 'suggest' },
  lead_task: { label: 'Lid bo‘yicha eslatma (10 daqiqa, muddat, follow-up, avans)', default: 'suggest' },
  confirm_measure: { label: 'O‘lchovni 1 kun oldin mijoz bilan tasdiqlash', default: 'suggest' },
  remind_debt: { label: 'Qarz eslatish vazifasi', default: 'suggest' },
  nudge_task: { label: 'Kechikkan vazifani eslatish', default: 'suggest' },
  create_task: { label: 'AI taklif qilgan vazifa', default: 'suggest' },
  move_lead: { label: 'AI taklif qilgan lid bosqichi', default: 'suggest' },
  pause_campaign: { label: 'Qimmat reklama kampaniyasini to‘xtatish', default: 'suggest' },
};
// Xarid / pul chiqimi hech qachon avtomatik emas — doim rahbar tasdiqlaydi.

export const PROVIDERS = {
  anthropic: { label: 'Anthropic (Claude)', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-5-5' },
  openai: { label: 'OpenAI yoki mos API', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
};

const KEYS = ['ai_enabled', 'ai_provider', 'ai_api_key', 'ai_model', 'ai_base_url', 'ai_instructions', 'ai_autonomy', 'ai_report_time'];

let cache = null;

export async function getAiConfig() {
  if (cache) return cache;
  const rows = {};
  for (const k of KEYS) rows[k] = (await get('SELECT value FROM settings WHERE key = ?', k))?.value ?? null;
  const provider = PROVIDERS[rows.ai_provider] ? rows.ai_provider : 'anthropic';
  let autonomy = {};
  try { autonomy = JSON.parse(rows.ai_autonomy || '{}'); } catch { /* */ }
  for (const [k, a] of Object.entries(ACTIONS)) if (!['suggest', 'auto', 'off'].includes(autonomy[k])) autonomy[k] = a.default;
  cache = {
    enabled: rows.ai_enabled === '1' && !!rows.ai_api_key,
    switchedOn: rows.ai_enabled === '1',
    provider,
    apiKey: rows.ai_api_key || '',
    model: rows.ai_model || PROVIDERS[provider].model,
    baseUrl: (rows.ai_base_url || PROVIDERS[provider].baseUrl).replace(/\/$/, ''),
    instructions: rows.ai_instructions || '',
    autonomy,
    reportTime: rows.ai_report_time || '',
  };
  return cache;
}

async function setKey(key, value) {
  if (value === null || value === undefined || value === '') return run('DELETE FROM settings WHERE key = ?', key);
  return run(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, key, String(value));
}

export async function saveAiConfig(b) {
  if (b.provider !== undefined) await setKey('ai_provider', PROVIDERS[b.provider] ? b.provider : 'anthropic');
  if (b.apiKey !== undefined) await setKey('ai_api_key', b.apiKey);
  if (b.model !== undefined) await setKey('ai_model', b.model);
  if (b.baseUrl !== undefined) await setKey('ai_base_url', b.baseUrl);
  if (b.instructions !== undefined) await setKey('ai_instructions', String(b.instructions).slice(0, 4000));
  if (b.enabled !== undefined) await setKey('ai_enabled', b.enabled ? '1' : '0');
  if (b.reportTime !== undefined) await setKey('ai_report_time', /^\d{2}:\d{2}$/.test(b.reportTime) ? b.reportTime : '');
  if (b.autonomy !== undefined) {
    const a = {};
    for (const k of Object.keys(ACTIONS)) if (['suggest', 'auto', 'off'].includes(b.autonomy[k])) a[k] = b.autonomy[k];
    await setKey('ai_autonomy', JSON.stringify(a));
  }
  cache = null;
  return getAiConfig();
}

export async function getSettingValue(key) { return (await get('SELECT value FROM settings WHERE key = ?', key))?.value ?? null; }
export const setSettingValue = setKey;
