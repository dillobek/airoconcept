// Hisob-kitoblarning YAGONA manbasi. Dashboard, CRM, voronka, reklama havolalari va AI agent
// bir xil ko'rsatkichni shu yerdagi ta'rif bilan hisoblaydi — raqamlar bir-biriga zid chiqmasin.
//
// Ta'riflar (README / ARCHITECTURE.md'da ham yozilgan):
//  • Kun / oy chegarasi — Toshkent vaqti (Asia/Tashkent, UTC+5). Server qaysi mintaqada bo'lishidan qat'i nazar.
//  • Lid kogortasi — tanlangan davrda YARATILGAN lidlar.
//  • Sotuv — lid «70% avans» (won) bosqichiga yetgan. Shartnoma bosqichi hali sotuv emas.
//  • Konversiya — kogortadagi sotuvlar / kogortadagi barcha lidlar × 100 (bitta kasr).
//  • Bitim summasi — buyurtma summasi (orders.total), buyurtma bo'lmasa lid summasi (leads.sum). Faqat sotuvlar qo'shiladi.
//  • Kassa tushumi — transactions (category = 'sotuv'): pul haqiqatda kelgan sana bo'yicha. Bitim summasi bilan aralashtirilmaydi.
import { all, get } from '../db/index.js';
import { LEAD_STAGES, LEAD_STAGE_IDS } from './process.js';

export const TZ = 'Asia/Tashkent';
const DAY = 86_400_000;
const pad = (n) => String(n).padStart(2, '0');

/** Toshkent vaqti bo'yicha sana kaliti: 'YYYY-MM-DD' (process.env.TZ = Asia/Tashkent — core/config.js) */
export function dayKey(d = new Date()) {
  const x = new Date(d);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}
export function startOfDay(d = new Date()) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
export function endOfDay(d = new Date()) { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; }
export function startOfMonth(d = new Date()) { const x = startOfDay(d); x.setDate(1); return x; }
export function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
/** 'YYYY-MM-DD' → mahalliy (Toshkent) yarim tun */
export function parseDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/**
 * Davr: { days } (bugunni ham qo'shib oxirgi N kun) yoki { from, to } ('YYYY-MM-DD').
 * Qaytaradi: { from: Date (kun boshi), to: Date (kun oxiri), days }
 */
export function period({ days = 30, from = null, to = null } = {}) {
  const f = parseDay(from); const t = parseDay(to);
  if (f && t) {
    const a = f <= t ? f : t; const b = f <= t ? t : f;
    return { from: startOfDay(a), to: endOfDay(b), days: Math.round((startOfDay(b) - startOfDay(a)) / DAY) + 1 };
  }
  const n = Math.min(Math.max(Number(days) || 30, 1), 730);
  const end = endOfDay(new Date());
  return { from: startOfDay(addDays(end, -(n - 1))), to: end, days: n };
}

/** Davrdagi har bir kun kaliti (grafiklar uchun) */
export function dayKeys(p, max = 120) {
  const out = [];
  const start = p.days > max ? startOfDay(addDays(p.to, -(max - 1))) : p.from;
  for (let d = startOfDay(start); d <= p.to; d = addDays(d, 1)) out.push(dayKey(d));
  return out;
}

/** Konversiya (%), bitta kasr bilan */
export const conversion = (won, total) => (total ? Math.round((won / total) * 1000) / 10 : 0);

/** SQL: bitim summasi (o — orders, l — leads) */
export const DEAL_VALUE_SQL = 'COALESCE(NULLIF(o.total, 0), l.sum, 0)';

const STAGE_IDS = LEAD_STAGE_IDS; // jonli: ustun sozlamasi o'zgarsa yangilanadi
/** Lid qaysi bosqichgacha yetgan (yo'qotilgan bo'lsa — qaysi bosqichda yo'qotilgan bo'lsa shu) */
export function reachIndex(lead) {
  const st = lead.stage === 'lost' ? (lead.lost_from || 'new') : lead.stage;
  const i = STAGE_IDS.indexOf(st);
  return i < 0 ? 0 : i;
}
export const stageIndex = (id) => STAGE_IDS.indexOf(id);

/**
 * Kogorta: davrda yaratilgan lidlar, bitim summasi bilan.
 * Har bir lid: { ...l, reach, won, value } — value faqat sotuv (won) bo'lsa.
 */
