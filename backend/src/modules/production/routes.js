import { Router } from 'express';
import { all, get, run, tx, nowIso } from '../../db/index.js';
import { hasPerm, requireSection, requirePerm } from '../../core/auth.js';
import { emit } from '../../core/events.js';
import { approvePurchase, rejectPurchase } from './purchases.js';
import { recordPayment } from '../crm/sales.js';
import { advanceOrder, recordQc, signAct, reassignStage, orderTimeline, gateError } from './production.js';
import { ORDER_STAGES as ORDER_FLOW, QC_CHECKS, POSITIONS } from '../../rules/process.js';
import { orderView, cashBalances, monthStats, CATEGORY_NAMES } from '../../rules/domain.js';

import { receivables } from '../../rules/metrics.js';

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
  res.json({
    cash: (await cashBalances()),
    month: (await monthStats()),
    debt: receivables(orders),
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

// Buyurtma ma'lumotlarini tahrirlash: mijoz, telefon, mahsulot, summa, topshirish muddati
r.put('/orders/:id/info', wrap(async (req, res) => {
  const o = await get('SELECT * FROM orders WHERE id = ?', req.params.id);
  if (!o) return res.status(404).json({ error: 'Buyurtma topilmadi' });
  const b = req.body || {};
  const name = b.client_name !== undefined ? String(b.client_name).trim() : o.client_name;
  const item = b.item !== undefined ? String(b.item).trim() : o.item;
  if (!name || !item) return res.status(400).json({ error: 'Mijoz va mahsulot bo‘sh bo‘lmasin' });
  const total = b.total !== undefined ? Math.round(Number(b.total)) : Number(o.total);
  if (!(total > 0)) return res.status(400).json({ error: 'Shartnoma summasi noto‘g‘ri' });
  let due = o.due_date;
  if (b.due_date !== undefined) {
    if (!b.due_date) due = null;
    else { const d = new Date(b.due_date); if (isNaN(d)) return res.status(400).json({ error: 'Sana noto‘g‘ri' }); due = d.toISOString(); }
  }
  const phone = b.client_phone !== undefined ? (String(b.client_phone).trim() || null) : o.client_phone;
  await run('UPDATE orders SET client_name = ?, client_phone = ?, item = ?, total = ?, due_date = ? WHERE id = ?', name.slice(0, 300), phone, item.slice(0, 500), total, due, o.id);
  if (o.lead_id) await run('UPDATE leads SET sum = ?, updated_at = ? WHERE id = ?', total, nowIso(), o.lead_id);
  emit('order.updated', { actor: req.user, entity: 'order', entityId: o.id, scope: 'erp', details: `${o.number}: ${name}, ${total}` });
  res.json(orderView(await get(`${ORDER_SQL} WHERE o.id = ?`, o.id)));
}));

// Buyurtmani o'chirish (xato yaratilgan). To'lovi bo'lsa — avval kassadagi to'lovlar o'chiriladi.
r.delete('/orders/:id', wrap(async (req, res) => {
  if (!hasPerm(req.user, 'records.delete')) return res.status(403).json({ error: 'O‘chirish uchun «Yozuvlarni o‘chirish» ruxsati kerak' });
  const o = await get('SELECT * FROM orders WHERE id = ?', req.params.id);
  if (!o) return res.status(404).json({ error: 'Buyurtma topilmadi' });
  if (Number(o.paid) > 0) return res.status(400).json({ error: `Buyurtmaga ${Number(o.paid).toLocaleString('ru-RU')} so‘m to‘langan. Avval Kassa bo‘limida uning to‘lovlarini o‘chiring.` });
  await tx(async () => {
    await run('DELETE FROM order_stage_log WHERE order_id = ?', o.id);
    await run('DELETE FROM tasks WHERE order_id = ?', o.id);
    await run('UPDATE transactions SET order_id = NULL WHERE order_id = ?', o.id);
    await run('DELETE FROM orders WHERE id = ?', o.id);
  });
  emit('order.deleted', { actor: req.user, entity: 'order', entityId: o.id, scope: 'erp', details: `${o.number} ${o.client_name}` });
  res.json({ ok: true });
}));

// Kassa yozuvini tahrirlash. Buyurtma to'lovi bo'lsa — buyurtmaning «to'langan» summasi ham to'g'rilanadi.
r.patch('/transactions/:id', wrap(async (req, res) => {
  const t = await get('SELECT * FROM transactions WHERE id = ?', req.params.id);
  if (!t) return res.status(404).json({ error: 'Yozuv topilmadi' });
  const b = req.body || {};
  const amount = b.amount !== undefined ? Math.round(Number(b.amount)) : Number(t.amount);
  if (!amount) return res.status(400).json({ error: 'Summa noto‘g‘ri' });
  if (t.order_id && amount < 0) return res.status(400).json({ error: 'Buyurtma to‘lovi kirim bo‘lishi kerak' });
  const method = b.method !== undefined ? b.method : t.method;
  if (!METHODS.includes(method)) return res.status(400).json({ error: 'To‘lov turi noto‘g‘ri' });
  const category = b.category !== undefined && CATEGORIES.includes(b.category) ? b.category : t.category;
  const title = b.title !== undefined ? String(b.title).trim() : t.title;
  if (!title) return res.status(400).json({ error: 'Izoh bo‘sh bo‘lmasin' });
  let date = t.date;
  if (b.date) { const d = new Date(b.date); if (isNaN(d)) return res.status(400).json({ error: 'Sana noto‘g‘ri' }); date = d.toISOString(); }
  await tx(async () => {
    if (t.order_id) {
      const diff = amount - Number(t.amount);
      const o = await get('SELECT paid FROM orders WHERE id = ?', t.order_id);
      if (o && Number(o.paid) + diff < 0) throw Object.assign(new Error('Buyurtmaning to‘langan summasi manfiy bo‘lib qoladi'), { status: 400 });
      if (diff) await run('UPDATE orders SET paid = paid + ? WHERE id = ?', diff, t.order_id);
    }
    await run('UPDATE transactions SET title = ?, amount = ?, method = ?, category = ?, date = ? WHERE id = ?', title.slice(0, 500), amount, method, category, date, t.id);
  });
  emit('cash.updated', { actor: req.user, entity: 'transaction', entityId: t.id, scope: 'erp', details: `${t.amount} → ${amount} ${method}` });
  res.json({ ok: true });
}));

r.delete('/transactions/:id', wrap(async (req, res) => {
  if (!hasPerm(req.user, 'records.delete')) return res.status(403).json({ error: 'O‘chirish uchun «Yozuvlarni o‘chirish» ruxsati kerak' });
  const t = await get('SELECT * FROM transactions WHERE id = ?', req.params.id);
  if (!t) return res.status(404).json({ error: 'Yozuv topilmadi' });
  await tx(async () => {
    if (t.order_id && Number(t.amount) > 0) await run('UPDATE orders SET paid = GREATEST(0, paid - ?) WHERE id = ?', Number(t.amount), t.order_id);
    await run('DELETE FROM transactions WHERE id = ?', t.id);
  });
  emit('cash.deleted', { actor: req.user, entity: 'transaction', entityId: t.id, scope: 'erp', details: `${t.title}: ${t.amount} ${t.method}` });
  res.json({ ok: true });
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

r.delete('/stock/:id', wrap(async (req, res) => {
  if (!hasPerm(req.user, 'records.delete')) return res.status(403).json({ error: 'O‘chirish uchun «Yozuvlarni o‘chirish» ruxsati kerak' });
  const it = await get('SELECT * FROM stock_items WHERE id = ?', req.params.id);
  if (!it) return res.status(404).json({ error: 'Material topilmadi' });
  await tx(async () => {
    await run('UPDATE purchase_requests SET stock_item_id = NULL WHERE stock_item_id = ?', it.id);
    await run('DELETE FROM stock_items WHERE id = ?', it.id);
  });
  emit('stock.deleted', { actor: req.user, entity: 'stock', entityId: it.id, scope: 'erp', details: it.name });
  res.json({ ok: true });
}));

// Kutilayotgan xarid so'rovini tahrirlash / bekor qilish (tasdiqlangani — kassaga yozilgan, o'zgarmaydi)
const pendingPurchase = async (req, res) => {
  const p = await get('SELECT * FROM purchase_requests WHERE id = ?', req.params.id);
  if (!p) { res.status(404).json({ error: 'So‘rov topilmadi' }); return null; }
  if (p.status !== 'pending') { res.status(400).json({ error: 'Hal qilingan so‘rovni o‘zgartirib bo‘lmaydi' }); return null; }
  const own = p.created_by === req.user.id || hasPerm(req.user, 'purchases.approve') || hasPerm(req.user, 'records.delete');
  if (!own) { res.status(403).json({ error: 'Faqat so‘rov muallifi yoki rahbar o‘zgartira oladi' }); return null; }
  return p;
};
r.patch('/purchases/:id', wrap(async (req, res) => {
  const p = await pendingPurchase(req, res); if (!p) return;
  const b = req.body || {};
  const title = b.title !== undefined ? String(b.title).trim() : p.title;
  const qty = b.qty !== undefined ? Math.max(1, num(b.qty, 1)) : p.qty;
  const sum = b.sum !== undefined ? Math.max(0, num(b.sum)) : Number(p.sum);
  if (!title || !sum) return res.status(400).json({ error: 'Nomi va summa majburiy' });
  await run('UPDATE purchase_requests SET title = ?, qty = ?, sum = ?, supplier = ?, text = ? WHERE id = ?', title.slice(0, 300), qty, sum,
    b.supplier !== undefined ? (String(b.supplier).trim() || null) : p.supplier, b.note !== undefined ? (String(b.note).trim() || p.text) : p.text, p.id);
  emit('purchase.updated', { actor: req.user, entity: 'purchase', entityId: p.id, scope: 'erp', details: `${title}: ${sum}` });
  res.json({ ok: true });
}));
r.delete('/purchases/:id', wrap(async (req, res) => {
  const p = await pendingPurchase(req, res); if (!p) return;
  await run('DELETE FROM purchase_requests WHERE id = ?', p.id);
  emit('purchase.deleted', { actor: req.user, entity: 'purchase', entityId: p.id, scope: 'erp', details: p.title });
  res.json({ ok: true });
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
