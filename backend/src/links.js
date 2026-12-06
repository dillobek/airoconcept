// Reklama havolalari: UTM + qisqa redirect (/r/<kod>) + landing uchun kuzatuv skripti (/t.js)
// Maqsad: qaysi reklamadan nechta klik → lid → o'lchov → sotuv → daromad kelganini hisoblash.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { all, get, run } from './db/index.js';
import { config } from './config.js';

export const CHANNELS = {
  instagram: { label: 'Instagram', source: 'Instagram', utm_source: 'instagram', utm_medium: 'paid_social' },
  facebook: { label: 'Facebook', source: 'Facebook', utm_source: 'facebook', utm_medium: 'paid_social' },
  telegram: { label: 'Telegram Ads', source: 'Telegram', utm_source: 'telegram', utm_medium: 'cpc' },
  google: { label: 'Google Ads', source: 'Google', utm_source: 'google', utm_medium: 'cpc' },
  youtube: { label: 'YouTube', source: 'YouTube', utm_source: 'youtube', utm_medium: 'video' },
  tiktok: { label: 'TikTok', source: 'TikTok', utm_source: 'tiktok', utm_medium: 'paid_social' },
  blogger: { label: 'Bloger / reklama posti', source: 'Instagram', utm_source: 'blogger', utm_medium: 'influencer' },
  sms: { label: 'SMS / rassilka', source: 'Sayt', utm_source: 'sms', utm_medium: 'sms' },
  offline: { label: 'Oflayn (banner, QR, flayer)', source: 'Sayt', utm_source: 'offline', utm_medium: 'qr' },
  other: { label: 'Boshqa', source: 'Sayt', utm_source: 'other', utm_medium: 'referral' },
};

const ALPHA = 'abcdefghjkmnpqrstuvwxyz23456789'; // chalkashadigan belgilarsiz (0/o, 1/l/i)
export async function newCode(len = 6) {
  for (let t = 0; t < 20; t++) {
    let c = '';
    for (let i = 0; i < len; i++) c += ALPHA[randomInt(ALPHA.length)];
    if (!(await get('SELECT 1 FROM ad_links WHERE code = ?', c))) return c;
  }
  return newCode(len + 1);
}

/** "test.uz", "https://test.uz/oshxona?x=1", "t.me/bot" → { url, domain } yoki xato */
export function normalizeTarget(input) {
  let s = String(input || '').trim();
  if (!s) throw Object.assign(new Error('Landing sahifa domenini kiriting (masalan, test.uz)'), { status: 400 });
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch { throw Object.assign(new Error('Manzil noto‘g‘ri — masalan: test.uz yoki https://test.uz/oshxona'), { status: 400 }); }
  if (!/^https?:$/.test(u.protocol) || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) || u.username || u.password) {
    throw Object.assign(new Error('Domen noto‘g‘ri — masalan: test.uz'), { status: 400 });
  }
  for (const k of [...u.searchParams.keys()]) if (/^utm_|^airo$|^ac$/.test(k)) u.searchParams.delete(k);
  u.hash = '';
  return { url: u.toString(), domain: u.hostname.replace(/^www\./, '').toLowerCase() };
}

export const isTelegramTarget = (url) => /^https?:\/\/(t\.me|telegram\.me)\/[A-Za-z0-9_]{4,}\/?(\?|$)/i.test(url);

/** Redirect manzilini qurish: UTM + airo=<kod> + ac=<klik id>; Telegram bot uchun start=ad_ln<kod> */
export function buildDest(link, clickId = null) {
  const u = new URL(link.target_url);
  if (isTelegramTarget(link.target_url)) {
    u.search = '';
    u.searchParams.set('start', `ad_ln${link.code}`);
    return u.toString();
  }
  const utm = { utm_source: link.utm_source, utm_medium: link.utm_medium, utm_campaign: link.utm_campaign, utm_content: link.utm_content, utm_term: link.utm_term };
  for (const [k, v] of Object.entries(utm)) if (v) u.searchParams.set(k, v);
  u.searchParams.set('airo', link.code);
  if (clickId) u.searchParams.set('ac', clickId);
  return u.toString();
}

export async function shortBase(req = null) {
  const s = (await get(`SELECT value FROM settings WHERE key = 'ad_short_base'`))?.value;
  if (s) return s.replace(/\/$/, '');
  try { return new URL(config.clientWebappUrl).origin; } catch { /* */ }
  return req ? `${req.protocol}://${req.get('host')}` : '';
}

