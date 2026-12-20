// CRM ish joyi: mijozlar bazasi, kalendar, tijoriy takliflar (KP), sotuv rejasi va menejerlar reytingi.
// crm/routes.js ichiga ulanadi (CRM ruxsati shu yerda tekshirilgan).
import { Router } from 'express';
import { all, get, run, tx, nowIso } from '../../db/index.js';
import { hasPerm } from '../../core/auth.js';
import { emit } from '../../core/events.js';
import { DEAL_VALUE_SQL } from '../../rules/metrics.js';
import { leadStage, ACTIVE_LEAD_STAGES } from '../../rules/process.js';
import { leadSla } from '../../rules/domain.js';
import { logActivity } from './sales.js';
import { sendReply } from '../inbox/inbox.js';

const r = Router();
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Server xatosi' }); if (!e.status) console.error('[crm-ws]', e); }
};
const bad = (status, message) => Object.assign(new Error(message), { status });
const N = (v) => Number(v) || 0;

// =====================================================================================
// Mijozlar bazasi
// =====================================================================================
/** Telefonning oxirgi 9 raqami — bir mijozning barcha lid va buyurtmalarini birlashtiradi */
export const phoneKey = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 7 ? d.slice(-9) : null; };
const keyOfLead = (l) => phoneKey(l.phone) || `l${l.id}`;
const keyOfOrder = (o) => phoneKey(o.client_phone) || (o.lead_id ? `l${o.lead_id}` : `o${o.id}`);

async function customerIndex() {
  const leads = await all(`SELECT l.id, l.name, l.phone, l.item, l.stage, l.sum, l.source, l.region, l.created_at, l.updated_at, l.last_contact_at,
      l.manager_id, u.name AS manager_name FROM leads l LEFT JOIN users u ON u.id = l.manager_id ORDER BY l.created_at`);
  const orders = await all('SELECT id, number, lead_id, client_name, client_phone, item, stage, total, paid, due_date, created_at FROM orders ORDER BY created_at');
  const notes = Object.fromEntries((await all('SELECT * FROM customer_notes')).map((n) => [n.phone_key, n]));
  const map = new Map();
  const leadKey = new Map();
  const touch = (key) => {
    if (!map.has(key)) map.set(key, { key, name: '', phone: '', leads: [], orders: [], sources: new Set(), region: '', manager: '', lastAt: '' });
    return map.get(key);
  };
  for (const l of leads) {
    const key = keyOfLead(l); leadKey.set(l.id, key);
    const c = touch(key);
    c.leads.push(l); c.name = l.name || c.name; c.phone = l.phone || c.phone; c.region = l.region || c.region; c.manager = l.manager_name || c.manager;
    if (l.source) c.sources.add(l.source);
    const at = l.last_contact_at || l.updated_at || l.created_at; if (at > c.lastAt) c.lastAt = at;
  }
  for (const o of orders) {
    const key = (o.lead_id && leadKey.get(o.lead_id)) || keyOfOrder(o);
    const c = touch(key);
    c.orders.push(o); if (!c.name) c.name = o.client_name; if (!c.phone) c.phone = o.client_phone || '';
    if (o.created_at > c.lastAt) c.lastAt = o.created_at;
  }
  return [...map.values()].map((c) => {
    const total = c.orders.reduce((a, o) => a + N(o.total), 0);
    const paid = c.orders.reduce((a, o) => a + N(o.paid), 0);
    const last = c.leads[c.leads.length - 1];
    const active = c.leads.find((l) => ACTIVE_LEAD_STAGES.includes(l.stage));
    const n = notes[c.key] || {};
    return {
      key: c.key, name: c.name || 'Nomsiz', phone: c.phone, region: c.region, manager: c.manager, sources: [...c.sources],
      leadsCount: c.leads.length, ordersCount: c.orders.length, total, paid, debt: Math.max(0, total - paid),
      status: c.orders.length > 1 ? 'repeat' : c.orders.length ? 'client' : active ? 'lead' : last?.stage === 'lost' ? 'lost' : 'lead',
      stageName: active ? leadStage(active.stage).name : last ? leadStage(last.stage).name : '',
      activeLeadId: active?.id || null, lastLeadId: last?.id || null,
      lastAt: c.lastAt, firstAt: c.leads[0]?.created_at || c.orders[0]?.created_at || '',
      note: n.note || '', birthday: n.birthday || '', tags: n.tags ? String(n.tags).split(',').map((t) => t.trim()).filter(Boolean) : [],
      _leadIds: c.leads.map((l) => l.id), _orderIds: c.orders.map((o) => o.id),
    };
  });
}
const pub = ({ _leadIds, _orderIds, ...c }) => c;

