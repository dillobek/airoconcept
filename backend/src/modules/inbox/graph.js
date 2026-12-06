// Meta (Facebook / Instagram) Graph API: sozlamalar, xabar yuborish, Lead Ads, Ads Manager
import crypto from 'node:crypto';
import { all, get, run, nowIso } from '../../db/index.js';

const KEYS = ['meta_app_secret', 'meta_verify_token', 'meta_page_id', 'meta_page_token', 'meta_ig_id', 'meta_ads_token', 'meta_ad_account', 'meta_graph_version', 'meta_api_base'];
let cache = null;

export async function getMetaConfig() {
  if (cache) return cache;
  const v = {};
  for (const k of KEYS) v[k] = (await get('SELECT value FROM settings WHERE key = ?', k))?.value || '';
  if (!v.meta_verify_token) {
    v.meta_verify_token = `airo_${crypto.randomBytes(12).toString('hex')}`;
    await run(`INSERT INTO settings (key, value) VALUES ('meta_verify_token', ?) ON CONFLICT (key) DO NOTHING`, v.meta_verify_token);
  }
  cache = {
    appSecret: v.meta_app_secret,
    verifyToken: v.meta_verify_token,
    pageId: v.meta_page_id,
    pageToken: v.meta_page_token,
    igId: v.meta_ig_id,
    adsToken: v.meta_ads_token || v.meta_page_token,
    adAccount: v.meta_ad_account.replace(/^act_/, ''),
    version: v.meta_graph_version || 'v26.0',
    base: (v.meta_api_base || 'https://graph.facebook.com').replace(/\/$/, ''),
  };
  cache.messagingReady = !!(cache.pageToken && cache.pageId);
  cache.adsReady = !!(cache.adsToken && cache.adAccount);
  return cache;
}

export async function saveMetaConfig(b) {
  const map = { appSecret: 'meta_app_secret', pageId: 'meta_page_id', pageToken: 'meta_page_token', igId: 'meta_ig_id', adsToken: 'meta_ads_token', adAccount: 'meta_ad_account', version: 'meta_graph_version', base: 'meta_api_base' };
  for (const [k, key] of Object.entries(map)) {
    if (b[k] === undefined) continue;
    const val = String(b[k] ?? '').trim();
    if (!val) await run('DELETE FROM settings WHERE key = ?', key);
    else await run(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, key, val);
  }
  cache = null;
  return getMetaConfig();
}

