// CRM: sotuv voronkasi (lid → 70% avans). Qoidalar: process.js, harakatlar: sales.js
import { Router } from 'express';
import { all, get, run, nowIso } from '../db/index.js';
import { requireSection } from '../auth.js';
import { emit } from '../events.js';
import { SOURCES, leadView, orderView, monthStats } from '../domain.js';
import { LEAD_STAGES, PHASES, LOST_REASONS, PLAYBOOK, OUTCOMES, POSTPONE_DAYS, FOLLOWUP_DAYS, POSITIONS, NEED_LABELS, ADVANCE_SHARE } from '../process.js';
import { moveLead, recordContact, recordPayment, pickAssignee, logActivity } from '../sales.js';
import { hasPerm } from '../auth.js';
import { CHANNELS, newCode, normalizeTarget, isTelegramTarget, shortBase, linkStatsSql, linkView, clicksDaily, reachIndex } from '../links.js';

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
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today.getTime() - 86_400_000);
  const d90 = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const [newToday, newYesterday, total90, won90] = await Promise.all([
    get(`SELECT COUNT(*) c FROM leads WHERE created_at >= ?`, today.toISOString()),
    get(`SELECT COUNT(*) c FROM leads WHERE created_at >= ? AND created_at < ?`, yesterday.toISOString(), today.toISOString()),
    get(`SELECT COUNT(*) c FROM leads WHERE created_at >= ?`, d90),
    get(`SELECT COUNT(*) c FROM leads WHERE created_at >= ? AND stage = 'won'`, d90),
  ]);
  const m = await monthStats();
  const staff = await all(`SELECT id, name, position, role FROM users WHERE active = 1 AND role != 'agent' ORDER BY name`);
  res.json({
    stages: LEAD_STAGES.map((s) => ({ id: s.id, name: s.name, phase: s.phase, steps: s.steps, owners: s.owners.map((p) => POSITIONS[p]), slaText: s.slaText, goal: s.goal, todo: s.todo })),
    phases: PHASES, sources: SOURCES, leads,
    lostReasons: LOST_REASONS, playbook: PLAYBOOK, outcomes: OUTCOMES, postponeDays: POSTPONE_DAYS, followupDays: FOLLOWUP_DAYS,
    readiness: READINESS, needLabels: NEED_LABELS, advanceShare: ADVANCE_SHARE,
    staff: staff.map((u) => ({ ...u, positionName: POSITIONS[u.position] || '' })),
    kpis: {
      newToday: Number(newToday.c), newDiff: Number(newToday.c) - Number(newYesterday.c),
      conversion: Number(total90.c) ? Math.round((Number(won90.c) / Number(total90.c)) * 1000) / 10 : 0,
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

// Yo'qotilgan lidlar: sabablar bo'yicha
r.get('/lost', wrap(async (req, res) => {
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const rows = await all(`SELECT lost_reason, COUNT(*) c FROM leads WHERE stage = 'lost' AND updated_at >= ? GROUP BY lost_reason ORDER BY c DESC`, since);
  const leads = await all(`SELECT id, name, item, lost_reason, lost_note, updated_at FROM leads WHERE stage = 'lost' ORDER BY updated_at DESC LIMIT 50`);
  res.json({ reasons: rows.map((x) => ({ id: x.lost_reason || 'other', name: LOST_REASONS[x.lost_reason] || 'Sabab ko‘rsatilmagan', count: Number(x.c) })), leads });
}));


// ===================================================================== Reklama havolalari (UTM + qisqa redirect)
const slug = (v, n = 80) => String(v || '').trim().toLowerCase().replace(/['‘’`ʻʼ]/g, '').replace(/[^a-z0-9а-яё]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, n) || null;

r.get('/links', wrap(async (req, res) => {
  const base = await shortBase(req);
  const rows = await all(`${linkStatsSql} ORDER BY a.active DESC, a.id DESC`);
  const links = rows.map((l) => linkView(l, base));
  const sum = (k) => links.reduce((a, l) => a + (l[k] || 0), 0);
  const domains = [...new Set(rows.map((l) => l.target_url).filter((u) => !isTelegramTarget(u)).map((u) => { try { const x = new URL(u); return x.hostname + (x.pathname === '/' ? '' : x.pathname); } catch { return null; } }).filter(Boolean))].slice(0, 8);
  const tg = (await get(`SELECT value FROM settings WHERE key = 'telegram_bot_username'`))?.value || null;
  res.json({
    links, shortBase: base, tracker: `${base}/t.js`, botUsername: tg, domains,
    channels: Object.fromEntries(Object.entries(CHANNELS).map(([k, v]) => [k, { label: v.label, utm_source: v.utm_source, utm_medium: v.utm_medium }])),
    campaigns: await all(`SELECT id, name, platform FROM ad_campaigns ORDER BY status = 'ACTIVE' DESC, id DESC LIMIT 100`),
    totals: { clicks: sum('clicks'), unique: sum('uniqueClicks'), leads: sum('leads'), won: sum('won'), revenue: sum('revenue'), spend: sum('spend') },
    canSettings: hasPerm(req.user, 'settings'),
  });
}));

r.get('/links/:id', wrap(async (req, res) => {
  const l = await get(`${linkStatsSql} WHERE a.id = ?`, req.params.id);
  if (!l) return res.status(404).json({ error: 'Havola topilmadi' });
  const leads = (await all(`${LEAD_SQL} WHERE l.ad_link_id = ? ORDER BY l.id DESC LIMIT 50`, l.id)).map(leadView);
  res.json({ link: linkView(l, await shortBase(req)), daily: await clicksDaily(l.id, Number(req.query.days) || 30), leads });
}));

function linkFields(b, cur = {}) {
  const ch = CHANNELS[b.channel] ? b.channel : (cur.channel || 'other');
  const out = { channel: ch };
  if (b.url !== undefined) Object.assign(out, (({ url, domain }) => ({ target_url: url, domain }))(normalizeTarget(b.url)));
  const def = CHANNELS[ch];
  out.utm_source = slug(b.utmSource ?? cur.utm_source ?? def.utm_source, 60) || def.utm_source;
  out.utm_medium = slug(b.utmMedium ?? cur.utm_medium ?? def.utm_medium, 60) || def.utm_medium;
  out.utm_campaign = b.campaign !== undefined ? slug(b.campaign) : cur.utm_campaign ?? null;
  out.utm_content = b.content !== undefined ? slug(b.content) : cur.utm_content ?? null;
  out.utm_term = b.term !== undefined ? slug(b.term) : cur.utm_term ?? null;
  if (b.campaignId !== undefined) out.campaign_id = Number(b.campaignId) || null;
  if (b.spend !== undefined) out.spend = Math.max(0, Math.round(Number(String(b.spend).replace(/\s/g, '')) || 0));
  if (b.name !== undefined) out.name = String(b.name || '').trim().slice(0, 120) || null;
  if (b.active !== undefined) out.active = b.active ? 1 : 0;
  return out;
}

r.post('/links', wrap(async (req, res) => {
  const b = req.body || {};
  const f = linkFields({ ...b, url: b.url ?? '' });
  if (f.campaign_id && !(await get('SELECT 1 FROM ad_campaigns WHERE id = ?', f.campaign_id))) f.campaign_id = null;
  const name = f.name || [CHANNELS[f.channel].label, b.campaign || b.content || f.domain].filter(Boolean).join(' · ');
  const code = await newCode();
  const { id } = await run(`INSERT INTO ad_links (code, name, target_url, domain, channel, utm_source, utm_medium, utm_campaign, utm_content, utm_term, campaign_id, spend, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, code, name.slice(0, 120), f.target_url, f.domain, f.channel, f.utm_source, f.utm_medium, f.utm_campaign, f.utm_content, f.utm_term, f.campaign_id ?? null, f.spend ?? 0, req.user.id);
  emit('ads.link', { actor: req.user, entity: 'ad_link', entityId: id, details: `${name} → ${f.domain}`, scope: 'crm' });
  res.status(201).json(linkView(await get(`${linkStatsSql} WHERE a.id = ?`, id), await shortBase(req)));
}));

r.patch('/links/:id', wrap(async (req, res) => {
  const cur = await get('SELECT * FROM ad_links WHERE id = ?', req.params.id);
  if (!cur) return res.status(404).json({ error: 'Havola topilmadi' });
  const f = linkFields(req.body || {}, cur);
  if (f.name === null) delete f.name;
  const cols = Object.keys(f);
  await run(`UPDATE ad_links SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => f[c]), cur.id);
  emit('ads.link', { actor: req.user, entity: 'ad_link', entityId: cur.id, details: `tahrir: ${cols.join(',')}`, scope: 'crm' });
  res.json(linkView(await get(`${linkStatsSql} WHERE a.id = ?`, cur.id), await shortBase(req)));
}));

r.delete('/links/:id', wrap(async (req, res) => {
  const cur = await get('SELECT * FROM ad_links WHERE id = ?', req.params.id);
  if (!cur) return res.status(404).json({ error: 'Havola topilmadi' });
  const used = Number((await get('SELECT COUNT(*) c FROM leads WHERE ad_link_id = ?', cur.id)).c);
  if (used) {
    await run('UPDATE ad_links SET active = 0 WHERE id = ?', cur.id); // lidlar statistikasi saqlanib qoladi
    return res.json({ ok: true, archived: true });
  }
  await run('DELETE FROM ad_links WHERE id = ?', cur.id);
  emit('ads.link', { actor: req.user, entity: 'ad_link', entityId: cur.id, details: `o‘chirildi: ${cur.name}`, scope: 'crm' });
  res.json({ ok: true });
}));

r.put('/links-settings', wrap(async (req, res) => {
  if (!hasPerm(req.user, 'settings')) return res.status(403).json({ error: 'Ruxsat yo‘q' });
  const v = String(req.body?.shortBase || '').trim().replace(/\/$/, '');
  if (v && !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(v)) return res.status(400).json({ error: 'Faqat https://domen ko‘rinishida (yo‘lsiz), masalan https://go.airoconcept.uz' });
  if (v) await run(`INSERT INTO settings (key, value) VALUES ('ad_short_base', ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, v);
  else await run(`DELETE FROM settings WHERE key = 'ad_short_base'`);
  res.json({ shortBase: await shortBase(req) });
}));

// ===================================================================== Sotuv voronkasi (analitika)
r.get('/funnel', wrap(async (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 730);
  const to = req.query.to ? new Date(`${req.query.to}T23:59:59+05:00`) : new Date();
  const from = req.query.from ? new Date(`${req.query.from}T00:00:00+05:00`) : new Date(to.getTime() - days * 86_400_000);
  if (isNaN(from) || isNaN(to)) return res.status(400).json({ error: 'Sana noto‘g‘ri' });
  const group = ['source', 'link', 'campaign', 'manager', 'region'].includes(req.query.group) ? req.query.group : 'source';
  const ids = LEAD_STAGES.map((s) => s.id);
  const leads = await all(`SELECT l.id, l.stage, l.lost_from, l.lost_reason, l.source, l.region, l.created_at, l.won_at, l.manager_id, l.ad_link_id, l.campaign_id,
      u.name AS manager_name, a.name AS link_name, a.spend AS link_spend, c.name AS campaign_name, c.spend AS campaign_spend,
      (SELECT COALESCE(SUM(o.total),0) FROM orders o WHERE o.lead_id = l.id) AS revenue
    FROM leads l LEFT JOIN users u ON u.id = l.manager_id LEFT JOIN ad_links a ON a.id = l.ad_link_id LEFT JOIN ad_campaigns c ON c.id = l.campaign_id
    WHERE l.created_at >= ? AND l.created_at <= ?`, from.toISOString(), to.toISOString());
  const reach = leads.map((l) => reachIndex(l, ids));
  const funnel = LEAD_STAGES.map((s, i) => ({ id: s.id, name: s.name, count: reach.filter((x) => x >= i).length }));
  const lost = leads.filter((l) => l.stage === 'lost');
  const lostBy = Object.entries(lost.reduce((m, l) => { const k = l.lost_reason || 'other'; m[k] = (m[k] || 0) + 1; return m; }, {}))
    .map(([k, n]) => ({ id: k, label: LOST_REASONS[k] || k, count: n })).sort((a, b) => b.count - a.count);
  const lostAt = LEAD_STAGES.filter((s) => s.id !== 'won').map((s) => ({ id: s.id, name: s.name, count: lost.filter((l) => (l.lost_from || 'new') === s.id).length }));

  const idx = (id) => ids.indexOf(id);
  const keyOf = (l) => group === 'source' ? [l.source || '—', l.source || '—']
    : group === 'link' ? [l.ad_link_id || 0, l.link_name || 'Havolasiz']
      : group === 'campaign' ? [l.campaign_id || 0, l.campaign_name || 'Kampaniyasiz']
        : group === 'manager' ? [l.manager_id || 0, l.manager_name || 'Biriktirilmagan']
          : [l.region || '—', l.region || 'Hudud ko‘rsatilmagan'];
  const rows = new Map();
  leads.forEach((l, i) => {
    const [k, label] = keyOf(l);
    if (!rows.has(k)) rows.set(k, { key: k, label, leads: 0, contacted: 0, measure: 0, contract: 0, won: 0, lost: 0, revenue: 0, spend: null, days: [] });
    const row = rows.get(k);
    row.leads++;
    if (reach[i] >= idx('contacted')) row.contacted++;
    if (reach[i] >= idx('measure')) row.measure++;
    if (reach[i] >= idx('contract')) row.contract++;
    if (l.stage === 'won') { row.won++; if (l.won_at) row.days.push((new Date(l.won_at) - new Date(l.created_at)) / 86_400_000); }
    if (l.stage === 'lost') row.lost++;
    row.revenue += Number(l.revenue || 0);
    if (group === 'link' && l.ad_link_id) row.spend = Number(l.link_spend || 0);
    if (group === 'campaign' && l.campaign_id) row.spend = Number(l.campaign_spend || 0);
  });
  const table = [...rows.values()].map((r0) => ({
    ...r0, days: undefined,
    conv: r0.leads ? Math.round((r0.won / r0.leads) * 1000) / 10 : 0,
    avgDays: r0.days.length ? Math.round((r0.days.reduce((a, b) => a + b, 0) / r0.days.length) * 10) / 10 : null,
    cpl: r0.spend && r0.leads ? Math.round(r0.spend / r0.leads) : null,
    cpa: r0.spend && r0.won ? Math.round(r0.spend / r0.won) : null,
  })).sort((a, b) => b.leads - a.leads);

  // kunlik yangi lidlar va sotuvlar (Toshkent vaqti)
  const dkey = (iso) => new Date(new Date(iso).getTime() + 5 * 3600_000).toISOString().slice(0, 10);
  const spanDays = Math.min(Math.ceil((to - from) / 86_400_000), 120);
  const series = [];
  for (let i = spanDays - 1; i >= 0; i--) series.push({ date: dkey(new Date(to.getTime() - i * 86_400_000).toISOString()), leads: 0, won: 0 });
  const sm = Object.fromEntries(series.map((x) => [x.date, x]));
  for (const l of leads) { const x = sm[dkey(l.created_at)]; if (x) x.leads++; }
  const wonIn = await all(`SELECT won_at FROM leads WHERE stage = 'won' AND won_at >= ? AND won_at <= ?`, from.toISOString(), to.toISOString());
  for (const l of wonIn) { const x = sm[dkey(l.won_at)]; if (x) x.won++; }

  const wonLeads = leads.filter((l) => l.stage === 'won');
  const cycle = wonLeads.filter((l) => l.won_at).map((l) => (new Date(l.won_at) - new Date(l.created_at)) / 86_400_000);
  res.json({
    from: from.toISOString(), to: to.toISOString(), group,
    totals: {
      leads: leads.length, won: wonLeads.length, lost: lost.length, open: leads.length - wonLeads.length - lost.length,
      revenue: leads.reduce((a, l) => a + Number(l.revenue || 0), 0),
      conv: leads.length ? Math.round((wonLeads.length / leads.length) * 1000) / 10 : 0,
      avgDays: cycle.length ? Math.round((cycle.reduce((a, b) => a + b, 0) / cycle.length) * 10) / 10 : null,
      avgCheck: wonLeads.length ? Math.round(wonLeads.reduce((a, l) => a + Number(l.revenue || 0), 0) / wonLeads.length) : 0,
    },
    funnel, lostBy, lostAt, table, series,
  });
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

export default r;