r.get('/customers', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const st = String(req.query.status || '');
  let list = await customerIndex();
  const stats = {
    total: list.length,
    clients: list.filter((c) => c.ordersCount).length,
    repeat: list.filter((c) => c.ordersCount > 1).length,
    debt: list.reduce((a, c) => a + c.debt, 0),
    debtors: list.filter((c) => c.debt > 0).length,
    revenue: list.reduce((a, c) => a + c.paid, 0),
  };
  if (q) list = list.filter((c) => [c.name, c.phone, c.region, c.manager, c.tags.join(' ')].join(' ').toLowerCase().includes(q));
  if (st === 'debt') list = list.filter((c) => c.debt > 0);
  else if (st) list = list.filter((c) => c.status === st);
  list.sort((a, b) => (b.lastAt || '').localeCompare(a.lastAt || ''));
  res.json({ stats, customers: list.slice(0, 500).map(pub) });
}));

r.get('/customers/:key', wrap(async (req, res) => {
  const c = (await customerIndex()).find((x) => x.key === req.params.key);
  if (!c) throw bad(404, 'Mijoz topilmadi');
  const ids = c._leadIds.length ? c._leadIds : [0];
  const oids = c._orderIds.length ? c._orderIds : [0];
  const ph = (a) => a.map(() => '?').join(',');
  const [leads, orders, payments, activities, offers] = await Promise.all([
    all(`SELECT l.id, l.name, l.item, l.stage, l.sum, l.source, l.created_at, l.won_at, l.lost_reason, u.name AS manager_name FROM leads l LEFT JOIN users u ON u.id = l.manager_id WHERE l.id IN (${ph(ids)}) ORDER BY l.created_at DESC`, ...ids),
    all(`SELECT id, number, item, stage, total, paid, due_date, created_at FROM orders WHERE id IN (${ph(oids)}) ORDER BY created_at DESC`, ...oids),
    all(`SELECT t.date, t.amount, t.method, t.title, o.number FROM transactions t JOIN orders o ON o.id = t.order_id WHERE t.order_id IN (${ph(oids)}) ORDER BY t.date DESC`, ...oids),
    all(`SELECT a.lead_id, a.kind, a.outcome, a.text, a.created_at, u.name AS user_name FROM lead_activities a LEFT JOIN users u ON u.id = a.user_id WHERE a.lead_id IN (${ph(ids)}) ORDER BY a.id DESC LIMIT 40`, ...ids),
    all(`SELECT id, number, title, total, status, created_at FROM offers WHERE lead_id IN (${ph(ids)}) ORDER BY id DESC`, ...ids),
  ]);
  res.json({
    customer: pub(c),
    leads: leads.map((l) => ({ ...l, sum: N(l.sum), stageName: leadStage(l.stage).name })),
    orders: orders.map((o) => ({ ...o, total: N(o.total), paid: N(o.paid) })),
    payments: payments.map((p) => ({ ...p, amount: N(p.amount) })),
    activities, offers: offers.map((o) => ({ ...o, total: N(o.total) })),
    editable: !!phoneKey(c.phone),
  });
}));

r.put('/customers/:key', wrap(async (req, res) => {
  const key = String(req.params.key);
  if (!/^\d{7,9}$/.test(key)) throw bad(400, 'Telefon raqami yo‘q mijozga izoh saqlab bo‘lmaydi — avval lidga telefon kiriting');
  const b = req.body || {};
  let birthday = null;
  if (b.birthday) { const d = new Date(b.birthday); if (isNaN(d)) throw bad(400, 'Sana noto‘g‘ri'); birthday = d.toISOString().slice(0, 10); }
  const tags = Array.isArray(b.tags) ? b.tags.join(',') : String(b.tags || '');
  await run(`INSERT INTO customer_notes (phone_key, note, birthday, tags, updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT (phone_key) DO UPDATE SET note = EXCLUDED.note, birthday = EXCLUDED.birthday, tags = EXCLUDED.tags, updated_at = EXCLUDED.updated_at`,
  key, String(b.note || '').trim().slice(0, 4000) || null, birthday, tags.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 12).join(',').slice(0, 300) || null, nowIso());
  emit('customer.updated', { actor: req.user, entity: 'customer', entityId: null, scope: 'crm', details: key });
  res.json({ ok: true });
}));

