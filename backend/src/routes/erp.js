import { Router } from 'express';
import { all, get, run, nowIso } from '../db/index.js';
import { requireSection, requirePerm } from '../auth.js';
import { emit } from '../events.js';
import { approvePurchase, rejectPurchase } from './purchase-actions.js';
import { recordPayment } from '../sales.js';
import { advanceOrder, recordQc, signAct, reassignStage, orderTimeline, gateError } from '../production.js';
import { ORDER_STAGES as ORDER_FLOW, QC_CHECKS, POSITIONS } from '../process.js';
import { orderView, cashBalances, monthStats, CATEGORY_NAMES } from '../domain.js';

const r = Router();
r.use(requireSection('erp'));

const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Server xatosi' }); if (!e.status) console.error('[erp]', e); }
};
const ORDER_SQL = `SELECT o.*, u.name AS owner_name FROM orders o LEFT JOIN users u ON u.id = o.stage_owner_id`;

const METHODS = ['naqd', 'karta'];
const CATEGORIES = Object.keys(CATEGORY_NAMES);

r.get('/overview', async (req, res) => {
  const orders = (await all(`${ORDER_SQL} ORDER BY CASE o.stage WHEN 'closed' THEN 1 ELSE 0 END, o.created_at DESC, o.id DESC`)).map(orderView);
  const open = orders.filter((o) => o.rest > 0);
  res.json({
    cash: (await cashBalances()),
    month: (await monthStats()),
    debt: { total: open.reduce((a, o) => a + o.rest, 0), overdueCount: open.filter((o) => o.overdue).length },
    orders,
    orderStages: ORDER_FLOW.map((x) => ({ id: x.id, n: x.n, name: x.name, todo: x.todo, gate: x.gate || null, owners: x.owners.map((p) => POSITIONS[p]) })),
    transactions: (await all(`SELECT t.*, u.name AS created_by_name FROM transactions t LEFT JOIN users u ON u.id = t.created_by WHERE category != 'boshlangich' ORDER BY date DESC, id DESC LIMIT 8`)),
    stock: (await all(`SELECT * FROM stock_items ORDER BY CAST(qty AS REAL) / max_qty`)),
    purchases: (await all(`SELECT p.*, u.name AS decided_by_name FROM purchase_requests p LEFT JOIN users u ON u.id = p.decided_by ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC LIMIT 4`)),
    categories: CATEGORY_NAMES,
  });
});

// Kirim / chiqim
r.post('/transactions', async (req, res) => {
  const b = req.body || {};
  const amount = Math.round(Number(b.amount));
  if (!b.title?.trim() || !amount) return res.status(400).json({ error: 'Izoh va summa majburiy' });
  if (!METHODS.includes(b.method)) return res.status(400).json({ error: 'To‘lov turi noto‘g‘ri' });
  const category = CATEGORIES.includes(b.category) ? b.category : (amount > 0 ? 'sotuv' : 'boshqa');
  const id = (await run(`INSERT INTO transactions (date, title, method, amount, category, created_by) VALUES (?,?,?,?,?,?)`,
    nowIso(), b.title.trim(), b.method, amount, category, req.user.id)).id;
  emit(amount > 0 ? 'cash.income' : 'cash.expense', { actor: req.user, entity: 'transaction', entityId: id, details: `${amount} ${b.method}`, scope: 'erp' });
  res.status(201).json({ id });
});

// Buyurtma bo'yicha to'lov: kassa + buyurtma; 70% yetsa — sotuv yakunlanadi va ishlab chiqarish boshlanadi
r.post('/orders/:id/payments', wrap(async (req, res) => {
  await recordPayment(Number(req.params.id), req.user, { amount: req.body?.amount, method: req.body?.method });
  res.json(orderView(await get(`${ORDER_SQL} WHERE o.id = ?`, req.params.id)));
}));

// Buyurtma kartasi: 13 bosqich tarixi bilan
r.get('/orders/:id', wrap(async (req, res) => {
  const o = await get(`${ORDER_SQL} WHERE o.id = ?`, req.params.id);
  if (!o) return res.status(404).json({ error: 'Buyurtma topilmadi' });
  const view = orderView(o);
  res.json({
    order: { ...view, gateError: gateError(o, o.stage) },
    timeline: await orderTimeline(o.id),
    qcChecks: QC_CHECKS,
    staff: await all(`SELECT id, name, position FROM users WHERE active = 1 AND role != 'agent' ORDER BY name`),
    payments: await all(`SELECT date, amount, method, title FROM transactions WHERE order_id = ? ORDER BY date`, o.id),
  });
}));

// Joriy bosqich bajarildi (tasdiq) → keyingi bosqich
r.post('/orders/:id/advance', wrap(async (req, res) => {
  await advanceOrder(Number(req.params.id), req.user, { note: req.body?.note });
  res.json(orderView(await get(`${ORDER_SQL} WHERE o.id = ?`, req.params.id)));
}));

// 9-bosqich: sifat nazorati
r.post('/orders/:id/qc', wrap(async (req, res) => {
  res.json(await recordQc(Number(req.params.id), req.user, { checks: req.body?.checks || {}, note: req.body?.note }));
}));

// 13-bosqich: qabul hujjati imzolandi
r.post('/orders/:id/act', wrap(async (req, res) => {
  await signAct(Number(req.params.id), req.user);
  res.json({ ok: true });
}));

// Mas'ul / muddatni o'zgartirish
r.patch('/orders/:id', wrap(async (req, res) => {
  await reassignStage(Number(req.params.id), req.user, { ownerId: req.body?.ownerId, dueAt: req.body?.dueAt });
  res.json(orderView(await get(`${ORDER_SQL} WHERE o.id = ?`, req.params.id)));
}));

// Xarid so'rovi: faqat rahbar tasdiqlaydi (pul chiqimi)
r.post('/purchases/:id/approve', requirePerm('purchases.approve'), async (req, res) => {
  if (!(await approvePurchase(Number(req.params.id), req.user, req.body?.method))) return res.status(404).json({ error: 'So‘rov topilmadi yoki hal qilingan' });
  res.json({ ok: true });
});

r.post('/purchases/:id/reject', requirePerm('purchases.approve'), async (req, res) => {
  if (!(await rejectPurchase(Number(req.params.id), req.user))) return res.status(404).json({ error: 'So‘rov topilmadi yoki hal qilingan' });
  res.json({ ok: true });
});

// Excel (CSV) eksport
r.get('/export/orders.csv', async (req, res) => {
  const rows = (await all('SELECT * FROM orders ORDER BY id')).map(orderView);
  const head = ['Buyurtma', 'Mijoz', 'Telefon', 'Mahsulot', 'Bosqich', 'Umumiy', 'To‘langan', 'Qoldiq', 'Muddat'];
  const lines = [head, ...rows.map((o) => [o.number, o.client_name, o.client_phone || '', o.item, o.stageName, o.total, o.paid, o.rest, (o.due_date || '').slice(0, 10)])];
  const csv = lines.map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="airoconcept-buyurtmalar.csv"' });
  res.send('﻿' + csv);
});

export default r;
