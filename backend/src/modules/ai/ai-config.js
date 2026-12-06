// AI agent sozlamalari (bazadagi settings jadvalida). Kalit adminkadan kiritiladi.
import { all, get, run } from '../../db/index.js';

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

// Provayderlar: Claude (Anthropic Messages API), Codex (OpenAI Responses API) va istalgan OpenAI-mos API
export const PROVIDERS = {
  // Sotib olingan Claude obunasi (Pro/Max/Team) — Claude Agent SDK orqali, `claude setup-token` tokeni bilan
  claude_sub: {
    label: 'Claude obuna', vendor: 'Pro / Max', api: 'agentsdk', baseUrl: '', model: 'claude-sonnet-5-5',
    keyHint: 'sk-ant-oat01-…', keyUrl: null,
    models: [
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 — tavsiya: tez va aqlli' },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 — murakkab tahlil uchun' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 — eng tez, limitni kam yeydi' },
    ],
  },
  // Sotib olingan ChatGPT obunasi (Plus/Pro/Business) — Codex CLI orqali, `codex login --device-auth`
  codex_sub: {
    label: 'Codex obuna', vendor: 'ChatGPT Plus / Pro', api: 'codexsub', baseUrl: '', model: 'gpt-5.5',
    keyHint: '', keyUrl: null,
    models: [
      { id: 'gpt-5.5', label: 'GPT-5.5 — eng kuchli (tavsiya)' },
      { id: 'gpt-5.4', label: 'GPT-5.4 — tez va aqlli' },
      { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini — eng tez, limitni kam yeydi' },
      { id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex' },
    ],
  },
  claude: {
    label: 'Claude API', vendor: 'Anthropic', api: 'anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-5-5',
    keyHint: 'sk-ant-…', keyUrl: 'https://console.anthropic.com/settings/keys',
    models: [
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 — tavsiya: tez va aqlli' },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 — murakkab tahlil uchun' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 — eng tez va arzon' },
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2 — eng kuchli' },
    ],
  },
  codex: {
    label: 'Codex API', vendor: 'OpenAI', api: 'responses', baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4-mini',
    keyHint: 'sk-…', keyUrl: 'https://platform.openai.com/api-keys',
    models: [
      { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini — tez va arzon (tavsiya)' },
      { id: 'gpt-5.4', label: 'GPT-5.4 — kuchli' },
      { id: 'gpt-5.5', label: 'GPT-5.5 — eng yangi va kuchli' },
      { id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex — kod va agent vazifalari' },
    ],
  },
  custom: {
    label: 'Boshqa API', vendor: 'OpenAI-mos', api: 'chat', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini',
    keyHint: 'sk-…', keyUrl: null, models: [],
  },
};
const LEGACY = { anthropic: 'claude', openai: 'custom' };

const BASE_KEYS = ['ai_enabled', 'ai_provider', 'ai_fallback', 'ai_instructions', 'ai_autonomy', 'ai_report_time', 'ai_api_key', 'ai_model', 'ai_base_url'];
const provKeys = (p) => [`ai_key_${p}`, `ai_model_${p}`, `ai_base_url_${p}`];

let cache = null;

async function readAll() {
  const keys = [...BASE_KEYS, ...Object.keys(PROVIDERS).flatMap(provKeys)];
  const rows = await all(`SELECT key, value FROM settings WHERE key IN (${keys.map(() => '?').join(',')})`, ...keys);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

/** Eski bitta-kalitli sozlamani yangi formatga ko'chirish (bir marta) */
async function migrateLegacy(rows) {
  if (!rows.ai_api_key) return false;
  const p = LEGACY[rows.ai_provider] || (PROVIDERS[rows.ai_provider] ? rows.ai_provider : 'claude');
  if (!rows[`ai_key_${p}`]) {
    await setKey(`ai_key_${p}`, rows.ai_api_key);
    if (rows.ai_model) await setKey(`ai_model_${p}`, rows.ai_model);
    if (rows.ai_base_url && rows.ai_base_url !== PROVIDERS[p].baseUrl) await setKey(`ai_base_url_${p}`, rows.ai_base_url);
  }
  await setKey('ai_provider', p);
  for (const k of ['ai_api_key', 'ai_model', 'ai_base_url']) await setKey(k, null);
  return true;
}

export async function getAiConfig() {
  if (cache) return cache;
  let rows = await readAll();
  if (await migrateLegacy(rows)) rows = await readAll();
  const provider = PROVIDERS[LEGACY[rows.ai_provider] || rows.ai_provider] ? (LEGACY[rows.ai_provider] || rows.ai_provider) : 'claude';
  const fallback = PROVIDERS[rows.ai_fallback] && rows.ai_fallback !== provider ? rows.ai_fallback : null;
  let autonomy = {};
  try { autonomy = JSON.parse(rows.ai_autonomy || '{}'); } catch { /* */ }
  for (const [k, a] of Object.entries(ACTIONS)) if (!['suggest', 'auto', 'off'].includes(autonomy[k])) autonomy[k] = a.default;
  const providers = Object.fromEntries(Object.entries(PROVIDERS).map(([id, p]) => [id, {
    id, api: p.api, label: p.label,
    apiKey: rows[`ai_key_${id}`] || '',
    model: rows[`ai_model_${id}`] || p.model,
    baseUrl: (rows[`ai_base_url_${id}`] || p.baseUrl).replace(/\/$/, ''),
  }]));
  const primary = providers[provider];
  cache = {
    enabled: rows.ai_enabled === '1' && !!primary.apiKey,
    switchedOn: rows.ai_enabled === '1',
    provider, fallback: fallback && providers[fallback].apiKey ? fallback : null, fallbackChoice: fallback,
    providers,
    // asosiy provayder (eski kod bilan moslik)
    apiKey: primary.apiKey, model: primary.model, baseUrl: primary.baseUrl,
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

/**
 * b.provider — asosiy, b.fallback — zaxira ('' = yo'q),
 * b.connections = { claude: { apiKey?, model?, baseUrl?, removeKey? }, codex: {...}, custom: {...} }
 */
export async function saveAiConfig(b) {
  if (b.provider !== undefined) await setKey('ai_provider', PROVIDERS[b.provider] ? b.provider : 'claude');
  if (b.fallback !== undefined) await setKey('ai_fallback', PROVIDERS[b.fallback] ? b.fallback : null);
  for (const [id, c] of Object.entries(b.connections || {})) {
    if (!PROVIDERS[id] || !c) continue;
    if (c.removeKey) await setKey(`ai_key_${id}`, null);
    else if (c.apiKey) await setKey(`ai_key_${id}`, String(c.apiKey).trim());
    if (c.model !== undefined) await setKey(`ai_model_${id}`, String(c.model).trim().slice(0, 100) || null);
    if (c.baseUrl !== undefined) await setKey(`ai_base_url_${id}`, String(c.baseUrl).trim() === PROVIDERS[id].baseUrl ? null : String(c.baseUrl).trim() || null);
  }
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
