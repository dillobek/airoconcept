// Xarid so'rovini tasdiqlash/rad etish — panel ham, Telegram bot ham shu funksiyalarni ishlatadi
import { get, run, tx, nowIso } from '../../db/index.js';
import { emit } from '../../core/events.js';

export async function approvePurchase(id, user, method = 'karta') {
  const p = (await get(`SELECT * FROM purchase_requests WHERE id = ? AND status = 'pending'`, id));
  if (!p) return false;
  (await tx(async () => {
    (await run(`UPDATE purchase_requests SET status = 'approved', decided_by = ?, decided_at = ? WHERE id = ?`, user.id, nowIso(), p.id));
    (await run(`INSERT INTO transactions (date, title, method, amount, category, created_by) VALUES (?,?,?,?,'xomashyo',?)`,
      nowIso(), `Xarid — ${p.title.split(' — ')[0]}${p.supplier ? ` («${p.supplier}»)` : ''}`, method === 'naqd' ? 'naqd' : 'karta', -p.sum, user.id));
    if (p.stock_item_id) (await run('UPDATE stock_items SET qty = qty + ? WHERE id = ?', p.qty, p.stock_item_id));
  }));
  emit('purchase.approved', { actor: user, entity: 'purchase', entityId: p.id, details: String(p.sum), scope: 'all', message: `Xarid tasdiqlandi: ${p.title.split(' — ')[0]}` });
  return true;
}

export async function rejectPurchase(id, user) {
  const p = (await get(`SELECT * FROM purchase_requests WHERE id = ? AND status = 'pending'`, id));
  if (!p) return false;
  (await run(`UPDATE purchase_requests SET status = 'rejected', decided_by = ?, decided_at = ? WHERE id = ?`, user.id, nowIso(), p.id));
  emit('purchase.rejected', { actor: user, entity: 'purchase', entityId: p.id, scope: 'erp', message: 'Xarid rad etildi' });
  return true;
}
