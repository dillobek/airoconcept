// Dashboard: umumiy statistika (rahbar uchun)
import { Router } from 'express';
import { all, get } from '../db/index.js';
import { requirePerm } from '../auth.js';
import { cashBalances, monthStats, orderView, taskView, LEAD_STAGES, ORDER_STAGES, startOfToday } from '../domain.js';
import { monthlySeries } from '../agent/ai.js';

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
  const open = orders.filter((o) => o.rest > 0);
  const recentOrders = orders.filter((o) => o.created_at >= d90);

  const leadsNow = Number((await get('SELECT COUNT(*) c FROM leads WHERE created_at >= ?', d30)).c);
  const leadsPrev = Number((await get('SELECT COUNT(*) c FROM leads WHERE created_at >= ? AND created_at < ?', d60, d30)).c);
  const leads90 = await all('SELECT source, stage FROM leads WHERE created_at >= ?', d90);
  const won90 = leads90.filter((l) => l.stage === 'contract').length;
  const closed90 = leads90.filter((l) => ['contract', 'lost'].includes(l.stage)).length;

  const bySourceMap = {};
  for (const l of leads90) {
    const s = (bySourceMap[l.source] ||= { source: l.source, count: 0, won: 0 });
    s.count++; if (l.stage === 'contract') s.won++;
  }

  // voronka: oxirgi 90 kunda kelgan lidlar qaysi bosqichgacha yetgan
  const pipeline = Object.fromEntries((await all(`SELECT stage, COUNT(*) c, COALESCE(SUM(sum),0) s FROM leads WHERE created_at >= ? GROUP BY stage`, d90)).map((x) => [x.stage, { count: Number(x.c), sum: Number(x.s) }]));
  const ordersByStage = ORDER_STAGES.filter((s) => s.id !== 'closed').map((s) => ({ ...s, count: orders.filter((o) => o.stage === s.id).length }));

  const managers = (await all(`SELECT u.id, u.name,
      COUNT(l.id) FILTER (WHERE l.created_at >= ?) AS leads,
      COUNT(l.id) FILTER (WHERE l.stage = 'contract' AND l.updated_at >= ?) AS won,
      COALESCE(SUM(l.sum) FILTER (WHERE l.stage = 'contract' AND l.updated_at >= ?), 0) AS won_sum
    FROM users u LEFT JOIN leads l ON l.manager_id = u.id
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

  res.json({
    kpis: {
      monthIncome: m.income, prevMonthIncome: prev.income, monthExpense: m.expense, monthProfit: m.profit, plan: m.plan,
      cash: cash.naqd + cash.karta, debt: open.reduce((a, o) => a + o.rest, 0), overdue: open.filter((o) => o.overdue).length,
      leads30: leadsNow, leadsPrev30: leadsPrev,
      conversion: closed90 ? Math.round((won90 / closed90) * 1000) / 10 : 0,
      activeOrders: orders.filter((o) => o.stage !== 'closed').length,
      avgCheck: recentOrders.length ? Math.round(recentOrders.reduce((a, o) => a + o.total, 0) / recentOrders.length) : 0,
      lateTasks: tasks.filter((t) => t.status === 'late').length, openTasks: tasks.length, doneToday,
    },
    monthly,
    sources: Object.values(bySourceMap).sort((a, b) => b.count - a.count),
    funnel: LEAD_STAGES.map((s) => ({ ...s, count: pipeline[s.id]?.count || 0, sum: pipeline[s.id]?.sum || 0 })),
    lost: pipeline.lost?.count || 0,
    ordersByStage,
    expenseByCat: m.byCat,
    managers,
    agent,
    activity,
  });
});

export default r;