const BOT_UA = /bot|crawl|spider|preview|facebookexternalhit|facebot|whatsapp|telegram|slack|discord|curl|wget|python|headless|lighthouse/i;
const salt = () => `${config.jwtSecret}:${new Date().toISOString().slice(0, 10)}`;

/** GET /r/:code */
export async function redirectHandler(req, res) {
  const code = String(req.params.code || '').toLowerCase();
  res.set('Cache-Control', 'no-store');
  if (!/^[a-z0-9]{4,12}$/.test(code)) return res.status(404).type('text').send('Havola topilmadi');
  const link = await get('SELECT * FROM ad_links WHERE code = ?', code);
  if (!link) return res.status(404).type('text').send('Havola topilmadi');
  const ua = String(req.get('user-agent') || '');
  const clickId = randomBytes(6).toString('base64url');
  if (link.active && !BOT_UA.test(ua) && req.method === 'GET') {
    try {
      const visitor = createHash('sha256').update(`${salt()}|${req.ip}|${ua}`).digest('hex').slice(0, 20);
      const since = new Date(Date.now() - 86_400_000).toISOString();
      const seen = await get('SELECT 1 FROM ad_link_clicks WHERE link_id = ? AND visitor = ? AND created_at >= ?', link.id, visitor, since);
      await run('INSERT INTO ad_link_clicks (link_id, click_id, visitor, is_unique) VALUES (?,?,?,?)', link.id, clickId, visitor, seen ? 0 : 1);
      await run(`UPDATE ad_links SET clicks = clicks + 1, unique_clicks = unique_clicks + ?, last_click_at = ? WHERE id = ?`, seen ? 0 : 1, new Date().toISOString(), link.id);
    } catch (e) { console.error('[links] click', e.message); }
  }
  res.set('Referrer-Policy', 'no-referrer-when-downgrade');
  res.redirect(302, buildDest(link, clickId));
}

