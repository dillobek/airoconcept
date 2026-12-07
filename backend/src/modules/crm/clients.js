// Mijozlar: Telegram orqali ro'yxat, buyurtmalarini topish, xabarnomalar
import { all, get, run, nowIso } from '../../db/index.js';
import { hasPerm } from '../../core/auth.js';
import { sendMessage, webAppKeyboard, clientAppKeyboard, escHtml } from '../../core/telegram.js';
import { orderView, LEAD_STAGES } from '../../rules/domain.js';
import { CLIENT_STEPS } from '../../rules/process.js';

const digits = (s) => String(s || '').replace(/\D/g, '');
const last9 = (s) => digits(s).slice(-9);

/** Telegram foydalanuvchisi bo'yicha mijozni yaratish/yangilash */
export async function upsertClient({ telegramId, name, username }) {
  const tg = String(telegramId);
  const c = await get('SELECT * FROM clients WHERE telegram_id = ?', tg);
  if (c) {
    await run('UPDATE clients SET username = ?, last_seen_at = ?, name = COALESCE(name, ?) WHERE id = ?', username || c.username, nowIso(), name || null, c.id);
    return get('SELECT * FROM clients WHERE id = ?', c.id);
  }
  const { id } = await run('INSERT INTO clients (telegram_id, name, username, last_seen_at) VALUES (?,?,?,?)', tg, name || null, username || null, nowIso());
  return get('SELECT * FROM clients WHERE id = ?', id);
}

// Mijozga ko'rinadigan holat nomlari
const LEAD_STATUS = {
  new: 'Qabul qilindi', contacted: 'Menejer bog‘landi', measure: 'O‘lchovga yozildi', measured: 'O‘lchov olindi',
  design: 'Dizayn tayyorlanmoqda', offer: 'Taklif yuborildi', negotiation: 'Taklif muhokamada', contract: 'Shartnoma — avans kutilmoqda',
  won: 'Ishlab chiqarishga topshirildi', lost: 'Yopilgan',
};

/** Mijozning so'rovlari va buyurtmalari (lid orqali yoki telefon raqami mos kelsa) */
export async function clientOverview(client) {
  const leads = await all(`SELECT id, item, stage, created_at FROM leads WHERE client_id = ? ORDER BY id DESC`, client.id);
  let orders = await all(`SELECT o.* FROM orders o LEFT JOIN leads l ON l.id = o.lead_id WHERE l.client_id = ? ORDER BY o.id DESC`, client.id);
  if (client.phone_verified && last9(client.phone).length === 9) {
    const byPhone = await all(`SELECT * FROM orders WHERE right(regexp_replace(coalesce(client_phone, ''), '[^0-9]', '', 'g'), 9) = ? ORDER BY id DESC`, last9(client.phone));
    for (const o of byPhone) if (!orders.some((x) => x.id === o.id)) orders.push(o);
  }
  const orderLeadIds = new Set(orders.map((o) => o.lead_id).filter(Boolean));
  return {
    client: { name: client.name, phone: client.phone, phoneVerified: !!client.phone_verified },
    requests: leads.filter((l) => !orderLeadIds.has(l.id)).map((l) => ({ id: l.id, item: l.item, status: LEAD_STATUS[l.stage] || l.stage, stage: l.stage, created_at: l.created_at })),
    orders: orders.map(orderView).map((o) => ({
      id: o.id, number: o.number, item: o.item, stage: o.stage, stageName: o.stageName,
      step: o.clientStep, stepName: o.clientStepName, total: o.total, paid: o.paid, rest: o.rest, due_date: o.due_date,
    })),
    leadStages: LEAD_STAGES.map((x) => ({ id: x.id, name: x.name })), steps: CLIENT_STEPS.map((x) => x.name),
  };
}

/** Buyurtmaga bog'langan mijozning Telegram ID'si */
export async function clientTelegramForOrder(orderId) {
  const o = await get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!o) return null;
  if (o.lead_id) {
    const c = await get('SELECT c.telegram_id FROM leads l JOIN clients c ON c.id = l.client_id WHERE l.id = ?', o.lead_id);
    if (c) return c.telegram_id;
  }
  if (last9(o.client_phone).length === 9) {
    const c = await get(`SELECT telegram_id FROM clients WHERE phone_verified = 1 AND right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 9) = ? LIMIT 1`, last9(o.client_phone));
    if (c) return c.telegram_id;
  }
  return null;
}

/** Mijozga buyurtmasi haqida xabar (jim — xato bo'lsa ish to'xtamaydi) */
export async function notifyClientForOrder(orderId, text) {
  try {
    const tg = await clientTelegramForOrder(orderId);
    if (tg) await sendMessage(tg, text, clientAppKeyboard('📦 Buyurtmamni ko‘rish'));
  } catch (e) { console.error('[client notify]', e.message); }
}

/** Telegram orqali kelgan yangi so'rov haqida sotuv bo'limiga xabar */
export async function notifySalesNewRequest(lead) {
  const staff = (await all(`SELECT * FROM users WHERE active = 1 AND telegram_id IS NOT NULL`)).filter((u) => hasPerm(u, 'crm'));
  const text = `🛋 <b>Telegram orqali yangi buyurtma so‘rovi</b>\n${escHtml(lead.name)} · ${escHtml(lead.phone || 'telefon yo‘q')}\n${escHtml(lead.item)}`;
  for (const u of staff) await sendMessage(u.telegram_id, text, webAppKeyboard('📞 Lidni ochish', lead.id ? `crm?lead=${lead.id}` : 'crm'));
}
