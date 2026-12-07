import { Router } from 'express';
import { all, get, run, nowIso } from '../../db/index.js';
import { requireSection, hasPerm } from '../../core/auth.js';
import { emit } from '../../core/events.js';
import { ORDER_STAGES, taskView, startOfToday } from '../../rules/domain.js';
import { summary } from '../ai/brain.js';
import { advanceOrder, recordQc } from '../production/production.js';
import { QC_CHECKS, POSITIONS, orderStage } from '../../rules/process.js';
import { notifyStaff } from '../crm/sales.js';

const r = Router();

const TASK_SQL = `SELECT t.*, u.name AS assignee_name, u.title AS assignee_title, o.number AS order_number, o.client_name, o.stage AS order_stage,
    o.qc_passed_at, o.client_phone, o.item AS order_item, o.due_date AS order_due, l.name AS lead_name, l.phone AS lead_phone, l.item AS lead_item,
    l.measure_at AS lead_measure_at, COALESCE(NULLIF(l.measure_address, ''), NULLIF(ol.measure_address, ''), NULLIF(l.region, ''), NULLIF(ol.region, '')) AS address,
    cb.name AS created_by_name
  FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN orders o ON o.id = t.order_id LEFT JOIN leads l ON l.id = t.lead_id
  LEFT JOIN leads ol ON ol.id = o.lead_id LEFT JOIN users cb ON cb.id = t.created_by`;

r.get('/overview', requireSection('coord'), async (req, res) => {
  const today = startOfToday();
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const tasks = (await all(`${TASK_SQL} WHERE (t.done = 0 AND t.due_at < ?) OR (t.done = 1 AND t.done_at >= ?) OR (t.due_at >= ? AND t.due_at < ?)
    ORDER BY t.done, t.due_at`, tomorrow.toISOString(), today.toISOString(), today.toISOString(), tomorrow.toISOString())).map(taskView);

  // Bosqichlar: buyurtmalar soni + kechikishlar
  const lateOpen = (await all(`${TASK_SQL} WHERE t.done = 0`)).map(taskView).filter((t) => t.status === 'late');
  const lateOrders = (await all(`SELECT id, stage FROM orders WHERE stage != 'closed' AND stage_due_at < ?`, new Date().toISOString()));
  const counts = Object.fromEntries((await all(`SELECT stage, COUNT(*) c FROM orders GROUP BY stage`)).map((x) => [x.stage, Number(x.c)]));
  const stages = ORDER_STAGES.filter((s) => s.id !== 'closed').map((s) => {
    const late = lateOpen.filter((t) => t.order_stage === s.id).length + lateOrders.filter((o) => o.stage === s.id).length;
    const todayCount = tasks.filter((t) => t.order_stage === s.id && t.status === 'today').length;
    return {
      ...s, count: counts[s.id] || 0,
      tone: late ? 'red' : todayCount ? 'orange' : 'green',
      note: late ? `${late} ta kechikish` : todayCount ? `Bugun ${todayCount} ta ish` : 'Hammasi o‘z vaqtida',
    };
  });

  // Xodimlar yuklamasi: bugungi + kechikkan ochiq ishlar soati / 8 soat
  const team = (await all(`SELECT u.id, u.name, u.title, u.initials,
      COALESCE(SUM(CASE WHEN t.done = 0 AND t.due_at < ? THEN t.hours END), 0) AS hours
    FROM users u LEFT JOIN tasks t ON t.assignee_id = u.id
    WHERE u.role = 'worker' AND u.active = 1 GROUP BY u.id ORDER BY hours DESC`, tomorrow.toISOString()))
    .map((m) => ({ ...m, load: Math.min(100, Math.round((Number(m.hours) / 8) * 100)) }));

  const activeOrders = Object.entries(counts).filter(([k]) => k !== 'closed').reduce((a, [, v]) => a + v, 0);
  res.json({ stages, tasks, team, summary: (await summary()), activeOrders, staffCount: Number((await get(`SELECT COUNT(*) c FROM users WHERE active = 1 AND role != 'agent'`)).c) });
});

