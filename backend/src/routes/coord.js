import { Router } from 'express';
import { all, get, run, nowIso } from '../db/index.js';
import { requireSection, hasPerm } from '../auth.js';
import { emit } from '../events.js';
import { ORDER_STAGES, taskView, startOfToday } from '../domain.js';
import { summary } from '../agent/brain.js';
import { advanceOrder, recordQc } from '../production.js';
import { QC_CHECKS } from '../process.js';

const r = Router();

const TASK_SQL = `SELECT t.*, u.name AS assignee_name, u.title AS assignee_title, o.number AS order_number, o.client_name, o.stage AS order_stage,
    o.qc_passed_at, l.name AS lead_name, l.phone AS lead_phone
  FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN orders o ON o.id = t.order_id LEFT JOIN leads l ON l.id = t.lead_id`;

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
  const id = (await run(`INSERT INTO tasks (title, order_id, assignee_id, due_at, hours, created_by) VALUES (?,?,?,?,?,?)`,
    b.title.trim(), b.orderId || null, assignee?.id ?? null, due.toISOString(), Math.max(1, Number(b.hours) || 2), req.user.id)).id;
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
  const today = startOfToday().toISOString();
  const tasks = (await all(`${TASK_SQL} WHERE t.assignee_id = ? AND (t.done = 0 OR t.done_at >= ?) ORDER BY t.done, t.due_at`, req.user.id, today)).map(taskView);
  res.json({ tasks, qcChecks: QC_CHECKS });
});

export default r;
