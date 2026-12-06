// Yozishmalar: Instagram, Facebook (Messenger) va Telegram mijozlari bilan har bir xabar saqlanadi.
// Kiruvchi xabar → suhbat + xabar yoziladi → yangi suhbat bo'lsa CRM'da lid ochiladi → avto-javob qoidalari.
import { all, get, run, nowIso } from '../../db/index.js';
import { emit, broadcast } from '../../core/events.js';
import { sendMetaMessage, fetchProfile } from './graph.js';
import { sendMessage as tgSend, escHtml } from '../../core/telegram.js';
import { initLead, logActivity } from '../crm/sales.js';

export const CHANNELS = { instagram: 'Instagram', facebook: 'Facebook', telegram: 'Telegram' };

// ---------------------------------------------------------------- Avto-javob qoidalari
export const DEFAULT_RULES = {
  enabled: false,
  channels: { instagram: true, facebook: true, telegram: true },
  greeting: 'Assalomu alaykum! Airo Concept’ga yozganingiz uchun rahmat 😊 Qanday mebel kerak? Xona o‘lchami va telefon raqamingizni qoldirsangiz, menejerimiz tez orada bog‘lanadi.',
  keywords: [
    { match: 'narx, нарх, qancha, цена, сколько', reply: 'Narx o‘lcham, material va furnituraga bog‘liq. Bepul o‘lchovga yozib qo‘yaylikmi? Telefon raqamingizni qoldiring 🙌' },
    { match: 'manzil, adres, адрес, qayerda', reply: 'Showroom’imiz Andijonda. Aniq manzil va mo‘ljalni menejerimiz yuboradi — telefon raqamingizni qoldiring.' },
  ],
  phoneThanks: 'Rahmat! Raqamingizni oldik, menejerimiz tez orada qo‘ng‘iroq qiladi ✅',
  useAI: false,
  workHours: { enabled: false, from: '09:00', to: '19:00' },
  afterHours: 'Hozir ish vaqtidan tashqari. Ertalab soat 9:00 dan keyin albatta javob beramiz 🙏',
  takeoverMin: 30,
};

export async function getRules() {
  const raw = (await get(`SELECT value FROM settings WHERE key = 'inbox_auto_rules'`))?.value;
  let r = {};
  try { r = JSON.parse(raw || '{}'); } catch { /* */ }
  return { ...DEFAULT_RULES, ...r, channels: { ...DEFAULT_RULES.channels, ...(r.channels || {}) }, workHours: { ...DEFAULT_RULES.workHours, ...(r.workHours || {}) } };
}