// Vazifa berish: rahbar va koordinator (sotuv menejeri ham o'ziga/xodimga bera oladi)
r.post('/tasks', async (req, res) => {
  if (!hasPerm(req.user, 'coord') && !hasPerm(req.user, 'crm')) return res.status(403).json({ error: 'Ruxsat yo‘q' });
  const b = req.body || {};
  if (!b.title?.trim()) return res.status(400).json({ error: 'Vazifa matni majburiy' });
  const assignee = (await get('SELECT id, name FROM users WHERE id = ? AND active = 1', b.assigneeId));
  let due = b.dueAt ? new Date(b.dueAt) : null;
  if (!due || isNaN(due)) { due = startOfToday(); due.setHours(18, 0, 0, 0); }
  const id = (await run(`INSERT INTO tasks (title, order_id, lead_id, assignee_id, due_at, hours, created_by) VALUES (?,?,?,?,?,?,?)`,
    b.title.trim(), b.orderId || null, b.leadId || null, assignee?.id ?? null, due.toISOString(), Math.max(1, Number(b.hours) || 2), req.user.id)).id;
  if (b.leadId) await run(`INSERT INTO lead_activities (lead_id, user_id, kind, text) VALUES (?,?, 'system', ?)`, b.leadId, req.user.id, `Vazifa: ${b.title.trim()}${assignee ? ` → ${assignee.name}` : ''}`);
  if (assignee && assignee.id !== req.user.id) void notifyStaff(assignee.id, `🆕 Sizga vazifa: <b>${b.title.trim().replace(/[<>&]/g, '')}</b>`, { text: '📋 Vazifani ochish', route: `vazifalarim?task=${id}` });
  emit('task.created', { actor: req.user, entity: 'task', entityId: id, details: b.title, scope: 'coord', message: assignee ? `Vazifa ${assignee.name}ga yuborildi` : 'Vazifa yaratildi' });
  res.status(201).json(taskView((await get(`${TASK_SQL} WHERE t.id = ?`, id))));
});

r.patch('/tasks/:id', async (req, res) => {
  const t = (await get('SELECT * FROM tasks WHERE id = ?', req.params.id));
  if (!t) return res.status(404).json({ error: 'Vazifa topilmadi' });
  const isOwnTask = t.assignee_id === req.user.id;
  if (!hasPerm(req.user, 'coord') && !isOwnTask) return res.status(403).json({ error: 'Ruxsat yo‘q' });
  const done = req.body?.done ? 1 : 0;
  // Ishlab chiqarish bosqichi vazifasi bajarildi = bosqich tasdig'i → buyurtma keyingi bosqichga o'tadi
  if (done && t.stage && t.order_id) {
    const o = await get('SELECT stage FROM orders WHERE id = ?', t.order_id);
    if (o?.stage === t.stage) {
      try { await advanceOrder(t.order_id, req.user, { note: req.body?.note }); } catch (e) { return res.status(e.status || 500).json({ error: e.message }); }
      return res.json(taskView((await get(`${TASK_SQL} WHERE t.id = ?`, t.id))));
    }
  }
  (await run('UPDATE tasks SET done = ?, done_at = ? WHERE id = ?', done, done ? nowIso() : null, t.id));
  emit(done ? 'task.done' : 'task.reopened', { actor: req.user, entity: 'task', entityId: t.id, details: t.title, scope: 'coord' });
  res.json(taskView((await get(`${TASK_SQL} WHERE t.id = ?`, t.id))));
});

