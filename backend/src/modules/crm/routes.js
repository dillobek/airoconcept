// CRM: sotuv voronkasi (lid → 70% avans). Qoidalar: process.js, harakatlar: sales.js
import { Router } from 'express';
import { all, get, run, tx, nowIso } from '../../db/index.js';
import { requireSection } from '../../core/auth.js';
import { emit } from '../../core/events.js';
import { SOURCES, leadView, orderView, monthStats } from '../../rules/domain.js';
import { leadStageConfig, normalizeLeadStageConfig, applyLeadStageConfig, FIXED_LEAD_STAGES, leadStage } from '../../rules/process.js';
import { LEAD_STAGES, PHASES, LOST_REASONS, PLAYBOOK, OUTCOMES, POSTPONE_DAYS, FOLLOWUP_DAYS, POSITIONS, NEED_LABELS, ADVANCE_SHARE } from '../../rules/process.js';
import workspace from './workspace.js';
import { moveLead, recordContact, recordPayment, pickAssignee, logActivity } from './sales.js';
import { hasPerm } from '../../core/auth.js';
import { period, leadCohort, summarize, conversion, stageIndex, dayKey, dayKeys, startOfDay, addDays } from '../../rules/metrics.js';

const r = Router();
r.use(requireSection('crm'));

const TEMPS = ['hot', 'warm', 'cold'];
const READINESS = { ready: 'Xona tayyor', repair: 'Remont ketmoqda', not_ready: 'Remont boshlanmagan' };
const LEAD_SQL = `SELECT l.*, u.name AS manager_name, m.name AS measurer_name, d.name AS designer_name,
    o.id AS order_id, o.number AS order_number, o.total AS order_total, o.paid AS order_paid, o.stage AS order_stage,
    al.name AS ad_link_name, al.code AS ad_link_code, ac.name AS campaign_name
  FROM leads l LEFT JOIN users u ON u.id = l.manager_id LEFT JOIN users m ON m.id = l.measurer_id
  LEFT JOIN users d ON d.id = l.designer_id LEFT JOIN orders o ON o.lead_id = l.id
  LEFT JOIN ad_links al ON al.id = l.ad_link_id LEFT JOIN ad_campaigns ac ON ac.id = l.campaign_id`;

const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Server xatosi' }); if (!e.status) console.error('[crm]', e); }
};

// Voronka: bosqichlar + faol lidlar + KPI + jarayon ma'lumotnomasi
r.get('/board', wrap(async (req, res) => {
  const since30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const leads = (await all(`${LEAD_SQL} WHERE l.stage NOT IN ('lost','won') OR (l.stage = 'won' AND l.won_at >= ?)
    ORDER BY CASE l.temp WHEN 'hot' THEN 0 WHEN 'warm' THEN 1 ELSE 2 END, l.next_action_at NULLS LAST, l.updated_at DESC`, since30)).map(leadView);
  const today = startOfDay();
  const yesterday = addDays(today, -1);
  const [newToday, newYesterday] = await Promise.all([
    get(`SELECT COUNT(*) c FROM leads WHERE created_at >= ?`, today.toISOString()),
    get(`SELECT COUNT(*) c FROM leads WHERE created_at >= ? AND created_at < ?`, yesterday.toISOString(), today.toISOString()),
  ]);
  const conv90 = summarize(await leadCohort(period({ days: 90 }))); // konversiya ta'rifi — rules/metrics.js
  const m = await monthStats();
  const staff = await all(`SELECT id, name, position, role FROM users WHERE active = 1 AND role != 'agent' ORDER BY name`);
  res.json({
    canEditStages: hasPerm(req.user, 'settings'),
    stages: LEAD_STAGES.map((s) => ({ id: s.id, name: s.name, color: s.color || null, custom: !!s.custom, phase: s.phase, steps: s.steps, owners: s.owners.map((p) => POSITIONS[p]), slaText: s.slaText, goal: s.goal, todo: s.todo })),
    phases: PHASES, sources: SOURCES, leads,
    lostReasons: LOST_REASONS, playbook: PLAYBOOK, outcomes: OUTCOMES, postponeDays: POSTPONE_DAYS, followupDays: FOLLOWUP_DAYS,
    readiness: READINESS, needLabels: NEED_LABELS, advanceShare: ADVANCE_SHARE,
    staff: staff.map((u) => ({ ...u, positionName: POSITIONS[u.position] || '' })),
    kpis: {
      newToday: Number(newToday.c), newDiff: Number(newToday.c) - Number(newYesterday.c),
      conversion: conv90.conv,
      monthSales: m.income, monthPlan: m.plan,
      late: leads.filter((l) => l.sla.state === 'late').length,
      noNext: leads.filter((l) => l.sla.text === 'Keyingi harakat belgilanmagan').length,
      waiting: leads.filter((l) => l.sla.state === 'late').length,
    },
  });
}));