// =====================================================================================
// Kalendar: o'lchovlar, keyingi harakatlar, lid vazifalari, topshirish muddatlari
// =====================================================================================
r.get('/calendar', wrap(async (req, res) => {
  const from = new Date(req.query.from || Date.now() - 7 * 86_400_000);
  const to = new Date(req.query.to || Date.now() + 35 * 86_400_000);
  if (isNaN(from) || isNaN(to) || to - from > 100 * 86_400_000) throw bad(400, 'Davr noto‘g‘ri');
  const f = from.toISOString(); const t = to.toISOString();
  const mine = req.query.mine === '1' ? req.user.id : null;
  const now = Date.now();
  const [measures, actions, tasks, deliveries] = await Promise.all([
    all(`SELECT l.id, l.name, l.item, l.measure_at, l.measure_address, l.measure_confirmed, l.stage, m.name AS who, l.measurer_id, l.manager_id
      FROM leads l LEFT JOIN users m ON m.id = l.measurer_id WHERE l.measure_at >= ? AND l.measure_at < ? AND l.stage <> 'lost'`, f, t),
    all(`SELECT l.id, l.name, l.item, l.next_action, l.next_action_at, l.stage, l.manager_id, u.name AS who, l.created_at, l.last_contact_at, l.stage_at
      FROM leads l LEFT JOIN users u ON u.id = l.manager_id WHERE l.next_action_at >= ? AND l.next_action_at < ? AND l.stage NOT IN ('lost','won')`, f, t),
    all(`SELECT t.id, t.title, t.due_at, t.done, t.lead_id, t.assignee_id, u.name AS who FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
      WHERE t.lead_id IS NOT NULL AND t.due_at >= ? AND t.due_at < ?`, f, t),
    all(`SELECT o.id, o.number, o.client_name, o.item, o.due_date, o.stage, o.lead_id FROM orders o WHERE o.due_date >= ? AND o.due_date < ? AND o.stage <> 'closed'`, f, t),
  ]);
  const ev = [];
  for (const m of measures) if (!mine || m.measurer_id === mine || m.manager_id === mine) ev.push({ type: 'measure', key: `m${m.id}`, leadId: m.id, at: m.measure_at, title: `O‘lchov: ${m.name}`, sub: m.measure_address || m.item, who: m.who || '', ok: !!m.measure_confirmed, late: false, movable: true });
  for (const a of actions) if (!mine || a.manager_id === mine) ev.push({ type: 'action', key: `a${a.id}`, leadId: a.id, at: a.next_action_at, title: a.name, sub: a.next_action || '', who: a.who || '', stage: leadStage(a.stage).name, late: new Date(a.next_action_at).getTime() < now, movable: true });
  for (const k of tasks) if (!mine || k.assignee_id === mine) ev.push({ type: 'task', key: `t${k.id}`, taskId: k.id, leadId: k.lead_id, at: k.due_at, title: k.title, sub: '', who: k.who || '', done: !!k.done, late: !k.done && new Date(k.due_at).getTime() < now, movable: !k.done });
  for (const o of deliveries) if (!mine) ev.push({ type: 'delivery', key: `o${o.id}`, orderId: o.id, leadId: o.lead_id, at: o.due_date, title: `Topshirish: ${o.number} ${o.client_name}`, sub: o.item, who: '', late: new Date(o.due_date).getTime() < now, movable: false });
  ev.sort((a, b) => a.at.localeCompare(b.at));
  res.json({ from: f, to: t, events: ev });
}));

