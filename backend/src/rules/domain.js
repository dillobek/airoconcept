// Biznes qoidalari va hisoblangan qiymatlar (bir joyda, route'lar va agent ishlatadi)
import { all, get, getSetting } from '../db/index.js';
import { startOfDay, startOfMonth as monthStart } from './metrics.js';

import { LEAD_STAGES, ORDER_STAGES, orderStage, leadStage, ACTIVE_LEAD_STAGES, ADVANCE_SHARE, clientStepIndex, CLIENT_STEPS, POSITIONS } from './process.js';

export { LEAD_STAGES, ORDER_STAGES, POSITIONS };
export const orderStageName = (id) => orderStage(id).name;

export const SOURCES = ['Instagram', 'Facebook', 'Telegram', 'Sayt', 'Tavsiya', 'Google', 'YouTube', 'TikTok'];
export const ROLE_TITLES = {
  owner: 'Rahbar', sales: 'Sotuv menejeri', accountant: 'Buxgalter', coordinator: 'Koordinator', worker: 'Xodim', agent: 'AI agent',
};

const DAY = 86_400_000;

// Kun/oy chegaralari — rules/metrics.js (Toshkent vaqti)
export const startOfToday = () => startOfDay();
export const startOfMonth = () => monthStart();

/** Keyingi harakat muddatidan necha kun o'tgan (eski "javob kutmoqda" ko'rsatkichi bilan moslik) */
export function waitingDays(lead) {
  if (!ACTIVE_LEAD_STAGES.includes(lead.stage)) return 0;
  const ref = lead.next_action_at || (lead.stage === 'new' && !lead.last_contact_at ? lead.created_at : null);
  if (!ref) return 0;
  const days = Math.floor((Date.now() - new Date(ref).getTime()) / DAY);
  return days >= 1 ? days : 0;
}

const MIN = 60_000;
function ago(ms) {
  if (ms < 60 * MIN) return `${Math.max(1, Math.round(ms / MIN))} daqiqa`;
  if (ms < DAY) return `${Math.round(ms / (60 * MIN))} soat`;
  return `${Math.floor(ms / DAY)} kun`;
}

/**
 * Lid holati (SLA): ok | warn | late
 *  - yangi lidga 10 daqiqada aloqa
 *  - har bir faol lidda keyingi harakat va muddat bo'lishi shart (Trello qoidasi)
 *  - bosqichda belgilangan vaqtdan ortiq turib qolmaslik
 */
export function leadSla(l, now = Date.now()) {
  if (!ACTIVE_LEAD_STAGES.includes(l.stage)) return { state: 'ok', text: '' };
  const st = leadStage(l.stage);
  if (l.stage === 'new' && !l.last_contact_at) {
    const waited = now - new Date(l.created_at).getTime();
    if (waited > st.sla) return { state: 'late', text: `Aloqa yo‘q: ${ago(waited)}` };
    return { state: 'warn', text: `10 daqiqada qo‘ng‘iroq qiling` };
  }
  if (l.next_action_at) {
    const due = new Date(l.next_action_at).getTime();
    if (due < now) return { state: 'late', text: `Muddat o‘tdi: ${ago(now - due)}` };
    if (due - now < 3 * 3_600_000) return { state: 'warn', text: `Bugun: ${new Date(due).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` };
  } else if (l.stage !== 'new') {
    return { state: 'warn', text: 'Keyingi harakat belgilanmagan' };
  }
  if (st.sla && l.stage_at && !['measure', 'negotiation'].includes(l.stage)) {
    const inStage = now - new Date(l.stage_at).getTime();
    if (inStage > st.sla) return { state: 'warn', text: `Bosqichda ${ago(inStage)} (me’yor ${st.slaText})` };
  }
  return { state: 'ok', text: '' };
}

export function leadView(l) {
  return { ...l, sum: Number(l.sum || 0), waitingDays: waitingDays(l), sla: leadSla(l), stageName: leadStage(l.stage).name };
}

export function orderView(o) {
  const total = Number(o.total); const paid = Number(o.paid);
  const rest = total - paid;
  const overdue = rest > 0 && o.due_date && new Date(o.due_date) < startOfToday() && ['install', 'handover', 'closed'].includes(o.stage);
  const st = orderStage(o.stage);
  const stageLate = o.stage !== 'closed' && o.stage_due_at && new Date(o.stage_due_at) < new Date();
  return {
    ...o, total, paid, rest, overdue: !!overdue, stageName: st.name, stageN: st.n, stageTodo: st.todo,
    advanceOk: paid >= Math.round(total * ADVANCE_SHARE), advanceNeed: Math.max(0, Math.round(total * ADVANCE_SHARE) - paid),
    stageLate: !!stageLate, clientStep: clientStepIndex(o.stage), clientStepName: CLIENT_STEPS[clientStepIndex(o.stage)].name,
  };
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
  const r = await get(`SELECT COALESCE(MAX(NULLIF(regexp_replace(number, '\\D', '', 'g'), '')::bigint), 0) + 1 AS n FROM orders`);
  return `№${r.n}`;
}

export async function agentUser() {
  return (await get(`SELECT id, name FROM users WHERE role = 'agent' LIMIT 1`)) || { id: null, name: 'AI agent' };
}

export function mln(n) {
  const v = Math.round((n / 1_000_000) * 10) / 10;
  return `${String(v).replace('.', ',')} mln`;
}