// Lid kartasi: tafsilot + tarix + buyurtma + vazifalar
r.get('/leads/:id', wrap(async (req, res) => {
  const l = await get(`${LEAD_SQL} WHERE l.id = ?`, req.params.id);
  if (!l) return res.status(404).json({ error: 'Lid topilmadi' });
  const activities = await all(`SELECT a.*, u.name AS user_name FROM lead_activities a LEFT JOIN users u ON u.id = a.user_id WHERE a.lead_id = ? ORDER BY a.id DESC LIMIT 100`, l.id);
  const tasks = await all(`SELECT t.id, t.title, t.due_at, t.done, u.name AS assignee_name FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id WHERE t.lead_id = ? ORDER BY t.done, t.due_at`, l.id);
  const order = l.order_id ? orderView(await get('SELECT * FROM orders WHERE id = ?', l.order_id)) : null;
  const conv = await get('SELECT id, channel FROM conversations WHERE lead_id = ? ORDER BY last_message_at DESC NULLS LAST LIMIT 1', l.id);
  res.json({ lead: leadView(l), activities, tasks, order, conversation: conv || null });
}));

r.post('/leads', wrap(async (req, res) => {
  const b = req.body || {};
  if (!b.name?.trim() || !b.item?.trim()) return res.status(400).json({ error: 'Ism va buyurtma majburiy' });
  const mgr = req.user.role === 'sales' ? { id: req.user.id } : (b.managerId ? { id: Number(b.managerId) } : await pickAssignee(['sales']));
  const now = nowIso();
  const { id } = await run(
    `INSERT INTO leads (name, phone, item, source, temp, stage, sum, manager_id, region, stage_at, next_action, next_action_at) VALUES (?,?,?,?,?,'new',?,?,?,?,?,?)`,
    b.name.trim(), b.phone?.trim() || null, b.item.trim(), SOURCES.includes(b.source) ? b.source : 'Sayt',
    TEMPS.includes(b.temp) ? b.temp : 'warm', Number(b.sum) || 0, mgr?.id ?? null, b.region?.trim() || null, now,
    'Birinchi qo‘ng‘iroq (10 daqiqa ichida)', new Date(Date.now() + 10 * 60_000).toISOString(),
  );
  await logActivity(id, req.user, 'system', { text: `Lid qo‘shildi (${b.source || 'Sayt'})` });
  emit('lead.created', { actor: req.user, entity: 'lead', entityId: id, details: b.name, scope: 'crm' });
  res.status(201).json(leadView(await get(`${LEAD_SQL} WHERE l.id = ?`, id)));
}));

const EDITABLE = {
  name: 's', phone: 's', item: 's', note: 's', region: 's', next_action: 's', measure_address: 's', measure_files: 's', wanted_by: 'd',
  next_action_at: 'd', measure_at: 'd', sum: 'n', budget: 'n', temp: ['hot', 'warm', 'cold'], readiness: Object.keys(READINESS),
  manager_id: 'u', measurer_id: 'u', designer_id: 'u', measure_confirmed: 'b', source: SOURCES,
};