export async function saveRules(b) {
  const cur = await getRules();
  const s = (v, max = 1000) => String(v ?? '').trim().slice(0, max);
  const next = {
    enabled: b.enabled !== undefined ? !!b.enabled : cur.enabled,
    channels: b.channels ? Object.fromEntries(Object.keys(CHANNELS).map((c) => [c, !!b.channels[c]])) : cur.channels,
    greeting: b.greeting !== undefined ? s(b.greeting) : cur.greeting,
    keywords: Array.isArray(b.keywords) ? b.keywords.map((k) => ({ match: s(k.match, 300), reply: s(k.reply) })).filter((k) => k.match && k.reply).slice(0, 30) : cur.keywords,
    phoneThanks: b.phoneThanks !== undefined ? s(b.phoneThanks) : cur.phoneThanks,
    useAI: b.useAI !== undefined ? !!b.useAI : cur.useAI,
    workHours: b.workHours ? {
      enabled: !!b.workHours.enabled,
      from: /^\d\d:\d\d$/.test(b.workHours.from) ? b.workHours.from : cur.workHours.from,
      to: /^\d\d:\d\d$/.test(b.workHours.to) ? b.workHours.to : cur.workHours.to,
    } : cur.workHours,
    afterHours: b.afterHours !== undefined ? s(b.afterHours) : cur.afterHours,
    takeoverMin: b.takeoverMin !== undefined ? Math.max(0, Math.min(1440, Number(b.takeoverMin) || 0)) : cur.takeoverMin,
  };
  await run(`INSERT INTO settings (key, value) VALUES ('inbox_auto_rules', ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, JSON.stringify(next));
  return next;
}

const PHONE_RE = /(\+?998[\s-]?)?\(?\d{2}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}/;
export const findPhone = (t) => {
  const m = String(t || '').match(PHONE_RE);
  if (!m) return null;
  const d = m[0].replace(/\D/g, '');
  return d.length >= 9 ? `+998${d.slice(-9)}` : null;
};

/** Toshkent vaqti bo'yicha ish vaqtimi */
function inWorkHours(wh, now = new Date()) {
  if (!wh.enabled) return true;
  const t = new Date(now.getTime() + 5 * 3600_000); // UTC+5
  const cur = t.getUTCHours() * 60 + t.getUTCMinutes();
  const [fh, fm] = wh.from.split(':').map(Number); const [th, tm] = wh.to.split(':').map(Number);
  const from = fh * 60 + fm; const to = th * 60 + tm;
  return from <= to ? cur >= from && cur < to : cur >= from || cur < to;
}

// ---------------------------------------------------------------- Saqlash
async function upsertConversation({ channel, externalId, name, username }) {
  const ext = String(externalId);
  let c = await get('SELECT * FROM conversations WHERE channel = ? AND external_id = ?', channel, ext);
  if (c) {
    if ((name && !c.name) || (username && !c.username)) {
      await run('UPDATE conversations SET name = COALESCE(name, ?), username = COALESCE(username, ?) WHERE id = ?', name || null, username || null, c.id);
    }
    return { conv: c, isNew: false };
  }
  if (!name && channel !== 'telegram') ({ name, username } = { ...(await fetchProfile(channel, ext)), ...(username ? { username } : {}) });
  const { id } = await run(`INSERT INTO conversations (channel, external_id, name, username) VALUES (?,?,?,?) ON CONFLICT (channel, external_id) DO NOTHING`,
    channel, ext, name || null, username || null);
  c = await get('SELECT * FROM conversations WHERE channel = ? AND external_id = ?', channel, ext);
  return { conv: c, isNew: !!id };
}

async function addMessage(convId, { direction, sender, text, externalId = null, userId = null, status = direction === 'in' ? 'received' : 'sent', error = null, unread = false }) {
  if (externalId && await get('SELECT id FROM messages WHERE external_id = ?', externalId)) return null; // takror (webhook qayta yuborgan)
  const at = nowIso();
  const { id } = await run(`INSERT INTO messages (conversation_id, direction, sender, user_id, text, external_id, status, error, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    convId, direction, sender, userId, String(text).slice(0, 4000), externalId, status, error, at);
  await run(`UPDATE conversations SET last_text = ?, last_message_at = ?, unread = unread + ?, status = CASE WHEN ? = 'in' THEN 'open' ELSE status END WHERE id = ?`,
    String(text).slice(0, 200), at, unread ? 1 : 0, direction, convId);
  return id;
}

/** Yangi suhbat uchun CRM'da lid ochish (yoki telefon bo'yicha mavjudini bog'lash) */
async function ensureLead(conv, { text, campaignId = null }) {
  if (conv.lead_id) return conv.lead_id;
  const phone = findPhone(text);
  let lead = phone ? await get(`SELECT id FROM leads WHERE phone = ? AND stage NOT IN ('lost') ORDER BY id DESC LIMIT 1`, phone) : null;
  if (!lead) {
    const { id } = await run(`INSERT INTO leads (name, phone, item, source, temp, stage, note, campaign_id, last_contact_at) VALUES (?,?,?,?, 'warm', 'new', ?, ?, ?)`,
      conv.name || conv.username || `${CHANNELS[conv.channel]} mijoz`, phone, 'Yozishmadan (aniqlanmoqda)', CHANNELS[conv.channel],
      `Birinchi xabar: ${String(text).slice(0, 300)}`, campaignId, null);
    lead = { id };
    await initLead(id, `${CHANNELS[conv.channel]} orqali yozdi: «${String(text).slice(0, 120)}»`);
    emit('lead.created', { actor: { name: 'Yozishmalar' }, entity: 'lead', entityId: id, details: `${CHANNELS[conv.channel]}: ${conv.name || conv.external_id}`, scope: 'crm', message: `💬 Yangi lid ${CHANNELS[conv.channel]}dan: ${conv.name || 'mijoz'}` });
  }
  await run('UPDATE conversations SET lead_id = ? WHERE id = ? AND lead_id IS NULL', lead.id, conv.id);
  return (await get('SELECT lead_id FROM conversations WHERE id = ?', conv.id))?.lead_id || lead.id;
}

/** Kanal orqali xabar yuborish (Instagram/Facebook — Graph API, Telegram — bot) */
async function deliver(conv, text) {
  if (conv.is_demo) return { externalId: null };
  if (conv.channel === 'telegram') {
    const ok = await tgSend(conv.external_id, escHtml(text));
    if (!ok) throw new Error('Telegram: yuborilmadi (bot ulanmagan yoki mijoz botni bloklagan)');
    return { externalId: null };
  }
  return { externalId: await sendMetaMessage(conv.external_id, text) };
}

/** Javob yuborish va saqlash. sender: operator ismi | 'auto' | 'ai' */
export async function sendReply(convId, text, { user = null, sender } = {}) {
  const conv = await get('SELECT * FROM conversations WHERE id = ?', convId);
  if (!conv) throw Object.assign(new Error('Suhbat topilmadi'), { status: 404 });
  const body = String(text || '').trim();
  if (!body) throw Object.assign(new Error('Xabar bo‘sh'), { status: 400 });
  let res = { externalId: null }; let error = null;
  try { res = await deliver(conv, body); } catch (e) { error = e.message; }
  const id = await addMessage(conv.id, { direction: 'out', sender: sender || user?.name || 'operator', userId: user?.id || null, text: body, externalId: res.externalId, status: error ? 'failed' : 'sent', error });
  if (user) {
    await run('UPDATE conversations SET last_human_at = ?, unread = 0 WHERE id = ?', nowIso(), conv.id);
    if (conv.lead_id) {
      await run(`UPDATE leads SET last_contact_at = ?, attempts = 0, updated_at = ?,
          next_action = CASE WHEN stage = 'new' THEN 'Telefon raqamini olish va qo‘ng‘iroq qilish' ELSE next_action END,
          next_action_at = CASE WHEN stage = 'new' THEN ? ELSE next_action_at END WHERE id = ?`, nowIso(), nowIso(), new Date(Date.now() + 2 * 3_600_000).toISOString(), conv.lead_id);
      await logActivity(conv.lead_id, user, 'outcome', { outcome: 'message', text: `${CHANNELS[conv.channel]}: ${body.slice(0, 200)}` });
    }
  }
  broadcast('inbox', { conversationId: conv.id });
  if (error) throw Object.assign(new Error(error), { status: 502, messageId: id });
  return id;
}

/** Kiruvchi xabarni qabul qilish (webhook yoki bot). Qaytaradi: {conversationId, messageId, duplicate} */
// Bir suhbatning xabarlari ketma-ket ishlanadi (webhook'lar parallel kelsa ham lid ikki marta ochilmasin)
const locks = new Map();
function serial(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(key, next);
  next.finally(() => { if (locks.get(key) === next) locks.delete(key); }).catch(() => {});
  return next;
}

export function recordIncoming(args) {
  return serial(`${args.channel}:${args.externalId}`, () => recordIncomingNow(args));
}

async function recordIncomingNow({ channel, externalId, name, username, text, mid, campaignId = null, adLinkId = null }) {
  if (!CHANNELS[channel] || !externalId || !String(text || '').trim()) return null;
  if (typeof campaignId === 'function') campaignId = await campaignId().catch(() => null);
  const { conv, isNew } = await upsertConversation({ channel, externalId, name, username });
  const messageId = await addMessage(conv.id, { direction: 'in', sender: 'client', text, externalId: mid || null, unread: true });
  if (!messageId) return { conversationId: conv.id, duplicate: true };
  const leadId = await ensureLead(conv, { text, campaignId });
  if (campaignId && leadId) await run('UPDATE leads SET campaign_id = COALESCE(campaign_id, ?) WHERE id = ?', campaignId, leadId);
  if (adLinkId && leadId) await run('UPDATE leads SET ad_link_id = COALESCE(ad_link_id, ?) WHERE id = ?', adLinkId, leadId);
  const phone = findPhone(text);
  if (phone && leadId) await run(`UPDATE leads SET phone = COALESCE(phone, ?), updated_at = ? WHERE id = ?`, phone, nowIso(), leadId);
  broadcast('inbox', { conversationId: conv.id, incoming: true });
  void autoReply(conv.id, { isNew, text, phone }).catch((e) => console.error('[auto-reply]', e.message));
  return { conversationId: conv.id, messageId, isNew };
}

// ---------------------------------------------------------------- Avto-javob
async function autoReply(convId, { isNew, text, phone }) {
  const rules = await getRules();
  const conv = await get('SELECT * FROM conversations WHERE id = ?', convId);
  if (!rules.enabled || !conv || !rules.channels[conv.channel]) return;
  // Operator yaqinda yozgan bo'lsa — robot aralashmaydi
  if (conv.last_human_at && Date.now() - new Date(conv.last_human_at).getTime() < rules.takeoverMin * 60_000) return;

  let reply = null; let sender = 'auto';
  if (!inWorkHours(rules.workHours)) {
    const lastAfter = await get(`SELECT created_at FROM messages WHERE conversation_id = ? AND sender = 'auto' AND text = ? ORDER BY id DESC LIMIT 1`, convId, rules.afterHours);
    if (!lastAfter || Date.now() - new Date(lastAfter.created_at).getTime() > 6 * 3600_000) reply = rules.afterHours;
  }
  if (!reply && phone && rules.phoneThanks) reply = rules.phoneThanks;
  if (!reply) {
    const low = String(text).toLowerCase();
    const kw = rules.keywords.find((k) => k.match.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean).some((w) => low.includes(w)));
    if (kw) reply = kw.reply;
  }
  if (!reply && rules.useAI) {
    try {
      const { inboxReply } = await import('../ai/ai.js');
      const hist = await all('SELECT direction, text FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 12', convId);
      reply = await inboxReply(hist.reverse(), { channel: CHANNELS[conv.channel], name: conv.name });
      if (reply) sender = 'ai';
    } catch (e) { console.error('[auto-reply ai]', e.message); }
  }
  if (!reply && isNew && rules.greeting) reply = rules.greeting;
  if (!reply) return;
  try { await sendReply(convId, reply, { sender }); } catch (e) { console.error('[auto-reply send]', e.message); }
}

/** Lead Ads formasidan kelgan lid (yozishmasiz) */
export async function recordLeadgen({ name, phone, extra, platform, campaignId }) {
  if (phone) {
    const ex = await get(`SELECT id FROM leads WHERE phone = ? AND stage != 'lost' ORDER BY id DESC LIMIT 1`, phone);
    if (ex) return ex.id;
  }
  const { id } = await run(`INSERT INTO leads (name, phone, item, source, temp, stage, note, campaign_id, last_contact_at) VALUES (?,?,?,?, 'hot', 'new', ?, ?, NULL)`,
    name, phone, 'Lead Ads formasi', platform, extra ? `Forma: ${extra}` : null, campaignId);
  await initLead(id, `${platform} Lead Ads formasi${extra ? `: ${extra}` : ''}`);
  emit('lead.created', { actor: { name: 'Meta Lead Ads' }, entity: 'lead', entityId: id, details: name, scope: 'crm', message: `📝 Lead Ads: ${name}` });
  return id;
}
