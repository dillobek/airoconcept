// Dashboard: umumiy statistika (rahbar uchun)
import { Router } from 'express';
import { all, get } from '../../db/index.js';
import { requirePerm } from '../../core/auth.js';
import { cashBalances, monthStats, orderView, taskView, LEAD_STAGES, ORDER_STAGES, startOfToday } from '../../rules/domain.js';
import { LOST_REASONS } from '../../rules/process.js';
import { monthlySeries } from '../ai/ai.js';
import { period, leadCohort, summarize, conversion, stageIndex, DEAL_VALUE_SQL, receivables } from '../../rules/metrics.js';

const r = Router();
r.use(requirePerm('dashboard'));

const DAY = 86_400_000;

r.get('/', async (req, res) => {
  const now = Date.now();
  const d30 = new Date(now - 30 * DAY).toISOString();
  const d60 = new Date(now - 60 * DAY).toISOString();
  const d90 = new Date(now - 90 * DAY).toISOString();

  const m = await monthStats();
  const monthly = await monthlySeries(6);
  const prev = monthly[monthly.length - 2] || { income: 0 };
  const cash = await cashBalances();
  const orders = (await all('SELECT * FROM orders')).map(orderView);
  const debt = receivables(orders);

  const leadsNow = Number((await get('SELECT COUNT(*) c FROM leads WHERE created_at >= ?', d30)).c);
  const leadsPrev = Number((await get('SELECT COUNT(*) c FROM leads WHERE created_at >= ? AND created_at < ?', d60, d30)).c);
  // 90 kunlik kogorta — CRM va voronka bilan bir xil ta'rif (rules/metrics.js)
  const leads90 = await leadCohort(period({ days: 90 }));
  const sum90 = summarize(leads90);

  const bySourceMap = {};
  for (const l of leads90) {
    const s = (bySourceMap[l.source] ||= { source: l.source, count: 0, won: 0 });
    s.count++; if (l.won) s.won++;
  }

  const FUNNEL = [['new', 'Kelgan lidlar'], ['contacted', 'Aloqa va kvalifikatsiya'], ['measure', 'O‘lchovga yozildi'], ['design', 'Dizayn va hisob'], ['offer', 'Taklif berildi'], ['contract', 'Shartnoma'], ['won', '70% avans — sotuv']];
  const funnel = FUNNEL.map(([id, name]) => ({ id, name, count: leads90.filter((l) => l.reach >= stageIndex(id)).length }));
  const lostMap = {};
  for (const l of leads90.filter((x) => x.stage === 'lost')) lostMap[l.lost_reason || 'other'] = (lostMap[l.lost_reason || 'other'] || 0) + 1;
  const lostReasons = Object.entries(lostMap).map(([id, count]) => ({ id, name: LOST_REASONS[id] || 'Boshqa sabab', count })).sort((a, b) => b.count - a.count);
  const ordersByStage = ORDER_STAGES.filter((s) => s.id !== 'closed').map((s) => ({ id: s.id, name: `${s.n}. ${s.name}`, count: orders.filter((o) => o.stage === s.id && o.advanceOk).length, late: orders.filter((o) => o.stage === s.id && o.advanceOk && o.stageLate).length }));

  const managers = (await all(`SELECT u.id, u.name,
      COUNT(l.id) FILTER (WHERE l.created_at >= ?) AS leads,
      COUNT(l.id) FILTER (WHERE l.stage = 'won' AND l.won_at >= ?) AS won,
      COALESCE(SUM(${DEAL_VALUE_SQL}) FILTER (WHERE l.stage = 'won' AND l.won_at >= ?), 0) AS won_sum
    FROM users u LEFT JOIN leads l ON l.manager_id = u.id LEFT JOIN orders o ON o.lead_id = l.id
    WHERE u.role = 'sales' AND u.active = 1 GROUP BY u.id ORDER BY won_sum DESC`, d90, d90, d90))
    .map((x) => ({ name: x.name, leads: Number(x.leads), won: Number(x.won), wonSum: Number(x.won_sum) }));

  const tasks = (await all('SELECT * FROM tasks WHERE done = 0')).map(taskView);
  const today = startOfToday().toISOString();
  const doneToday = Number((await get('SELECT COUNT(*) c FROM tasks WHERE done = 1 AND done_at >= ?', today)).c);

  const agent = {
    pending: Number((await get(`SELECT COUNT(*) c FROM suggestions WHERE status = 'pending'`)).c),
    done7: Number((await get(`SELECT COUNT(*) c FROM suggestions WHERE status = 'done' AND resolved_at >= ?`, new Date(now - 7 * DAY).toISOString())).c),
    auto7: Number((await get(`SELECT COUNT(*) c FROM audit_log WHERE action = 'agent.auto' AND created_at >= ?`, new Date(now - 7 * DAY).toISOString())).c),
  };

  const activity = await all(`SELECT actor_name, action, entity, details, created_at FROM audit_log
    WHERE action NOT IN ('auth.login', 'seed') ORDER BY id DESC LIMIT 12`);

  // ---- «Hammasi bir qarashda»: bugungi kun, xavflar, kanallar
  const nowIsoStr = new Date(now).toISOString();
  const tomorrow = new Date(startOfToday().getTime() + DAY).toISOString();
  const week = new Date(startOfToday().getTime() + 7 * DAY).toISOString();
  const d30day = new Date(startOfToday().getTime() - 29 * DAY).toISOString();
  const dailyRows = await all(`SELECT substr(date, 1, 10) AS d, COALESCE(SUM(amount) FILTER (WHERE amount > 0), 0) AS inc, COALESCE(-SUM(amount) FILTER (WHERE amount < 0), 0) AS exp
    FROM transactions WHERE date >= ? GROUP BY 1`, d30day.slice(0, 10));
  const dmap = Object.fromEntries(dailyRows.map((x) => [x.d, x]));
  const daily = [];
  for (let i = 29; i >= 0; i--) {
    const dd = new Date(startOfToday().getTime() - i * DAY);
    const k = `${dd.getFullYear()}-${String(dd.getMonth() + 1).padStart(2, '0')}-${String(dd.getDate()).padStart(2, '0')}`;
    daily.push({ date: k, income: Number(dmap[k]?.inc || 0), expense: Number(dmap[k]?.exp || 0) });
  }
  const measuresToday = await all(`SELECT l.id, l.name, l.measure_at AS at, l.measure_address AS sub, l.measure_confirmed AS ok, u.name AS who
    FROM leads l LEFT JOIN users u ON u.id = l.measurer_id WHERE l.stage = 'measure' AND l.measure_at >= ? AND l.measure_at < ? ORDER BY l.measure_at`, today, tomorrow);
  const actionsToday = await all(`SELECT l.id, l.name, l.next_action AS sub, l.next_action_at AS at, u.name AS who FROM leads l LEFT JOIN users u ON u.id = l.manager_id
    WHERE l.stage NOT IN ('won','lost') AND l.next_action_at >= ? AND l.next_action_at < ? ORDER BY l.next_action_at LIMIT 8`, today, tomorrow);
  const shipToday = orders.filter((o) => ['delivery', 'install'].includes(o.stage) && o.stage_due_at && o.stage_due_at >= today && o.stage_due_at < tomorrow)
    .map((o) => ({ id: o.id, number: o.number, name: o.client_name, at: o.stage_due_at, kind: o.stage }));
  const dueWeek = orders.filter((o) => o.stage !== 'closed' && o.due_date && o.due_date < week)
    .sort((a, b) => (a.due_date < b.due_date ? -1 : 1)).slice(0, 6)
    .map((o) => ({ id: o.id, number: o.number, name: o.client_name, item: o.item, due: o.due_date, stageName: o.stageName, late: o.due_date < today, rest: o.rest }));
  const riskOrders = orders.filter((o) => o.stageLate || o.overdue).slice(0, 6)
    .map((o) => ({ id: o.id, number: o.number, name: o.client_name, stageName: o.stageName, stageLate: o.stageLate, overdue: o.overdue, rest: o.rest }));
  const crm = {
    newToday: Number((await get('SELECT COUNT(*) c FROM leads WHERE created_at >= ?', today)).c),
    active: Number((await get(`SELECT COUNT(*) c FROM leads WHERE stage NOT IN ('won','lost')`)).c),
    hot: Number((await get(`SELECT COUNT(*) c FROM leads WHERE stage NOT IN ('won','lost') AND temp = 'hot'`)).c),
    late: Number((await get(`SELECT COUNT(*) c FROM leads WHERE stage NOT IN ('won','lost') AND next_action_at < ?`, nowIsoStr)).c),
    pipeline: Number((await get(`SELECT COALESCE(SUM(sum), 0) s FROM leads WHERE stage NOT IN ('won','lost')`)).s),
  };
  const inboxRow = await get(`SELECT COALESCE(SUM(unread), 0) u, COUNT(*) FILTER (WHERE status = 'open') o, COUNT(*) FILTER (WHERE created_at >= ?) n FROM conversations`, today);
  const purchRow = await get(`SELECT COUNT(*) c, COALESCE(SUM(sum), 0) s FROM purchase_requests WHERE status = 'pending'`);
  const lowStock = await all('SELECT name, qty, min_qty, unit FROM stock_items WHERE qty <= min_qty ORDER BY qty - min_qty LIMIT 5');
  const extra = {
    daily,
    cashSplit: cash,
    today: { measures: measuresToday.map((x) => ({ ...x, ok: !!x.ok })), actions: actionsToday, ship: shipToday, tasksDue: tasks.filter((t) => t.status === 'today').length },
    dueWeek, riskOrders, crm,
    inbox: { unread: Number(inboxRow.u), open: Number(inboxRow.o), newToday: Number(inboxRow.n) },
    purchases: { count: Number(purchRow.c), sum: Number(purchRow.s) },
    lowStock: lowStock.map((x) => ({ ...x, qty: Number(x.qty), min_qty: Number(x.min_qty) })),
    lostReasonsTop: lostReasons.slice(0, 3),
  };

  res.json({
    kpis: {
      monthIncome: m.income, prevMonthIncome: prev.income, monthExpense: m.expense, monthProfit: m.profit, plan: m.plan,
      cash: cash.naqd + cash.karta, debt: debt.total, overdue: debt.overdueCount,
      leads30: leadsNow, leadsPrev30: leadsPrev,
      conversion: sum90.conv,
      activeOrders: orders.filter((o) => o.stage !== 'closed').length,
      avgCheck: sum90.avgCheck,
      lateTasks: tasks.filter((t) => t.status === 'late').length, openTasks: tasks.length, doneToday,
    },
    monthly,
    sources: Object.values(bySourceMap).sort((a, b) => b.count - a.count),
    funnel, lostReasons,
    lost: leads90.filter((l) => l.stage === 'lost').length,
    ordersByStage,
    expenseByCat: m.byCat,
    managers,
    agent,
    activity,
    ...extra,
  });
});

export default r;
