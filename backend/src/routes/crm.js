// CRM: sotuv voronkasi (lid → 70% avans). Qoidalar: process.js, harakatlar: sales.js
import { Router } from 'express';
import { all, get, run, nowIso } from '../db/index.js';
import { requireSection } from '../auth.js';
import { emit } from '../events.js';
import { SOURCES, leadView, orderView, monthStats } from '../domain.js';
import { LEAD_STAGES, PHASES, LOST_REASONS, PLAYBOOK, OUTCOMES, POSTPONE_DAYS, FOLLOWUP_DAYS, POSITIONS, NEED_LABELS, ADVANCE_SHARE } from '../process.js';
import { moveLead, recordContact, recordPayment, pickAssignee, logActivity } from '../sales.js';

const r = Router();
r.use(requireSection('crm'));

const TEMPS = ['hot', 'warm', 'cold'];
const READINESS = { ready: 'Xona tayyor', repair: 'Remont ketmoqda', not_ready: 'Remont boshlanmagan' };
const LEAD_SQL = `SELECT l.*, u.name AS manager_name, m.name AS measurer_name, d.name AS designer_name,
    o.id AS order_id, o.number AS order_number, o.total AS order_total, o.paid AS order_paid, o.stage AS order_stage
  FROM leads l LEFT JOIN users u ON u.id = l.manager_id LEFT JOIN users m ON m.id = l.measurer_id
  LEFT JOIN users d ON d.id = l.designer_id LEFT JOIN orders o ON o.lead_id = l.id`;

const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Server xatosi' }); if (!e.status) console.error('[crm]', e); }
};

// Voronka: bosqichlar + faol lidlar + KPI + jarayon ma'lumotnomasi
r.get('/board', wrap(async (req, res) => {
  const since30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const leads = (await all(`${LEAD_SQL} WHERE l.stage NOT IN ('lost','won') OR (l.stage = 'won' AND l.won_at >= ?)
    ORDER BY CASE l.temp WHEN 'hot' THEN 0 WHEN 'warm' THEN 1 ELSE 2 END, l.next_action_at NULLS LAST, l.updated_at DESC`, since30)).map(leadView);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today.getTime() - 86_400_000);
  const d90 = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const [newToday, newYesterday, total90, won90] = await Promise.all([
    get(`SELECT COUNT(*) c FROM leads WHERE created_at >= ?`, today.toISOString()),
    get(`SELECT COUNT(*) c FROM leads WHERE created_at >= ? AND created_at < ?`, yesterday.toISOString(), today.toISOString()),
    get(`SELECT COUNT(*) c FROM leads WHERE created_at >= ?`, d90),
    get(`SELECT COUNT(*) c FROM leads WHERE created_at >= ? AND stage = 'won'`, d90),
  ]);
  const m = await monthStats();
  const staff = await all(`SELECT id, name, position, role FROM users WHERE active = 1 AND role != 'agent' ORDER BY name`);
  res.json({
    stages: LEAD_STAGES.map((s) => ({ id: s.id, name: s.name, phase: s.phase, steps: s.steps, owners: s.owners.map((p) => POSITIONS[p]), slaText: s.slaText, goal: s.goal, todo: s.todo })),
    phases: PHASES, sources: SOURCES, leads,
    lostReasons: LOST_REASONS, playbook: PLAYBOOK, outcomes: OUTCOMES, postponeDays: POSTPONE_DAYS, followupDays: FOLLOWUP_DAYS,
    readiness: READINESS, needLabels: NEED_LABELS, advanceShare: ADVANCE_SHARE,
    staff: staff.map((u) => ({ ...u, positionName: POSITIONS[u.position] || '' })),
    kpis: {
      newToday: Number(newToday.c), newDiff: Number(newToday.c) - Number(newYesterday.c),
      conversion: Number(total90.c) ? Math.round((Number(won90.c) / Number(total90.c)) * 1000) / 10 : 0,
      monthSales: m.income, monthPlan: m.plan,
      late: leads.filter((l) => l.sla.state === 'late').length,
      noNext: leads.filter((l) => l.sla.text === 'Keyingi harakat belgilanmagan').length,
      waiting: leads.filter((l) => l.sla.state === 'late').length,
    },
  });
}));

