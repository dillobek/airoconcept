// Biznes qoidalari va hisoblangan qiymatlar (bir joyda, route'lar va agent ishlatadi)
import { all, get, getSetting } from './db/index.js';

export const LEAD_STAGES = [
  { id: 'new', name: 'Yangi' },
  { id: 'contacted', name: 'Aloqa qilindi' },
  { id: 'measure', name: 'O‘lchov' },
  { id: 'offer', name: 'Taklif' },
  { id: 'contract', name: 'Shartnoma' },
];

export const ORDER_STAGES = [
  { id: 'measure', name: 'O‘lchov' },
  { id: 'design', name: 'Loyiha' },
  { id: 'production', name: 'Ishlab chiqarish' },
  { id: 'delivery', name: 'Yetkazish' },
  { id: 'install', name: 'O‘rnatish' },
  { id: 'closed', name: 'Yopildi' },
];
export const orderStageName = (id) => ORDER_STAGES.find((s) => s.id === id)?.name || id;

export const SOURCES = ['Instagram', 'Facebook', 'Telegram', 'Sayt', 'Tavsiya'];
export const ROLE_TITLES = {
  owner: 'Rahbar', sales: 'Sotuv menejeri', accountant: 'Buxgalter', coordinator: 'Koordinator', worker: 'Xodim', agent: 'AI agent',
};

const DAY = 86_400_000;

export function startOfToday() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
export function startOfMonth() { const d = startOfToday(); d.setDate(1); return d; }

/** Lid javob kutayotgan kunlar soni (faqat Yangi / Aloqa bosqichlarida) */
export function waitingDays(lead) {
  if (!['new', 'contacted'].includes(lead.stage)) return 0;
  const ref = new Date(lead.last_contact_at || lead.created_at).getTime();
  const days = Math.floor((Date.now() - ref) / DAY);
  return days >= 1 ? days : 0;
}

export function leadView(l) {
  return { ...l, waitingDays: waitingDays(l) };
}

export function orderView(o) {
  const rest = o.total - o.paid;
  const overdue = rest > 0 && o.due_date && new Date(o.due_date) < startOfToday();
  return { ...o, rest, overdue: !!overdue, stageName: orderStageName(o.stage) };
}

export function taskView(t) {
  const due = new Date(t.due_at);
  const today = startOfToday();
  const tomorrow = new Date(today.getTime() + DAY);
  let status = 'ok';
  let dueText = due.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (!t.done) {
    if (due < new Date() && due < today) {
      const d = Math.max(1, Math.ceil((today - due) / DAY));
      status = 'late'; dueText = `${d} kun kechikdi`;
    } else if (due < new Date()) {
      status = 'late'; dueText = `Bugun ${dueText} (o‘tdi)`;
    } else if (due < tomorrow) {
      status = 'today'; dueText = `Bugun ${dueText}`;
    } else {
      dueText = due.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' }) + ' ' + dueText;
    }
  }
  return { ...t, done: !!t.done, status, dueText };
}

/** Kassa qoldig'i: tranzaksiyalardan hisoblanadi */
export async function cashBalances() {
  const rows = (await all('SELECT method, COALESCE(SUM(amount),0) AS s FROM transactions GROUP BY method'));
  const r = { naqd: 0, karta: 0 };
  rows.forEach((x) => { r[x.method] = Number(x.s); });
  return r;
}

/** Joriy oy: savdo (kirim), xarajat, foyda, xarajat tarkibi */
export async function monthStats() {
  const from = startOfMonth().toISOString();
  const income = Number((await get(`SELECT COALESCE(SUM(amount),0) s FROM transactions WHERE date >= ? AND amount > 0 AND category = 'sotuv'`, from)).s);
  const expense = -Number((await get(`SELECT COALESCE(SUM(amount),0) s FROM transactions WHERE date >= ? AND amount < 0`, from)).s);
  const byCat = (await all(`SELECT category, -SUM(amount) s FROM transactions WHERE date >= ? AND amount < 0 GROUP BY category ORDER BY s DESC`, from));
  const plan = Number((await getSetting('month_plan', '250000000')));
  return { income, expense, profit: income - expense, plan, byCat: byCat.map((c) => ({ ...c, s: Number(c.s) })) };
}

export const CATEGORY_NAMES = {
  sotuv: 'Sotuv', xomashyo: 'Xomashyo', ish_haqi: 'Ish haqi', reklama: 'Reklama', xizmat: 'Xizmatlar', ijara: 'Ijara', boshlangich: 'Boshlang‘ich qoldiq', boshqa: 'Boshqa',
};

export async function nextOrderNumber() {
  const last = (await all('SELECT number FROM orders')).map((o) => Number(String(o.number).replace(/\D/g, '')) || 0);
  return `№${Math.max(0, ...last) + 1}`;
}

export async function agentUser() {
  return (await get(`SELECT id, name FROM users WHERE role = 'agent' LIMIT 1`)) || { id: null, name: 'AI agent' };
}

export function mln(n) {
  const v = Math.round((n / 1_000_000) * 10) / 10;
  return `${String(v).replace('.', ',')} mln`;
}