// Hodisani boshqa kunga/vaqtga ko'chirish (kalendarda sudrab)
r.post('/calendar/move', wrap(async (req, res) => {
  const { type, id, at } = req.body || {};
  const d = new Date(at);
  if (isNaN(d)) throw bad(400, 'Sana noto‘g‘ri');
  const iso = d.toISOString();
  if (type === 'measure') {
    const l = await get('SELECT id, stage FROM leads WHERE id = ?', id);
    if (!l) throw bad(404, 'Lid topilmadi');
    await run('UPDATE leads SET measure_at = ?, measure_confirmed = 0, updated_at = ? WHERE id = ?', iso, nowIso(), l.id);
    await run(`UPDATE tasks SET due_at = ? WHERE lead_id = ? AND done = 0 AND title LIKE 'O‘lchov —%'`, iso, l.id);
    await logActivity(l.id, req.user, 'system', { text: `O‘lchov ko‘chirildi: ${d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} — mijoz bilan qayta tasdiqlang` });
  } else if (type === 'action') {
    const l = await get('SELECT id FROM leads WHERE id = ?', id);
    if (!l) throw bad(404, 'Lid topilmadi');
    await run('UPDATE leads SET next_action_at = ?, updated_at = ? WHERE id = ?', iso, nowIso(), l.id);
  } else if (type === 'task') {
    const k = await get('SELECT id FROM tasks WHERE id = ? AND done = 0', id);
    if (!k) throw bad(404, 'Vazifa topilmadi yoki bajarilgan');
    await run('UPDATE tasks SET due_at = ? WHERE id = ?', iso, k.id);
  } else throw bad(400, 'Bu hodisani ko‘chirib bo‘lmaydi');
  emit('calendar.moved', { actor: req.user, entity: type, entityId: Number(id), scope: 'crm', details: iso });
  res.json({ ok: true });
}));

// =====================================================================================
// Tijoriy takliflar (KP)
// =====================================================================================
const OFFER_STATUS = { draft: 'Qoralama', sent: 'Yuborildi', accepted: 'Qabul qilindi', rejected: 'Rad etildi' };
function cleanItems(items) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 60).map((x) => ({
    name: String(x?.name || '').trim().slice(0, 200),
    size: String(x?.size || '').trim().slice(0, 80),
    material: String(x?.material || '').trim().slice(0, 160),
    qty: Math.max(0, Math.round(N(x?.qty) * 100) / 100) || 1,
    unit: String(x?.unit || 'dona').trim().slice(0, 16),
    price: Math.max(0, Math.round(N(x?.price))),
  })).filter((x) => x.name);
}
const totals = (items, discount) => {
  const subtotal = items.reduce((a, x) => a + Math.round(x.qty * x.price), 0);
  return { subtotal, total: Math.round(subtotal * (1 - discount / 100)) };
};
const offerView = (o) => ({ ...o, items: (() => { try { return JSON.parse(o.items); } catch { return []; } })(), subtotal: N(o.subtotal), total: N(o.total), statusName: OFFER_STATUS[o.status] || o.status });
const OFFER_SQL = `SELECT f.*, l.name AS lead_name, l.phone AS lead_phone, l.item AS lead_item, u.name AS created_by_name
  FROM offers f LEFT JOIN leads l ON l.id = f.lead_id LEFT JOIN users u ON u.id = f.created_by`;

r.get('/offers', wrap(async (req, res) => {
  const where = []; const p = [];
  if (req.query.leadId) { where.push('f.lead_id = ?'); p.push(Number(req.query.leadId)); }
  if (OFFER_STATUS[req.query.status]) { where.push('f.status = ?'); p.push(req.query.status); }
  const rows = (await all(`${OFFER_SQL} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY f.id DESC LIMIT 300`, ...p)).map(offerView);
  const leads = await all(`SELECT id, name, item, phone FROM leads WHERE stage NOT IN ('lost') ORDER BY updated_at DESC LIMIT 300`);
  const sum = (s) => rows.filter((o) => !s || o.status === s).reduce((a, o) => a + o.total, 0);
  res.json({
    offers: rows, leads, statuses: OFFER_STATUS,
    stats: { count: rows.length, sent: rows.filter((o) => o.status === 'sent').length, accepted: rows.filter((o) => o.status === 'accepted').length, acceptedSum: sum('accepted'), openSum: sum('sent') },
  });
}));

r.get('/offers/:id', wrap(async (req, res) => {
  const o = await get(`${OFFER_SQL} WHERE f.id = ?`, req.params.id);
  if (!o) throw bad(404, 'Taklif topilmadi');
  const company = await get(`SELECT value FROM settings WHERE key = 'company_info'`);
  res.json({ offer: offerView(o), statuses: OFFER_STATUS, company: company?.value ? JSON.parse(company.value) : null });
}));