// Lid kartasi: tafsilot + tarix + buyurtma + vazifalar
r.get('/leads/:id', wrap(async (req, res) => {
  const l = await get(`${LEAD_SQL} WHERE l.id = ?`, req.params.id);
  if (!l) return res.status(404).json({ error: 'Lid topilmadi' });
  const activities = await all(`SELECT a.*, u.name AS user_name FROM lead_activities a LEFT JOIN users u ON u.id = a.user_id WHERE a.lead_id = ? ORDER BY a.id DESC LIMIT 100`, l.id);
  const tasks = await all(`SELECT t.id, t.title, t.due_at, t.done, u.name AS assignee_name FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id WHERE t.lead_id = ? ORDER BY t.done, t.due_at`, l.id);
  const order = l.order_id ? orderView(await get('SELECT * FROM orders WHERE id = ?', l.order_id)) : null;
  const conv = await get('SELECT id, channel FROM conversations WHERE lead_id = ? ORDER BY last_message_at DESC NULLS LAST LIMIT 1', l.id);
  res.json({ lead: leadView(l), activities, tasks, order, conversation: conv || null });
}));

r.post('/leads', wrap(async (req, res) => {
  const b = req.body || {};
  if (!b.name?.trim() || !b.item?.trim()) return res.status(400).json({ error: 'Ism va buyurtma majburiy' });
  const mgr = req.user.role === 'sales' ? { id: req.user.id } : (b.managerId ? { id: Number(b.managerId) } : await pickAssignee(['sales']));
  const now = nowIso();
  const { id } = await run(
    `INSERT INTO leads (name, phone, item, source, temp, stage, sum, manager_id, region, stage_at, next_action, next_action_at) VALUES (?,?,?,?,?,'new',?,?,?,?,?,?)`,
    b.name.trim(), b.phone?.trim() || null, b.item.trim(), SOURCES.includes(b.source) ? b.source : 'Sayt',
    TEMPS.includes(b.temp) ? b.temp : 'warm', Number(b.sum) || 0, mgr?.id ?? null, b.region?.trim() || null, now,
    'Birinchi qo‘ng‘iroq (10 daqiqa ichida)', new Date(Date.now() + 10 * 60_000).toISOString(),
  );
  await logActivity(id, req.user, 'system', { text: `Lid qo‘shildi (${b.source || 'Sayt'})` });
  emit('lead.created', { actor: req.user, entity: 'lead', entityId: id, details: b.name, scope: 'crm' });
  res.status(201).json(leadView(await get(`${LEAD_SQL} WHERE l.id = ?`, id)));
}));

const EDITABLE = {
  name: 's', phone: 's', item: 's', note: 's', region: 's', next_action: 's', measure_address: 's', measure_files: 's', wanted_by: 'd',
  next_action_at: 'd', measure_at: 'd', sum: 'n', budget: 'n', temp: ['hot', 'warm', 'cold'], readiness: Object.keys(READINESS),
  manager_id: 'u', measurer_id: 'u', designer_id: 'u', measure_confirmed: 'b', source: SOURCES,
};

