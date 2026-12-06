import { Router } from 'express';
import { all, get, run, nowIso } from '../db/index.js';
import { hasPerm, requireSection, requirePerm } from '../auth.js';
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

// ---------------------------------------------------------------- Kassa harakatlari (filtr bilan)
r.get('/transactions', wrap(async (req, res) => {
  const { days = 30, type = 'all', q, method } = req.query;
  const where = [`category != 'boshlangich'`, 'date >= ?']; const p = [new Date(Date.now() - Math.min(366, Number(days) || 30) * 86_400_000).toISOString()];
  if (type === 'in') where.push('amount > 0'); else if (type === 'out') where.push('amount < 0');
  if (['naqd', 'karta'].includes(method)) { where.push('method = ?'); p.push(method); }
  if (q?.trim()) { where.push('t.title ILIKE ?'); p.push(`%${q.trim()}%`); }
  const rows = await all(`SELECT t.*, u.name AS created_by_name FROM transactions t LEFT JOIN users u ON u.id = t.created_by WHERE ${where.join(' AND ')} ORDER BY date DESC, t.id DESC LIMIT 500`, ...p);
  const income = rows.filter((x) => x.amount > 0).reduce((a, x) => a + Number(x.amount), 0);
  const expense = rows.filter((x) => x.amount < 0).reduce((a, x) => a - Number(x.amount), 0);
  res.json({ rows: rows.map((x) => ({ ...x, amount: Number(x.amount) })), income, expense, categories: CATEGORY_NAMES, cash: await cashBalances() });
}));

// ---------------------------------------------------------------- Ombor
r.get('/stock', wrap(async (req, res) => {
  res.json({
    items: (await all('SELECT * FROM stock_items ORDER BY name')).map((x) => ({ ...x, qty: Number(x.qty), unit_price: Number(x.unit_price) })),
    purchases: await all(`SELECT p.*, c.name AS created_by_name, d.name AS decided_by_name FROM purchase_requests p LEFT JOIN users c ON c.id = p.created_by
      LEFT JOIN users d ON d.id = p.decided_by ORDER BY CASE p.status WHEN 'pending' THEN 0 ELSE 1 END, p.created_at DESC LIMIT 60`),
    canApprove: hasPerm(req.user, 'purchases.approve'),
  });
}));
const num = (v, d = 0) => (v === undefined || v === null || v === '' ? d : Math.round(Number(v)) || 0);
r.post('/stock', wrap(async (req, res) => {
  const b = req.body || {};
  if (!b.name?.trim() || !b.unit?.trim()) return res.status(400).json({ error: 'Nomi va o‘lchov birligi majburiy' });
  const { id } = await run(`INSERT INTO stock_items (name, unit, qty, min_qty, max_qty, unit_price, supplier) VALUES (?,?,?,?,?,?,?)`,
    b.name.trim(), b.unit.trim(), Math.max(0, num(b.qty)), Math.max(0, num(b.min)), Math.max(1, num(b.max, 100)), Math.max(0, num(b.price)), b.supplier?.trim() || null);
  emit('stock.created', { actor: req.user, entity: 'stock', entityId: id, details: b.name, scope: 'erp' });
  res.status(201).json(await get('SELECT * FROM stock_items WHERE id = ?', id));
}));

// Tahrirlash yoki kirim/chiqim (delta): { delta: +40 | -12, reason }
r.patch('/stock/:id', wrap(async (req, res) => {
  const it = await get('SELECT * FROM stock_items WHERE id = ?', req.params.id);
  if (!it) return res.status(404).json({ error: 'Material topilmadi' });
  const b = req.body || {};
  const delta = num(b.delta);
  if (it.qty + delta < 0) return res.status(400).json({ error: `Omborda faqat ${it.qty} ${it.unit} bor` });
  await run(`UPDATE stock_items SET name = ?, unit = ?, min_qty = ?, max_qty = ?, unit_price = ?, supplier = ?, qty = qty + ? WHERE id = ?`,
    b.name?.trim() || it.name, b.unit?.trim() || it.unit, b.min !== undefined ? Math.max(0, num(b.min)) : it.min_qty, b.max !== undefined ? Math.max(1, num(b.max)) : it.max_qty,
    b.price !== undefined ? Math.max(0, num(b.price)) : it.unit_price, b.supplier !== undefined ? (b.supplier?.trim() || null) : it.supplier, delta, it.id);
  emit(delta ? 'stock.moved' : 'stock.updated', { actor: req.user, entity: 'stock', entityId: it.id, scope: 'erp',
    details: delta ? `${it.name}: ${delta > 0 ? '+' : ''}${delta} ${it.unit}${b.reason ? ` — ${b.reason}` : ''}` : it.name });
  res.json(await get('SELECT * FROM stock_items WHERE id = ?', it.id));
}));

// Xarid so'rovi (pul chiqimi — faqat rahbar tasdig'i bilan)
r.post('/purchases', wrap(async (req, res) => {
  const b = req.body || {};
  const it = b.stockId ? await get('SELECT * FROM stock_items WHERE id = ?', b.stockId) : null;
  const qty = Math.max(1, num(b.qty, 1));
  const sum = Math.max(0, num(b.sum, it ? it.unit_price * qty : 0));
  const title = it ? `${it.name} — ${qty} ${it.unit}` : String(b.title || '').trim();
  if (!title) return res.status(400).json({ error: 'Nima xarid qilinishini yozing' });
  if (!sum) return res.status(400).json({ error: 'Summani kiriting' });
  const { id } = await run(`INSERT INTO purchase_requests (stock_item_id, title, text, supplier, qty, sum, created_by) VALUES (?,?,?,?,?,?,?)`,
    it?.id ?? null, title, b.note?.trim() || `${req.user.name} so‘rovi`, b.supplier?.trim() || it?.supplier || null, qty, sum, req.user.id);
  emit('purchase.requested', { actor: req.user, entity: 'purchase', entityId: id, details: `${title}: ${sum}`, scope: 'erp', message: `🛒 Xarid so‘rovi: ${title}` });
  res.status(201).json({ id });
}));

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