export async function leadCohort(p, extraSelect = '', extraJoin = '') {
  const rows = await all(`SELECT l.id, l.stage, l.lost_from, l.lost_reason, l.source, l.region, l.created_at, l.won_at, l.manager_id, l.ad_link_id, l.campaign_id, l.is_demo,
      ${DEAL_VALUE_SQL} AS deal_value ${extraSelect}
    FROM leads l LEFT JOIN orders o ON o.lead_id = l.id ${extraJoin}
    WHERE l.created_at >= ? AND l.created_at <= ?`, p.from.toISOString(), p.to.toISOString());
  return rows.map((l) => {
    const won = l.stage === 'won';
    return { ...l, reach: reachIndex(l), won, value: won ? Number(l.deal_value || 0) : 0 };
  });
}

/** Kogorta bo'yicha qisqa natija */
export function summarize(leads) {
  const won = leads.filter((l) => l.won);
  const lost = leads.filter((l) => l.stage === 'lost');
  const cycle = won.filter((l) => l.won_at).map((l) => (new Date(l.won_at) - new Date(l.created_at)) / DAY);
  const revenue = won.reduce((a, l) => a + l.value, 0);
  return {
    leads: leads.length, won: won.length, lost: lost.length, open: leads.length - won.length - lost.length,
    conv: conversion(won.length, leads.length), revenue,
    avgCheck: won.length ? Math.round(revenue / won.length) : 0,
    avgDays: cycle.length ? Math.round((cycle.reduce((a, b) => a + b, 0) / cycle.length) * 10) / 10 : null,
  };
}

/** Kassa: davrdagi tushum va chiqim (pul haqiqatda harakatlangan sana bo'yicha) */
export async function cashFlow(p) {
  const r = await get(`SELECT COALESCE(SUM(amount) FILTER (WHERE amount > 0 AND category = 'sotuv'), 0) AS income,
      COALESCE(-SUM(amount) FILTER (WHERE amount < 0), 0) AS expense
    FROM transactions WHERE date >= ? AND date <= ?`, p.from.toISOString(), p.to.toISOString());
  return { income: Number(r.income), expense: Number(r.expense) };
}

/** Demo yozuvlar bormi (hisobotga aralashmasligi uchun ogohlantirish) */
export async function demoPresence() {
  const r = await get(`SELECT (SELECT COUNT(*) FROM leads WHERE is_demo = 1) AS leads, (SELECT COUNT(*) FROM orders WHERE is_demo = 1) AS orders,
    (SELECT COUNT(*) FROM transactions WHERE is_demo = 1) AS transactions, (SELECT COUNT(*) FROM leads WHERE is_demo = 0) AS real_leads,
    (SELECT COUNT(*) FROM transactions WHERE is_demo = 0) AS real_transactions`);
  const n = (k) => Number(r[k] || 0);
  return { leads: n('leads'), orders: n('orders'), transactions: n('transactions'), realLeads: n('real_leads'), realTransactions: n('real_transactions'),
    any: n('leads') + n('orders') + n('transactions') > 0 };
}

/** Mijozlar qarzi (debitorlik): buyurtma summasi − to'langan (orderView natijalari bo'yicha). ERP va Dashboard bir xil ishlatadi */
export function receivables(orders) {
  const open = orders.filter((o) => o.rest > 0);
  return { total: open.reduce((a, o) => a + o.rest, 0), count: open.length, overdueCount: open.filter((o) => o.overdue).length };
}

/**
 * Reklama natijalari uchun SQL ustunlari (kampaniya yoki havola bo'yicha). fk — leads'dagi bog'lovchi ustun,
 * masalan 'l.campaign_id = a.id'. Natija: leads, contracts (shartnomaga yetgan, sotuvlar bilan), won, revenue (faqat sotuvlar).
 */
export function attributionSql(fk) {
  return `(SELECT COUNT(*) FROM leads l WHERE ${fk}) AS leads,
    (SELECT COUNT(*) FROM leads l WHERE ${fk} AND (l.stage IN ('contract','won') OR l.lost_from = 'contract')) AS contracts,
    (SELECT COUNT(*) FROM leads l WHERE ${fk} AND l.stage = 'won') AS won,
    (SELECT COALESCE(SUM(${DEAL_VALUE_SQL}),0) FROM leads l LEFT JOIN orders o ON o.lead_id = l.id WHERE ${fk} AND l.stage = 'won') AS revenue`;
}