r.patch('/leads/:id', wrap(async (req, res) => {
  const lead = await get('SELECT * FROM leads WHERE id = ?', req.params.id);
  if (!lead) return res.status(404).json({ error: 'Lid topilmadi' });
  const b = req.body || {};
  const set = {};
  for (const [k, t] of Object.entries(EDITABLE)) {
    if (!(k in b)) continue;
    const v = b[k];
    if (Array.isArray(t)) { if (t.includes(v)) set[k] = v; continue; }
    if (t === 's') set[k] = String(v ?? '').trim().slice(0, 2000) || (k === 'name' || k === 'item' ? lead[k] : null);
    else if (t === 'n') set[k] = Math.max(0, Math.round(Number(v) || 0));
    else if (t === 'b') set[k] = v ? 1 : 0;
    else if (t === 'u') set[k] = v ? Number(v) || null : null;
    else if (t === 'd') {
      if (!v) { set[k] = null; continue; }
      const d = new Date(v);
      if (isNaN(d)) return res.status(400).json({ error: 'Sana noto‘g‘ri' });
      set[k] = d.toISOString();
    }
  }
  if (Object.keys(set).length) {
    set.updated_at = nowIso();
    const cols = Object.keys(set);
    await run(`UPDATE leads SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => set[c]), lead.id);
    if ('measure_at' in set && lead.stage === 'measure') {
      // o'lchov ko'chirildi: qayta tasdiqlash kerak (2-marta tasdiqlash qoidasi)
      await run('UPDATE leads SET measure_confirmed = 0 WHERE id = ?', lead.id);
      await run(`UPDATE tasks SET due_at = ? WHERE lead_id = ? AND done = 0 AND title LIKE 'O‘lchov —%'`, set.measure_at, lead.id);
      await logActivity(lead.id, req.user, 'system', { text: `O‘lchov sanasi o‘zgardi: ${new Date(set.measure_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` });
    }
    if (set.measure_confirmed === 1 && !lead.measure_confirmed) await logActivity(lead.id, req.user, 'system', { text: 'O‘lchov mijoz bilan tasdiqlandi' });
    if (set.sum && lead.stage === 'contract') {
      const o = await get('SELECT id, paid FROM orders WHERE lead_id = ?', lead.id);
      if (o && Number(o.paid) === 0) await run('UPDATE orders SET total = ? WHERE id = ?', set.sum, o.id);
    }
  }
  if (b.stage && b.stage !== lead.stage) {
    await moveLead(lead.id, b.stage, req.user, { force: !!b.force, reason: b.lostReason, note: b.lostNote });
  } else if (Object.keys(set).length) {
    emit('lead.updated', { actor: req.user, entity: 'lead', entityId: lead.id, scope: 'crm', details: Object.keys(set).join(',') });
  }
  res.json(leadView(await get(`${LEAD_SQL} WHERE l.id = ?`, lead.id)));
}));

// Aloqa natijasini qayd qilish (qo'ng'iroq, xabar, keyinga qoldirish)
r.post('/leads/:id/contact', wrap(async (req, res) => {
  const b = req.body || {};
  await recordContact(Number(req.params.id), req.user, { outcome: b.outcome, text: b.text, nextAction: b.nextAction, nextActionAt: b.nextActionAt, postponeDays: b.postponeDays });
  res.json(leadView(await get(`${LEAD_SQL} WHERE l.id = ?`, req.params.id)));
}));

// 18-qadam: shartnoma bo'yicha avans (sotuv menejeri + moliya). 70% yetsa — sotuv yakunlanadi.
r.post('/leads/:id/payment', wrap(async (req, res) => {
  const o = await get('SELECT id FROM orders WHERE lead_id = ?', req.params.id);
  if (!o) return res.status(400).json({ error: 'Avval lidni «Shartnoma» bosqichiga o‘tkazing — buyurtma ochiladi' });
  await recordPayment(o.id, req.user, { amount: req.body?.amount, method: req.body?.method });
  res.json(leadView(await get(`${LEAD_SQL} WHERE l.id = ?`, req.params.id)));
}));

// Yo'qotilgan lidlar: sabablar bo'yicha
r.get('/lost', wrap(async (req, res) => {
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const rows = await all(`SELECT lost_reason, COUNT(*) c FROM leads WHERE stage = 'lost' AND updated_at >= ? GROUP BY lost_reason ORDER BY c DESC`, since);
  const leads = await all(`SELECT id, name, item, lost_reason, lost_note, updated_at FROM leads WHERE stage = 'lost' ORDER BY updated_at DESC LIMIT 50`);
  res.json({ reasons: rows.map((x) => ({ id: x.lost_reason || 'other', name: LOST_REASONS[x.lost_reason] || 'Sabab ko‘rsatilmagan', count: Number(x.c) })), leads });
}));

export default r;