r.patch('/leads/:id', wrap(async (req, res) => {
  const lead = await get('SELECT * FROM leads WHERE id = ?', req.params.id);
  if (!lead) return res.status(404).json({ error: 'Lid topilmadi' });
  const b = req.body || {};
  const set = {};
  for (const [k, t] of Object.entries(EDITABLE)) {
    if (!(k in b)) continue;
    const v = b[k];
    if (Array.isArray(t)) { if (t.includes(v)) set[k] = v; continue; }
    if (t === 's') set[k] = String(v ?? '').trim().slice(0, 2000) || (k === 'name' || k === 'item' ? lead[k] : null);
    else if (t === 'n') set[k] = Math.max(0, Math.round(Number(v) || 0));
    else if (t === 'b') set[k] = v ? 1 : 0;
    else if (t === 'u') set[k] = v ? Number(v) || null : null;
    else if (t === 'd') {
      if (!v) { set[k] = null; continue; }
      const d = new Date(v);
      if (isNaN(d)) return res.status(400).json({ error: 'Sana noto‘g‘ri' });
      set[k] = d.toISOString();
    }
  }
  if (Object.keys(set).length) {
    set.updated_at = nowIso();
    const cols = Object.keys(set);
    await run(`UPDATE leads SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => set[c]), lead.id);
    if ('measure_at' in set && lead.stage === 'measure') {
      // o'lchov ko'chirildi: qayta tasdiqlash kerak (2-marta tasdiqlash qoidasi)
      await run('UPDATE leads SET measure_confirmed = 0 WHERE id = ?', lead.id);
      await run(`UPDATE tasks SET due_at = ? WHERE lead_id = ? AND done = 0 AND title LIKE 'O‘lchov —%'`, set.measure_at, lead.id);
      await logActivity(lead.id, req.user, 'system', { text: `O‘lchov sanasi o‘zgardi: ${new Date(set.measure_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` });
    }
    if (set.measure_confirmed === 1 && !lead.measure_confirmed) await logActivity(lead.id, req.user, 'system', { text: 'O‘lchov mijoz bilan tasdiqlandi' });
    if (set.sum && lead.stage === 'contract') {
      const o = await get('SELECT id, paid FROM orders WHERE lead_id = ?', lead.id);
      if (o && Number(o.paid) === 0) await run('UPDATE orders SET total = ? WHERE id = ?', set.sum, o.id);
    }
  }
  if (b.stage && b.stage !== lead.stage) {
    await moveLead(lead.id, b.stage, req.user, { force: !!b.force, reason: b.lostReason, note: b.lostNote });
  } else if (Object.keys(set).length) {
    emit('lead.updated', { actor: req.user, entity: 'lead', entityId: lead.id, scope: 'crm', details: Object.keys(set).join(',') });
  }
  res.json(leadView(await get(`${LEAD_SQL} WHERE l.id = ?`, lead.id)));
}));

// ---------------------------------------------------------------- Kanban ustunlari (bosqichlar) sozlamasi
const stagesPayload = async () => {
  const counts = Object.fromEntries((await all(`SELECT stage, COUNT(*) c FROM leads WHERE stage <> 'lost' GROUP BY stage`)).map((x) => [x.stage, Number(x.c)]));
  return { fixed: FIXED_LEAD_STAGES, stages: leadStageConfig().stages.map((s) => ({ ...s, count: counts[s.id] || 0 })) };
};
r.get('/stages', wrap(async (req, res) => res.json(await stagesPayload())));

// body: { stages: [{ id, name, color, hidden }], moveTo: { olibTashlanganUstun: yangiUstun } }
r.put('/stages', wrap(async (req, res) => {
  if (!hasPerm(req.user, 'settings')) return res.status(403).json({ error: 'Ustunlarni o‘zgartirish uchun «Sozlamalar» ruxsati kerak' });
  const n = normalizeLeadStageConfig({ stages: req.body?.stages });
  const visible = n.stages.filter((s) => !s.hidden).map((s) => s.id);
  const nameOf = (id) => n.stages.find((s) => s.id === id)?.name || leadStage(id).name;
  const moveTo = req.body?.moveTo || {};
  const used = await all(`SELECT stage, COUNT(*) c FROM leads WHERE stage <> 'lost' GROUP BY stage`);
  const moves = [];
  for (const u of used) {
    if (visible.includes(u.stage)) continue;
    const to = moveTo[u.stage];
    if (!visible.includes(to) || to === 'won') return res.status(400).json({ error: `«${leadStage(u.stage).name}» ustunida ${u.c} ta lid bor — ularni qaysi ustunga o‘tkazishni tanlang` });
    moves.push([u.stage, to]);
  }
  const now = nowIso();
  await tx(async () => {
    for (const [from, to] of moves) {
      await run(`INSERT INTO lead_activities (lead_id, user_id, kind, text) SELECT id, ?, 'stage', ? FROM leads WHERE stage = ?`,
        req.user.id, `«${leadStage(from).name}» ustuni olib tashlandi → «${nameOf(to)}»`, from);
      await run('UPDATE leads SET stage = ?, stage_at = ?, updated_at = ? WHERE stage = ?', to, now, now, from);
    }
    await run(`INSERT INTO settings (key, value) VALUES ('crm_stages', ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, JSON.stringify(n));
  });
  applyLeadStageConfig(n);
  emit('crm.stages_updated', { actor: req.user, entity: 'settings', entityId: null, scope: 'crm', details: visible.join(',') });
  res.json(await stagesPayload());
}));

// Lidni butunlay o'chirish (xato kiritilgan, dubl). Buyurtmasi bo'lsa — avval buyurtma o'chiriladi (ERP).
r.delete('/leads/:id', wrap(async (req, res) => {
  if (!hasPerm(req.user, 'records.delete')) return res.status(403).json({ error: 'O‘chirish uchun «Yozuvlarni o‘chirish» ruxsati kerak' });
  const lead = await get('SELECT id, name FROM leads WHERE id = ?', req.params.id);
  if (!lead) return res.status(404).json({ error: 'Lid topilmadi' });
  const o = await get('SELECT number FROM orders WHERE lead_id = ?', lead.id);
  if (o) return res.status(400).json({ error: `Lidning ${o.number} buyurtmasi bor. Avval ERP’da buyurtmani o‘chiring yoki lidni «Yo‘qotildi»ga o‘tkazing.` });
  await tx(async () => {
    await run('DELETE FROM lead_activities WHERE lead_id = ?', lead.id);
    await run('DELETE FROM tasks WHERE lead_id = ?', lead.id);
    await run('DELETE FROM offers WHERE lead_id = ?', lead.id);
    await run('UPDATE conversations SET lead_id = NULL WHERE lead_id = ?', lead.id);
    await run('DELETE FROM leads WHERE id = ?', lead.id);
  });
  emit('lead.deleted', { actor: req.user, entity: 'lead', entityId: lead.id, details: lead.name, scope: 'crm' });
  res.json({ ok: true });
}));

// Aloqa natijasini qayd qilish (qo'ng'iroq, xabar, keyinga qoldirish)
r.post('/leads/:id/contact', wrap(async (req, res) => {
  const b = req.body || {};
  await recordContact(Number(req.params.id), req.user, { outcome: b.outcome, text: b.text, nextAction: b.nextAction, nextActionAt: b.nextActionAt, postponeDays: b.postponeDays });
  res.json(leadView(await get(`${LEAD_SQL} WHERE l.id = ?`, req.params.id)));
}));

// 18-qadam: shartnoma bo'yicha avans (sotuv menejeri + moliya). 70% yetsa — sotuv yakunlanadi.
r.post('/leads/:id/payment', wrap(async (req, res) => {
  const o = await get('SELECT id FROM orders WHERE lead_id = ?', req.params.id);
  if (!o) return res.status(400).json({ error: 'Avval lidni «Shartnoma» bosqichiga o‘tkazing — buyurtma ochiladi' });
  await recordPayment(o.id, req.user, { amount: req.body?.amount, method: req.body?.method });
  res.json(leadView(await get(`${LEAD_SQL} WHERE l.id = ?`, req.params.id)));
}));

// Yo'qotilgan lidlar: davr bo'yicha sabablar, summa va ro'yxat (?days=30|90|365|0 — 0 = hammasi)
r.get('/lost', wrap(async (req, res) => {
  const days = [30, 90, 365, 0].includes(Number(req.query.days)) ? Number(req.query.days) : 90;
  const since = days ? new Date(Date.now() - days * 86_400_000).toISOString() : '1970-01-01T00:00:00.000Z';
  const rows = await all(`SELECT lost_reason, COUNT(*) c, COALESCE(SUM(sum), 0) s FROM leads WHERE stage = 'lost' AND updated_at >= ? GROUP BY lost_reason ORDER BY c DESC`, since);
  const leads = await all(`SELECT l.id, l.name, l.phone, l.item, l.sum, l.source, l.region, l.temp, l.lost_reason, l.lost_note, l.updated_at, l.created_at,
      l.manager_id, u.name AS manager_name
    FROM leads l LEFT JOIN users u ON u.id = l.manager_id
    WHERE l.stage = 'lost' AND l.updated_at >= ? ORDER BY l.updated_at DESC LIMIT 300`, since);
  const total = rows.reduce((t, x) => t + Number(x.c), 0);
  res.json({
    days,
    total,
    sum: rows.reduce((t, x) => t + Number(x.s), 0),
    reasons: rows.map((x) => ({ id: x.lost_reason || 'other', name: LOST_REASONS[x.lost_reason] || 'Sabab ko‘rsatilmagan', count: Number(x.c), sum: Number(x.s) })),
    reasonNames: LOST_REASONS,
    leads: leads.map((l) => ({ ...l, sum: Number(l.sum) || 0 })),
  });
}));


// ===================================================================== Sotuv voronkasi (analitika)
r.get('/funnel', wrap(async (req, res) => {
  const p = period({ days: req.query.days, from: req.query.from, to: req.query.to });
  const group = ['source', 'link', 'campaign', 'manager', 'region'].includes(req.query.group) ? req.query.group : 'source';
  // Kogorta: davrda kelgan lidlar; sotuv va bitim summasi — rules/metrics.js ta'rifi bo'yicha
  const leads = await leadCohort(p, `, u.name AS manager_name, a.name AS link_name, a.spend AS link_spend, c.name AS campaign_name, c.spend AS campaign_spend`,
    `LEFT JOIN users u ON u.id = l.manager_id LEFT JOIN ad_links a ON a.id = l.ad_link_id LEFT JOIN ad_campaigns c ON c.id = l.campaign_id`);
  const funnel = LEAD_STAGES.map((st, i) => ({ id: st.id, name: st.name, count: leads.filter((l) => l.reach >= i).length }));
  const lost = leads.filter((l) => l.stage === 'lost');
  const lostBy = Object.entries(lost.reduce((m, l) => { const k = l.lost_reason || 'other'; m[k] = (m[k] || 0) + 1; return m; }, {}))
    .map(([k, n]) => ({ id: k, label: LOST_REASONS[k] || k, count: n })).sort((x, y) => y.count - x.count);
  const lostAt = LEAD_STAGES.filter((st) => st.id !== 'won').map((st) => ({ id: st.id, name: st.name, count: lost.filter((l) => (l.lost_from || 'new') === st.id).length }));

  const keyOf = (l) => group === 'source' ? [l.source || '—', l.source || '—']
    : group === 'link' ? [l.ad_link_id || 0, l.link_name || 'Havolasiz']
      : group === 'campaign' ? [l.campaign_id || 0, l.campaign_name || 'Kampaniyasiz']
        : group === 'manager' ? [l.manager_id || 0, l.manager_name || 'Biriktirilmagan']
          : [l.region || '—', l.region || 'Hudud ko‘rsatilmagan'];
  const groups = new Map();
  for (const l of leads) {
    const [k, label] = keyOf(l);
    if (!groups.has(k)) groups.set(k, { key: k, label, items: [], spend: null });
    const g = groups.get(k);
    g.items.push(l);
    // xarajat faqat havola/kampaniya kesimida (bir marta, jamlanmaydi)
    if (group === 'link' && l.ad_link_id) g.spend = Number(l.link_spend || 0);
    if (group === 'campaign' && l.campaign_id) g.spend = Number(l.campaign_spend || 0);
  }
  const table = [...groups.values()].map((g) => {
    const sm = summarize(g.items);
    return {
      key: g.key, label: g.label, leads: sm.leads, won: sm.won, lost: sm.lost, conv: sm.conv, revenue: sm.revenue, avgDays: sm.avgDays,
      contacted: g.items.filter((l) => l.reach >= stageIndex('contacted')).length,
      measure: g.items.filter((l) => l.reach >= stageIndex('measure')).length,
      contract: g.items.filter((l) => l.reach >= stageIndex('contract')).length,
      spend: g.spend,
      cpl: g.spend && sm.leads ? Math.round(g.spend / sm.leads) : null,
      cpa: g.spend && sm.won ? Math.round(g.spend / sm.won) : null,
    };
  }).sort((x, y) => y.leads - x.leads);

  // kunlik: yangi lidlar (kogorta) va shu kunlari bo'lgan sotuvlar
  const keys = dayKeys(p);
  const sm = Object.fromEntries(keys.map((k) => [k, { date: k, leads: 0, won: 0 }]));
  for (const l of leads) { const x = sm[dayKey(l.created_at)]; if (x) x.leads++; }
  for (const w of await all(`SELECT won_at FROM leads WHERE stage = 'won' AND won_at >= ? AND won_at <= ?`, p.from.toISOString(), p.to.toISOString())) {
    const x = sm[dayKey(w.won_at)]; if (x) x.won++;
  }
  res.json({ from: p.from.toISOString(), to: p.to.toISOString(), group, totals: summarize(leads), funnel, lostBy, lostAt, table, series: keys.map((k) => sm[k]) });
}));

// ===================================================================== Ommaviy amallar va eksport
r.post('/leads/bulk', wrap(async (req, res) => {
  const b = req.body || {};
  const ids = [...new Set((b.ids || []).map(Number).filter(Boolean))].slice(0, 500);
  if (!ids.length) return res.status(400).json({ error: 'Lid tanlanmagan' });
  let n = 0;
  if (b.action === 'assign') {
    const u = await get(`SELECT id, name FROM users WHERE id = ? AND active = 1`, Number(b.managerId));
    if (!u) return res.status(400).json({ error: 'Xodim topilmadi' });
    for (const id of ids) {
      const l = await get('SELECT id, manager_id FROM leads WHERE id = ?', id);
      if (!l || l.manager_id === u.id) continue;
      await run('UPDATE leads SET manager_id = ?, updated_at = ? WHERE id = ?', u.id, nowIso(), id);
      await logActivity(id, req.user, 'system', { text: `Mas’ul o‘zgardi: ${u.name}` });
      n++;
    }
  } else if (b.action === 'temp' && TEMPS.includes(b.temp)) {
    n = ids.length;
    await run(`UPDATE leads SET temp = ?, updated_at = ? WHERE id IN (${ids.map(() => '?').join(',')})`, b.temp, nowIso(), ...ids);
  } else if (b.action === 'lost') {
    if (!LOST_REASONS[b.reason]) return res.status(400).json({ error: 'Sababni tanlang' });
    for (const id of ids) {
      const l = await get('SELECT stage FROM leads WHERE id = ?', id);
      if (!l || ['won', 'lost'].includes(l.stage)) continue;
      await moveLead(id, 'lost', req.user, { reason: b.reason, note: b.note || 'Ommaviy amal' });
      n++;
    }
  } else return res.status(400).json({ error: 'Amal noto‘g‘ri' });
  emit('lead.bulk', { actor: req.user, entity: 'lead', details: `${b.action}: ${n} ta`, scope: 'crm' });
  res.json({ ok: true, changed: n });
}));

r.get('/export.csv', wrap(async (req, res) => {
  const rows = await all(`${LEAD_SQL} ORDER BY l.id DESC LIMIT 5000`);
  const stageName = Object.fromEntries([...LEAD_STAGES.map((s) => [s.id, s.name]), ['lost', 'Yo‘qotilgan']]);
  const head = ['ID', 'Ism', 'Telefon', 'Buyurtma', 'Manba', 'Bosqich', 'Summa', 'Mas’ul', 'Hudud', 'Keyingi harakat', 'Muddat', 'UTM', 'Yaratilgan'];
  const q = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = rows.map((l) => [l.id, l.name, l.phone, l.item, l.source, stageName[l.stage] || l.stage, l.sum || l.order_total || '', l.manager_name, l.region, l.next_action, l.next_action_at, l.utm, l.created_at].map(q).join(';'));
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="lidlar-${new Date().toISOString().slice(0, 10)}.csv"` });
  res.send(`﻿${head.join(';')}\n${lines.join('\n')}`);
}));

// Mijozlar, kalendar, tijoriy takliflar, sotuv rejasi
r.use(workspace);

export default r;
