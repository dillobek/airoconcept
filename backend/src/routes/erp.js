import { Router } from 'express';
import { all, get, run, tx, nowIso } from '../db/index.js';
import { requireSection, requirePerm } from '../auth.js';
import { emit } from '../events.js';
import { approvePurchase, rejectPurchase } from './purchase-actions.js';
import { notifyClientForOrder } from '../clients.js';
import { orderView, cashBalances, monthStats, CATEGORY_NAMES, ORDER_STAGES } from '../domain.js';

const r = Router();
r.use(requireSection('erp'));

const METHODS = ['naqd', 'karta'];
const CATEGORIES = Object.keys(CATEGORY_NAMES);

r.get('/overview', async (req, res) => {
  const orders = (await all(`SELECT * FROM orders ORDER BY CASE stage WHEN 'closed' THEN 1 ELSE 0 END, created_at DESC, id DESC`)).map(orderView);
  const open = orders.filter((o) => o.rest > 0);
  res.json({
    cash: (await cashBalances()),
    month: (await monthStats()),
    debt: { total: open.reduce((a, o) => a + o.rest, 0), overdueCount: open.filter((o) => o.overdue).length },
    orders,
    orderStages: ORDER_STAGES,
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

// Buyurtma bo'yicha to'lov qabul qilish -> kassa + buyurtma + savdo
r.post('/orders/:id/payments', async (req, res) => {
  const o = (await get('SELECT * FROM orders WHERE id = ?', req.params.id));
  if (!o) return res.status(404).json({ error: 'Buyurtma topilmadi' });
  const rest = o.total - o.paid;
  const amount = Math.min(Math.round(Number(req.body?.amount) || 0), rest);
  const method = METHODS.includes(req.body?.method) ? req.body.method : 'karta';
  if (amount <= 0) return res.status(400).json({ error: 'Summa noto‘g‘ri yoki qarz yo‘q' });
  (await tx(async () => {
    (await run('UPDATE orders SET paid = paid + ? WHERE id = ?', amount, o.id));
    (await run(`INSERT INTO transactions (date, title, method, amount, category, order_id, created_by) VALUES (?,?,?,?,'sotuv',?,?)`,
      nowIso(), `To‘lov — ${o.number} ${o.client_name}`, method, amount, o.id, req.user.id));
    // qarz yopilsa, eslatish vazifalari ham yopiladi
    if (amount === rest) (await run(`UPDATE tasks SET done = 1, done_at = ? WHERE order_id = ? AND done = 0 AND title LIKE 'Qoldiq%'`, nowIso(), o.id));
  }));
  emit('payment.received', { actor: req.user, entity: 'order', entityId: o.id, details: `${amount} ${method}`, scope: 'all' });
  const fmt = (n) => Math.round(n).toLocaleString('ru-RU').replace(/\u00a0/g, ' ');
  notifyClientForOrder(o.id, `✅ ${o.number} buyurtmangiz bo‘yicha ${fmt(amount)} so‘m to‘lov qabul qilindi.${rest - amount > 0 ? `\nQoldiq: ${fmt(rest - amount)} so‘m.` : '\nBuyurtma to‘liq to‘landi. Rahmat!'}`);
  res.json(orderView((await get('SELECT * FROM orders WHERE id = ?', o.id))));
});

// Buyurtma bosqichini o'zgartirish
r.patch('/orders/:id', async (req, res) => {
  const o = (await get('SELECT * FROM orders WHERE id = ?', req.params.id));
  if (!o) return res.status(404).json({ error: 'Buyurtma topilmadi' });
  const stage = ORDER_STAGES.some((s) => s.id === req.body?.stage) ? req.body.stage : o.stage;
  (await run('UPDATE orders SET stage = ? WHERE id = ?', stage, o.id));
  emit('order.stage_changed', { actor: req.user, entity: 'order', entityId: o.id, details: `${o.stage} -> ${stage}`, scope: 'all' });
  if (stage !== o.stage) notifyClientForOrder(o.id, `📦 ${o.number} buyurtmangiz yangi bosqichda: <b>${ORDER_STAGES.find((s) => s.id === stage).name}</b>`);
  res.json(orderView((await get('SELECT * FROM orders WHERE id = ?', o.id))));
});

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