async function saveOffer(req, existing) {
  const b = req.body || {};
  const items = cleanItems(b.items);
  if (!items.length) throw bad(400, 'Kamida bitta pozitsiya kiriting');
  const discount = Math.min(50, Math.max(0, Math.round(N(b.discount))));
  const { subtotal, total } = totals(items, discount);
  const lead = b.leadId ? await get('SELECT id, name, item FROM leads WHERE id = ?', Number(b.leadId)) : null;
  if (b.leadId && !lead) throw bad(400, 'Lid topilmadi');
  const title = String(b.title || '').trim().slice(0, 200) || (lead ? `${lead.item} — ${lead.name}` : 'Tijoriy taklif');
  let valid = null;
  if (b.validUntil) { const d = new Date(b.validUntil); if (isNaN(d)) throw bad(400, 'Sana noto‘g‘ri'); valid = d.toISOString().slice(0, 10); }
  const note = String(b.note || '').trim().slice(0, 4000) || null;
  if (existing) {
    await run('UPDATE offers SET lead_id = ?, title = ?, items = ?, discount = ?, subtotal = ?, total = ?, valid_until = ?, note = ?, updated_at = ? WHERE id = ?',
      lead?.id ?? null, title, JSON.stringify(items), discount, subtotal, total, valid, note, nowIso(), existing.id);
    return existing.id;
  }
  const n = await get(`SELECT COALESCE(MAX(NULLIF(regexp_replace(number, '\\D', '', 'g'), '')::bigint), 0) + 1 AS n FROM offers`);
  const { id } = await run('INSERT INTO offers (number, lead_id, title, items, discount, subtotal, total, valid_until, note, created_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    `KP-${String(n.n).padStart(4, '0')}`, lead?.id ?? null, title, JSON.stringify(items), discount, subtotal, total, valid, note, req.user.id, nowIso());
  if (lead) await logActivity(lead.id, req.user, 'system', { text: `Tijoriy taklif tayyorlandi: ${title} — ${total.toLocaleString('ru-RU')} so‘m` });
  return id;
}

r.post('/offers', wrap(async (req, res) => {
  const id = await saveOffer(req, null);
  emit('offer.created', { actor: req.user, entity: 'offer', entityId: id, scope: 'crm' });
  res.status(201).json(offerView(await get(`${OFFER_SQL} WHERE f.id = ?`, id)));
}));

r.put('/offers/:id', wrap(async (req, res) => {
  const o = await get('SELECT * FROM offers WHERE id = ?', req.params.id);
  if (!o) throw bad(404, 'Taklif topilmadi');
  await saveOffer(req, o);
  emit('offer.updated', { actor: req.user, entity: 'offer', entityId: o.id, scope: 'crm' });
  res.json(offerView(await get(`${OFFER_SQL} WHERE f.id = ?`, o.id)));
}));

r.delete('/offers/:id', wrap(async (req, res) => {
  const o = await get('SELECT * FROM offers WHERE id = ?', req.params.id);
  if (!o) throw bad(404, 'Taklif topilmadi');
  if (o.status === 'accepted' && !hasPerm(req.user, 'records.delete')) throw bad(403, 'Qabul qilingan taklifni faqat «O‘chirish» ruxsati bor xodim o‘chiradi');
  await run('DELETE FROM offers WHERE id = ?', o.id);
  emit('offer.deleted', { actor: req.user, entity: 'offer', entityId: o.id, scope: 'crm', details: o.number });
  res.json({ ok: true });
}));

// Holat: qabul qilinsa — lid summasi taklif summasiga tenglanadi
r.post('/offers/:id/status', wrap(async (req, res) => {
  const o = await get('SELECT * FROM offers WHERE id = ?', req.params.id);
  if (!o) throw bad(404, 'Taklif topilmadi');
  const st = req.body?.status;
  if (!OFFER_STATUS[st]) throw bad(400, 'Holat noto‘g‘ri');
  await tx(async () => {
    await run('UPDATE offers SET status = ?, updated_at = ? WHERE id = ?', st, nowIso(), o.id);
    if (o.lead_id && st === 'accepted') {
      await run('UPDATE leads SET sum = ?, updated_at = ? WHERE id = ?', N(o.total), nowIso(), o.lead_id);
      const ord = await get('SELECT id, paid FROM orders WHERE lead_id = ?', o.lead_id);
      if (ord && N(ord.paid) === 0) await run('UPDATE orders SET total = ? WHERE id = ?', N(o.total), ord.id);
    }
    if (o.lead_id) await logActivity(o.lead_id, req.user, 'system', { text: `${o.number}: ${OFFER_STATUS[st]}` });
  });
  emit('offer.status', { actor: req.user, entity: 'offer', entityId: o.id, scope: 'crm', details: st });
  res.json(offerView(await get(`${OFFER_SQL} WHERE f.id = ?`, o.id)));
}));

// Mijozga yozishma orqali yuborish (Telegram/Instagram — lidga bog'langan suhbat bo'lsa)
r.post('/offers/:id/send', wrap(async (req, res) => {
  const o = offerView(await get(`${OFFER_SQL} WHERE f.id = ?`, req.params.id) || {});
  if (!o.id) throw bad(404, 'Taklif topilmadi');
  const conv = o.lead_id ? await get('SELECT id FROM conversations WHERE lead_id = ? ORDER BY last_message_at DESC NULLS LAST LIMIT 1', o.lead_id) : null;
  if (!conv) throw bad(400, 'Mijoz bilan yozishma yo‘q. Taklifni PDF qilib saqlang va Telegram orqali o‘zingiz yuboring.');
  const fm = (n) => Math.round(n).toLocaleString('ru-RU').replace(/ /g, ' ');
  const lines = o.items.map((x, i) => `${i + 1}. ${x.name}${x.size ? ` (${x.size})` : ''}${x.material ? ` — ${x.material}` : ''}: ${x.qty} ${x.unit} × ${fm(x.price)} = ${fm(x.qty * x.price)} so‘m`);
  const text = [`Assalomu alaykum, ${o.lead_name || ''}! Airoconcept tijoriy taklifi ${o.number}:`, `«${o.title}»`, '', ...lines, '',
    o.discount ? `Jami: ${fm(o.subtotal)} so‘m, chegirma ${o.discount}% → ${fm(o.total)} so‘m` : `Jami: ${fm(o.total)} so‘m`,
    o.valid_until ? `Taklif ${o.valid_until.split('-').reverse().join('.')} gacha amal qiladi.` : '', o.note || ''].filter((x, i, a) => x || a[i - 1]).join('\n');
  await sendReply(conv.id, text, { user: req.user });
  if (o.status === 'draft') await run(`UPDATE offers SET status = 'sent', updated_at = ? WHERE id = ?`, nowIso(), o.id);
  await logActivity(o.lead_id, req.user, 'system', { text: `${o.number} mijozga yozishma orqali yuborildi` });
  emit('offer.sent', { actor: req.user, entity: 'offer', entityId: o.id, scope: 'crm' });
  res.json({ ok: true });
}));

// =====================================================================================
// Sotuv rejasi va menejerlar reytingi
// =====================================================================================
const monthRange = (m) => {
  const [y, mo] = (/^\d{4}-\d{2}$/.test(m || '') ? m : new Date().toISOString().slice(0, 7)).split('-').map(Number);
  const from = new Date(y, mo - 1, 1); const to = new Date(y, mo, 1);
  return { key: `${y}-${String(mo).padStart(2, '0')}`, from: from.toISOString(), to: to.toISOString(), days: Math.round((to - from) / 86_400_000) };
};

r.get('/plan', wrap(async (req, res) => {
  const m = monthRange(req.query.month);
  const [users, plans, newLeads, won, contacts, wonCount90, closed90, active] = await Promise.all([
    all(`SELECT id, name, position, role FROM users WHERE active = 1 AND role != 'agent' AND (position IN ('sales','head','project') OR role IN ('sales','owner')
      OR id IN (SELECT DISTINCT manager_id FROM leads WHERE manager_id IS NOT NULL AND created_at >= ?)) ORDER BY name`, m.from),
    all('SELECT user_id, plan FROM sales_plans WHERE month = ?', m.key),
    all('SELECT manager_id, COUNT(*) c FROM leads WHERE created_at >= ? AND created_at < ? GROUP BY manager_id', m.from, m.to),
    all(`SELECT l.manager_id, COUNT(*) c, COALESCE(SUM(${DEAL_VALUE_SQL}),0) s FROM leads l LEFT JOIN orders o ON o.lead_id = l.id
      WHERE l.stage = 'won' AND l.won_at >= ? AND l.won_at < ? GROUP BY l.manager_id`, m.from, m.to),
    all(`SELECT user_id, COUNT(*) c FROM lead_activities WHERE kind = 'outcome' AND created_at >= ? AND created_at < ? GROUP BY user_id`, m.from, m.to),
    all(`SELECT manager_id, COUNT(*) c FROM leads WHERE stage = 'won' AND won_at >= ? GROUP BY manager_id`, new Date(Date.now() - 90 * 86_400_000).toISOString()),
    all(`SELECT manager_id, COUNT(*) c FROM leads WHERE (stage = 'won' AND won_at >= ?) OR (stage = 'lost' AND updated_at >= ?) GROUP BY manager_id`,
      new Date(Date.now() - 90 * 86_400_000).toISOString(), new Date(Date.now() - 90 * 86_400_000).toISOString()),
    all(`SELECT * FROM leads WHERE stage NOT IN ('won','lost')`),
  ]);
  const by = (rows, k = 'manager_id') => Object.fromEntries(rows.map((x) => [x[k], x]));
  const P = by(plans, 'user_id'); const L = by(newLeads); const W = by(won); const C = by(contacts, 'user_id'); const W90 = by(wonCount90); const C90 = by(closed90);
  const now = Date.now();
  const elapsed = Math.min(1, Math.max(0, (now - new Date(m.from).getTime()) / (new Date(m.to).getTime() - new Date(m.from).getTime())));
  const rows = users.map((u) => {
    const mine = active.filter((l) => l.manager_id === u.id);
    const plan = N(P[u.id]?.plan); const sum = N(W[u.id]?.s);
    return {
      id: u.id, name: u.name, plan, wonSum: sum, wonCount: N(W[u.id]?.c), leads: N(L[u.id]?.c), contacts: N(C[u.id]?.c),
      active: mine.length, late: mine.filter((l) => leadSla(l, now).state === 'late').length,
      conv90: N(C90[u.id]?.c) ? Math.round((N(W90[u.id]?.c) / N(C90[u.id]?.c)) * 1000) / 10 : 0,
      pct: plan ? Math.round((sum / plan) * 100) : null,
      forecast: elapsed > 0.05 ? Math.round(sum / elapsed) : sum,
    };
  }).filter((x) => x.plan || x.leads || x.wonCount || x.active || x.contacts);
  // Reyting balli: reja bajarilishi (yoki sotuv summasi), konversiya, faollik; kechikishlar ayiriladi
  const maxSum = Math.max(1, ...rows.map((x) => x.wonSum));
  for (const x of rows) x.score = Math.round((x.pct !== null ? Math.min(150, x.pct) * 0.5 : (x.wonSum / maxSum) * 60) + x.conv90 * 0.8 + Math.min(30, x.contacts / 4) - x.late * 2);
  rows.sort((a, b) => b.score - a.score);
  const company = N((await get(`SELECT value FROM settings WHERE key = 'month_plan'`))?.value) || 250_000_000;
  res.json({
    month: m.key, elapsed: Math.round(elapsed * 100), companyPlan: company,
    totals: { plan: rows.reduce((a, x) => a + x.plan, 0), wonSum: rows.reduce((a, x) => a + x.wonSum, 0), wonCount: rows.reduce((a, x) => a + x.wonCount, 0), leads: rows.reduce((a, x) => a + x.leads, 0) },
    managers: rows, canEdit: hasPerm(req.user, 'settings'),
    staff: users.map((u) => ({ id: u.id, name: u.name })),
  });
}));

r.put('/plan', wrap(async (req, res) => {
  if (!hasPerm(req.user, 'settings')) throw bad(403, 'Rejani faqat «Sozlamalar» ruxsati bor xodim belgilaydi');
  const m = monthRange(req.body?.month);
  const plans = req.body?.plans || {};
  await tx(async () => {
    for (const [uid, v] of Object.entries(plans)) {
      const plan = Math.max(0, Math.round(N(v)));
      if (!(await get('SELECT id FROM users WHERE id = ?', Number(uid)))) continue;
      await run(`INSERT INTO sales_plans (user_id, month, plan) VALUES (?,?,?) ON CONFLICT (user_id, month) DO UPDATE SET plan = EXCLUDED.plan`, Number(uid), m.key, plan);
    }
    if (req.body?.companyPlan !== undefined && m.key === new Date().toISOString().slice(0, 7)) {
      await run(`INSERT INTO settings (key, value) VALUES ('month_plan', ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, String(Math.max(0, Math.round(N(req.body.companyPlan)))));
    }
  });
  emit('plan.updated', { actor: req.user, entity: 'plan', entityId: null, scope: 'crm', details: m.key });
  res.json({ ok: true });
}));

export default r;