// Sifat nazorati (9-bosqich) — vazifa mas'uli o'z vazifasidan kiritadi
r.post('/tasks/:id/qc', async (req, res) => {
  const t = (await get('SELECT * FROM tasks WHERE id = ?', req.params.id));
  if (!t || t.stage !== 'qc' || !t.order_id) return res.status(404).json({ error: 'Sifat nazorati vazifasi topilmadi' });
  if (!hasPerm(req.user, 'erp') && t.assignee_id !== req.user.id) return res.status(403).json({ error: 'Ruxsat yo‘q' });
  try { res.json(await recordQc(t.order_id, req.user, { checks: req.body?.checks || {}, note: req.body?.note })); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

// Vazifa berish oynasi uchun: xodimlar va ochiq buyurtmalar
r.get('/options', async (req, res) => {
  if (!hasPerm(req.user, 'coord') && !hasPerm(req.user, 'crm')) return res.status(403).json({ error: 'Ruxsat yo‘q' });
  res.json({
    users: (await all(`SELECT id, name, title, role FROM users WHERE active = 1 AND role != 'agent' ORDER BY CASE role WHEN 'worker' THEN 0 ELSE 1 END, name`)),
    orders: (await all(`SELECT id, number, client_name FROM orders WHERE stage != 'closed' ORDER BY id DESC`)),
  });
});

// Mening vazifalarim: har bir xodim o'z vazifalarini ko'radi
r.get('/my-tasks', requireSection('tasks'), async (req, res) => {
  const since = req.query.all ? new Date(Date.now() - 30 * 86_400_000).toISOString() : startOfToday().toISOString();
  const tasks = (await all(`${TASK_SQL} WHERE t.assignee_id = ? AND (t.done = 0 OR t.done_at >= ?) ORDER BY t.done, t.due_at, t.done_at DESC LIMIT 300`, req.user.id, since)).map(taskView);
  res.json({ tasks, qcChecks: QC_CHECKS });
});

// ---------------------------------------------------------------- Vazifalar ro'yxati (filtr bilan)
r.get('/tasks', requireSection('coord'), async (req, res) => {
  const { status = 'open', assignee, q, from, to } = req.query;
  const where = []; const p = [];
  const now = new Date().toISOString();
  if (status === 'open') where.push('t.done = 0');
  else if (status === 'late') { where.push('t.done = 0 AND t.due_at < ?'); p.push(now); }
  else if (status === 'done') where.push('t.done = 1');
  if (assignee === 'none') where.push('t.assignee_id IS NULL');
  else if (assignee) { where.push('t.assignee_id = ?'); p.push(Number(assignee)); }
  if (q?.trim()) { where.push('(t.title ILIKE ? OR o.number ILIKE ? OR o.client_name ILIKE ? OR l.name ILIKE ?)'); const like = `%${q.trim()}%`; p.push(like, like, like, like); }
  if (from) { where.push('t.due_at >= ?'); p.push(new Date(from).toISOString()); }
  if (to) { where.push('t.due_at < ?'); p.push(new Date(to).toISOString()); }
  const rows = (await all(`${TASK_SQL} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY t.done, t.due_at ${status === 'done' ? 'DESC' : ''} LIMIT 400`, ...p)).map(taskView);
  const counts = await get(`SELECT COUNT(*) FILTER (WHERE done = 0) AS open, COUNT(*) FILTER (WHERE done = 0 AND due_at < ?) AS late,
    COUNT(*) FILTER (WHERE done = 1 AND done_at >= ?) AS done_week FROM tasks`, now, new Date(Date.now() - 7 * 86_400_000).toISOString());
  res.json({ tasks: rows, counts: { open: Number(counts.open), late: Number(counts.late), doneWeek: Number(counts.done_week) } });
});

// Vazifani tahrirlash (matn, mas'ul, muddat, soat)
r.put('/tasks/:id', async (req, res) => {
  if (!hasPerm(req.user, 'coord') && !hasPerm(req.user, 'crm')) return res.status(403).json({ error: 'Ruxsat yo‘q' });
  const t = await get('SELECT * FROM tasks WHERE id = ?', req.params.id);
  if (!t) return res.status(404).json({ error: 'Vazifa topilmadi' });
  const b = req.body || {};
  const assignee = b.assigneeId !== undefined ? (b.assigneeId ? await get('SELECT id, name FROM users WHERE id = ? AND active = 1', b.assigneeId) : null) : undefined;
  const due = b.dueAt ? new Date(b.dueAt) : null;
  if (b.dueAt && isNaN(due)) return res.status(400).json({ error: 'Sana noto‘g‘ri' });
  await run(`UPDATE tasks SET title = ?, assignee_id = ?, due_at = ?, hours = ? WHERE id = ?`,
    b.title?.trim() || t.title, assignee === undefined ? t.assignee_id : assignee?.id ?? null, due ? due.toISOString() : t.due_at,
    b.hours ? Math.max(1, Number(b.hours)) : t.hours, t.id);
  if (assignee && assignee.id !== t.assignee_id) void notifyStaff(assignee.id, `🆕 Sizga vazifa: <b>${(b.title || t.title).replace(/[<>&]/g, '')}</b>`, { text: '📋 Vazifani ochish', route: `vazifalarim?task=${t.id}` });
  emit('task.updated', { actor: req.user, entity: 'task', entityId: t.id, details: b.title || t.title, scope: 'coord' });
  res.json(taskView(await get(`${TASK_SQL} WHERE t.id = ?`, t.id)));
});

r.delete('/tasks/:id', async (req, res) => {
  if (!hasPerm(req.user, 'coord')) return res.status(403).json({ error: 'Ruxsat yo‘q' });
  const t = await get('SELECT * FROM tasks WHERE id = ?', req.params.id);
  if (!t) return res.status(404).json({ error: 'Vazifa topilmadi' });
  if (t.stage && !t.done) return res.status(400).json({ error: 'Ishlab chiqarish bosqichi vazifasini o‘chirib bo‘lmaydi — mas’ulini o‘zgartiring' });
  await run('DELETE FROM tasks WHERE id = ?', t.id);
  emit('task.deleted', { actor: req.user, entity: 'task', entityId: t.id, details: t.title, scope: 'coord' });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- Jamoa
r.get('/team', requireSection('coord'), async (req, res) => {
  const now = new Date(); const today = startOfToday().toISOString(); const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const tomorrow = new Date(startOfToday().getTime() + 86_400_000).toISOString();
  const rows = await all(`SELECT u.id, u.name, u.title, u.initials, u.position, u.role, u.telegram_id IS NOT NULL AS tg, u.last_login_at, u.is_demo,
      COUNT(t.id) FILTER (WHERE t.done = 0) AS open,
      COUNT(t.id) FILTER (WHERE t.done = 0 AND t.due_at < ?) AS late,
      COUNT(t.id) FILTER (WHERE t.done = 1 AND t.done_at >= ?) AS done_today,
      COUNT(t.id) FILTER (WHERE t.done = 1 AND t.done_at >= ?) AS done_week,
      COALESCE(SUM(t.hours) FILTER (WHERE t.done = 0 AND t.due_at < ?), 0) AS hours
    FROM users u LEFT JOIN tasks t ON t.assignee_id = u.id
    WHERE u.active = 1 AND u.role != 'agent' GROUP BY u.id ORDER BY u.name`, now.toISOString(), today, week, tomorrow);
  const stageOwners = await all(`SELECT stage_owner_id AS id, COUNT(*) c FROM orders WHERE stage != 'closed' AND stage_owner_id IS NOT NULL GROUP BY stage_owner_id`);
  res.json(rows.map((u) => ({
    ...u, open: Number(u.open), late: Number(u.late), doneToday: Number(u.done_today), doneWeek: Number(u.done_week),
    load: Math.min(100, Math.round((Number(u.hours) / 8) * 100)), positionName: POSITIONS[u.position] || '',
    orders: Number(stageOwners.find((x) => x.id === u.id)?.c || 0),
  })));
});

// ---------------------------------------------------------------- Kunlik hisobotlar
r.get('/reports', requireSection('coord'), async (req, res) => {
  const days = Math.min(31, Math.max(1, Number(req.query.days) || 14));
  const start = startOfToday(); start.setDate(start.getDate() - days + 1);
  const s = start.toISOString();
  const byDay = (rows) => Object.fromEntries(rows.map((r) => [r.d, r]));
  const day = (col) => `to_char((${col})::timestamptz AT TIME ZONE 'Asia/Tashkent', 'YYYY-MM-DD')`;
  const [tasks, created, stages, leads, won, pay] = await Promise.all([
    all(`SELECT ${day('done_at')} d, COUNT(*) c, COUNT(*) FILTER (WHERE done_at > due_at) late FROM tasks WHERE done = 1 AND done_at >= ? GROUP BY 1`, s),
    all(`SELECT ${day('due_at')} d, COUNT(*) c FROM tasks WHERE due_at >= ? GROUP BY 1`, s),
    all(`SELECT ${day('done_at')} d, COUNT(*) c FROM order_stage_log WHERE done_at >= ? GROUP BY 1`, s),
    all(`SELECT ${day('created_at')} d, COUNT(*) c FROM leads WHERE created_at >= ? GROUP BY 1`, s),
    all(`SELECT ${day('won_at')} d, COUNT(*) c, COALESCE(SUM(sum),0) s FROM leads WHERE won_at >= ? GROUP BY 1`, s),
    all(`SELECT ${day('date')} d, COALESCE(SUM(amount) FILTER (WHERE amount > 0),0) inc, COALESCE(-SUM(amount) FILTER (WHERE amount < 0),0) exp FROM transactions WHERE date >= ? GROUP BY 1`, s),
  ]);
  const T = byDay(tasks); const C = byDay(created); const S = byDay(stages); const L = byDay(leads); const W = byDay(won); const P = byDay(pay);
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(startOfToday()); d.setDate(d.getDate() - i);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push({ date: k, planned: Number(C[k]?.c || 0), done: Number(T[k]?.c || 0), doneLate: Number(T[k]?.late || 0), stages: Number(S[k]?.c || 0),
      leads: Number(L[k]?.c || 0), won: Number(W[k]?.c || 0), wonSum: Number(W[k]?.s || 0), income: Number(P[k]?.inc || 0), expense: Number(P[k]?.exp || 0) });
  }
  // tanlangan kun bo'yicha xodimlar
  const sel = req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : out[out.length - 1].date;
  const people = await all(`SELECT u.name, u.position, COUNT(t.id) c FROM tasks t JOIN users u ON u.id = t.assignee_id
    WHERE t.done = 1 AND ${day('t.done_at')} = ? GROUP BY u.id ORDER BY c DESC`, sel);
  const detail = await all(`SELECT t.title, t.done_at, t.due_at, u.name AS assignee FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
    WHERE t.done = 1 AND ${day('t.done_at')} = ? ORDER BY t.done_at DESC LIMIT 100`, sel);
  res.json({ days: out, date: sel, people: people.map((p) => ({ ...p, c: Number(p.c), positionName: POSITIONS[p.position] || '' })), detail });
});

// ---------------------------------------------------------------- Kalendar: vazifalar, o'lchovlar, montaj, topshirish
r.get('/calendar', requireSection('coord'), async (req, res) => {
  const from = req.query.from ? new Date(req.query.from) : startOfToday();
  const to = req.query.to ? new Date(req.query.to) : new Date(from.getTime() + 35 * 86_400_000);
  if (isNaN(from) || isNaN(to)) return res.status(400).json({ error: 'Sana noto‘g‘ri' });
  const f = from.toISOString(); const t = to.toISOString();
  const [tasks, measures, dues, stageDue] = await Promise.all([
    all(`${TASK_SQL} WHERE t.due_at >= ? AND t.due_at < ? ORDER BY t.due_at`, f, t),
    all(`SELECT l.id, l.name, l.measure_at, l.measure_address, l.measure_confirmed, u.name AS who FROM leads l LEFT JOIN users u ON u.id = l.measurer_id
      WHERE l.stage = 'measure' AND l.measure_at >= ? AND l.measure_at < ?`, f, t),
    all(`SELECT id, number, client_name, due_date, stage FROM orders WHERE stage != 'closed' AND due_date >= ? AND due_date < ?`, f, t),
    all(`SELECT o.id, o.number, o.client_name, o.stage, o.stage_due_at, u.name AS who FROM orders o LEFT JOIN users u ON u.id = o.stage_owner_id
      WHERE o.stage IN ('delivery','install') AND o.stage_due_at >= ? AND o.stage_due_at < ?`, f, t),
  ]);
  const ev = [
    ...tasks.filter((x) => !x.stage || !['delivery', 'install'].includes(x.stage)).map((x) => ({ type: 'task', id: x.id, at: x.due_at, title: x.title, who: x.assignee_name, done: !!x.done, late: !x.done && new Date(x.due_at) < new Date() })),
    ...measures.map((x) => ({ type: 'measure', id: x.id, at: x.measure_at, title: `📐 O‘lchov: ${x.name}`, who: x.who, sub: x.measure_address, done: false, confirmed: !!x.measure_confirmed })),
    ...stageDue.map((x) => ({ type: x.stage, id: x.id, at: x.stage_due_at, title: `${x.stage === 'install' ? '🔧 Montaj' : '🚚 Yetkazish'}: ${x.number} ${x.client_name}`, who: x.who })),
    ...dues.map((x) => ({ type: 'due', id: x.id, at: x.due_date, title: `🏁 Topshirish muddati: ${x.number} ${x.client_name}`, sub: orderStage(x.stage).name })),
  ].sort((a, b) => (a.at < b.at ? -1 : 1));
  res.json({ from: f, to: t, events: ev });
});

export default r;