/** Landing sahifa uchun kuzatuv skripti: UTM/airo ni 30 kun eslab qoladi va telefonli formalarni CRM'ga yuboradi */
export async function trackerScript(req, res) {
  const api = `${await shortBase(req)}/api/public/leads`;
  res.set({ 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': '*' });
  res.send(`/* Airoconcept CRM — reklama kuzatuvi */
(function () {
  var API = ${JSON.stringify(api)}, KEY = 'airo_attr', DAY = 864e5, a = {};
  var q = new URLSearchParams(location.search);
  ['airo', 'ac', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'gclid'].forEach(function (k) { var v = q.get(k); if (v) a[k] = v.slice(0, 200); });
  try {
    if (a.airo || a.utm_source) { a.t = Date.now(); localStorage.setItem(KEY, JSON.stringify(a)); }
    else { var s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && Date.now() - s.t < 30 * DAY) a = s; }
  } catch (e) {}
  var last = 0;
  function send(d) {
    if (Date.now() - last < 3000) return; last = Date.now();
    var body = JSON.stringify({ name: d.name, phone: d.phone, item: d.item, attr: a, page: location.href.slice(0, 300) });
    try { fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true, mode: 'cors' }); } catch (e) {}
  }
  window.airoLead = send;
  document.addEventListener('submit', function (e) {
    var f = e.target; if (!f || !f.elements || f.hasAttribute('data-airo-ignore')) return;
    function pick(re) { for (var i = 0; i < f.elements.length; i++) { var el = f.elements[i]; if (el.value && re.test((el.name || '') + ' ' + (el.id || '') + ' ' + (el.placeholder || ''))) return String(el.value); } return ''; }
    var tel = f.querySelector('input[type=tel]');
    var phone = (tel && tel.value) || pick(/phone|tel|telefon|raqam|номер/i);
    if (!phone || phone.replace(/\\D/g, '').length < 9) return;
    send({ name: pick(/name|ism|fio|имя/i) || 'Saytdan', phone: phone, item: pick(/item|product|mahsulot|xizmat|message|comment|izoh|xabar/i) || document.title });
  }, true);
})();
`);
}

/** Lid yaratishda: attr ({airo, utm_*}) → { ad_link_id, campaign_id, source, utm } */
export async function resolveAttribution(attr = {}) {
  const a = typeof attr === 'object' && attr ? attr : {};
  const clean = (v) => (v ? String(v).slice(0, 200) : null);
  const utm = Object.fromEntries(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'ac', 'fbclid', 'gclid'].map((k) => [k, clean(a[k])]).filter(([, v]) => v));
  let link = null;
  if (/^[a-z0-9]{4,12}$/.test(String(a.airo || ''))) link = await get('SELECT * FROM ad_links WHERE code = ?', String(a.airo));
  const ch = link ? CHANNELS[link.channel] : CHANNELS[String(utm.utm_source || '').toLowerCase()];
  return {
    adLinkId: link?.id ?? null,
    campaignId: link?.campaign_id ?? null,
    source: ch?.source || null,
    utm: Object.keys(utm).length ? JSON.stringify(utm) : null,
    link,
  };
}

/** Bosqich indeksi (voronka uchun): yo'qotilgan lid — qaysi bosqichda yo'qotilgan bo'lsa, shu */
export function reachIndex(lead, stageIds) {
  const st = lead.stage === 'lost' ? (lead.lost_from || 'new') : lead.stage;
  const i = stageIds.indexOf(st);
  return i < 0 ? 0 : i;
}

export const linkStatsSql = `SELECT a.*, c.name AS campaign_name, u.name AS created_by_name,
    (SELECT COUNT(*) FROM leads l WHERE l.ad_link_id = a.id) AS leads,
    (SELECT COUNT(*) FROM leads l WHERE l.ad_link_id = a.id AND (l.stage IN ('measure','measured','design','offer','negotiation','contract','won') OR l.lost_from IN ('measure','measured','design','offer','negotiation','contract'))) AS measures,
    (SELECT COUNT(*) FROM leads l WHERE l.ad_link_id = a.id AND l.stage = 'won') AS won,
    (SELECT COALESCE(SUM(o.total),0) FROM orders o JOIN leads l ON l.id = o.lead_id WHERE l.ad_link_id = a.id) AS revenue
  FROM ad_links a LEFT JOIN ad_campaigns c ON c.id = a.campaign_id LEFT JOIN users u ON u.id = a.created_by`;

export function linkView(l, base) {
  const n = (v) => Number(v || 0);
  const leads = n(l.leads); const won = n(l.won); const spend = n(l.spend); const revenue = n(l.revenue);
  return {
    id: l.id, code: l.code, name: l.name, targetUrl: l.target_url, domain: l.domain, channel: l.channel,
    channelLabel: CHANNELS[l.channel]?.label || l.channel,
    utm: { source: l.utm_source, medium: l.utm_medium, campaign: l.utm_campaign, content: l.utm_content, term: l.utm_term },
    campaignId: l.campaign_id, campaignName: l.campaign_name || null,
    shortUrl: `${base}/r/${l.code}`, fullUrl: buildDest(l), telegram: isTelegramTarget(l.target_url),
    active: !!l.active, createdAt: l.created_at, createdBy: l.created_by_name || null, lastClickAt: l.last_click_at,
    clicks: n(l.clicks), uniqueClicks: n(l.unique_clicks), leads, measures: n(l.measures), won, revenue, spend,
    cr: n(l.unique_clicks) ? Math.round((leads / n(l.unique_clicks)) * 1000) / 10 : null,
    cpl: spend && leads ? Math.round(spend / leads) : null,
    cpa: spend && won ? Math.round(spend / won) : null,
    romi: spend ? Math.round(((revenue - spend) / spend) * 100) : null,
  };
}

export async function clicksDaily(linkId, days = 30) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const tz = `to_char(created_at::timestamptz AT TIME ZONE 'Asia/Tashkent', 'YYYY-MM-DD')`;
  const [c, l] = await Promise.all([
    all(`SELECT ${tz} AS d, COUNT(*) AS n, SUM(is_unique) AS u FROM ad_link_clicks WHERE link_id = ? AND created_at >= ? GROUP BY 1`, linkId, since),
    all(`SELECT ${tz} AS d, COUNT(*) AS n FROM leads WHERE ad_link_id = ? AND created_at >= ? GROUP BY 1`, linkId, since),
  ]);
  const key = (d) => String(d).slice(0, 10);
  const cm = Object.fromEntries(c.map((r) => [key(r.d), r]));
  const lm = Object.fromEntries(l.map((r) => [key(r.d), Number(r.n)]));
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86_400_000 + 5 * 3600_000).toISOString().slice(0, 10);
    out.push({ date: d, clicks: Number(cm[d]?.n || 0), unique: Number(cm[d]?.u || 0), leads: lm[d] || 0 });
  }
  return out;
}