/** Graph API chaqiruvi */
export async function graph(path, { method = 'GET', token, params = {}, body } = {}) {
  const cfg = await getMetaConfig();
  const url = new URL(`${cfg.base}/${cfg.version}/${path.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  url.searchParams.set('access_token', token || cfg.pageToken);
  const res = await fetch(url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = new Error(`Meta: ${data.error?.message || res.status}`);
    e.status = 502; e.meta = data.error;
    throw e;
  }
  return data;
}

/** Webhook imzosini tekshirish: X-Hub-Signature-256 = sha256=HMAC(app_secret, raw body) */
export function verifySignature(rawBody, header, appSecret) {
  if (!appSecret || !rawBody || !header?.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const got = header.slice(7);
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

/** Instagram / Messenger'ga javob yuborish (Messenger Platform, sahifa tokeni bilan) */
export async function sendMetaMessage(recipientId, text) {
  const cfg = await getMetaConfig();
  if (!cfg.messagingReady) throw Object.assign(new Error('Meta ulanmagan (Sozlamalar → Meta)'), { status: 400 });
  const r = await graph(`${cfg.pageId}/messages`, {
    method: 'POST',
    body: { recipient: { id: recipientId }, messaging_type: 'RESPONSE', message: { text: String(text).slice(0, 1900) } },
  });
  return r.message_id || null;
}

/** Yozishuvchining ismi (bo'lmasa — null) */
export async function fetchProfile(channel, id) {
  try {
    const p = await graph(id, { params: { fields: channel === 'instagram' ? 'name,username' : 'first_name,last_name,name' } });
    return { name: p.name || [p.first_name, p.last_name].filter(Boolean).join(' ') || null, username: p.username || null };
  } catch { return { name: null, username: null }; }
}

/** Lead Ads formasi javoblari */
export async function fetchLeadgen(leadgenId) {
  const cfg = await getMetaConfig();
  const d = await graph(leadgenId, { params: { fields: 'field_data,created_time,ad_id,ad_name,campaign_id,campaign_name,form_id,platform' }, token: cfg.pageToken });
  const f = Object.fromEntries((d.field_data || []).map((x) => [x.name, (x.values || [])[0]]));
  return {
    name: f.full_name || [f.first_name, f.last_name].filter(Boolean).join(' ') || 'Lead Ads',
    phone: f.phone_number || f.phone || null,
    extra: Object.entries(f).filter(([k]) => !['full_name', 'first_name', 'last_name', 'phone_number', 'phone', 'email'].includes(k)).map(([k, v]) => `${k}: ${v}`).join('; '),
    campaignId: d.campaign_id || null, campaignName: d.campaign_name || null,
    platform: d.platform === 'ig' ? 'Instagram' : 'Facebook',
  };
}

const LEAD_ACTIONS = ['lead', 'onsite_conversion.lead_grouped', 'onsite_conversion.messaging_conversation_started_7d', 'offsite_conversion.fb_pixel_lead'];

/** Ads Manager'dan kampaniyalar va oxirgi 30 kun statistikasini olib, bazaga yozish */
export async function syncCampaigns() {
  const cfg = await getMetaConfig();
  if (!cfg.adsReady) throw Object.assign(new Error('Reklama kabineti ulanmagan (Sozlamalar → Meta)'), { status: 400 });
  const acc = `act_${cfg.adAccount}`;
  const account = await graph(acc, { token: cfg.adsToken, params: { fields: 'currency,name' } });
  const camps = await graph(`${acc}/campaigns`, { token: cfg.adsToken, params: { fields: 'id,name,status,effective_status,objective,daily_budget', limit: 100 } });
  const ins = await graph(`${acc}/insights`, { token: cfg.adsToken, params: { level: 'campaign', date_preset: 'last_30d', fields: 'campaign_id,spend,impressions,clicks,actions', limit: 200 } });
  const stats = Object.fromEntries((ins.data || []).map((x) => [x.campaign_id, x]));
  let n = 0;
  for (const c of camps.data || []) {
    const s = stats[c.id] || {};
    const leads = (s.actions || []).filter((a) => LEAD_ACTIONS.includes(a.action_type)).reduce((a, x) => a + Number(x.value || 0), 0);
    await run(`INSERT INTO ad_campaigns (platform, external_id, name, status, objective, daily_budget, spend, impressions, clicks, platform_leads, currency, synced_at)
      VALUES ('meta',?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT (platform, external_id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status, objective = EXCLUDED.objective,
        daily_budget = EXCLUDED.daily_budget, spend = EXCLUDED.spend, impressions = EXCLUDED.impressions, clicks = EXCLUDED.clicks,
        platform_leads = EXCLUDED.platform_leads, currency = EXCLUDED.currency, synced_at = EXCLUDED.synced_at`,
      c.id, c.name, c.effective_status === 'ACTIVE' ? 'ACTIVE' : (c.status || 'PAUSED'), c.objective || null,
      Math.round(Number(c.daily_budget || 0) / 100), Math.round(Number(s.spend || 0)), Number(s.impressions || 0), Number(s.clicks || 0), leads,
      account.currency || null, nowIso());
    n++;
  }
  return { synced: n, account: account.name, currency: account.currency };
}

/** Kampaniyani yoqish / to'xtatish */
export async function setCampaignStatus(campaignId, status) {
  const c = await get(`SELECT * FROM ad_campaigns WHERE id = ? AND platform = 'meta'`, campaignId);
  if (!c) throw Object.assign(new Error('Kampaniya topilmadi'), { status: 404 });
  if (!['ACTIVE', 'PAUSED'].includes(status)) throw Object.assign(new Error('Holat noto‘g‘ri'), { status: 400 });
  if (!c.is_demo) {
    const cfg = await getMetaConfig();
    await graph(c.external_id, { method: 'POST', token: cfg.adsToken, params: { status } });
  }
  await run('UPDATE ad_campaigns SET status = ? WHERE id = ?', status, c.id);
  return { ...c, status };
}

export async function campaignByExternal(externalId, name) {
  if (!externalId) return null;
  const c = await get(`SELECT id FROM ad_campaigns WHERE platform = 'meta' AND external_id = ?`, String(externalId));
  if (c) return c.id;
  const { id } = await run(`INSERT INTO ad_campaigns (platform, external_id, name) VALUES ('meta', ?, ?)`, String(externalId), name || `Kampaniya ${externalId}`);
  return id;
}

export { all };
