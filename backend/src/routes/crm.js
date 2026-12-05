import { Router } from 'express';
import { all, get, run, nowIso } from '../db/index.js';
import { requireSection } from '../auth.js';
import { emit } from '../events.js';
import { LEAD_STAGES, SOURCES, leadView, monthStats } from '../domain.js';

const r = Router();
r.use(requireSection('crm'));

const TEMPS = ['hot', 'warm', 'cold'];
const STAGE_IDS = LEAD_STAGES.map((s) => s.id).concat('lost');

// Voronka: bosqichlar + lidlar + KPI
r.get('/board', async (req, res) => {
  const leads = (await all(`SELECT l.*, u.name AS manager_name FROM leads l LEFT JOIN users u ON u.id = l.manager_id WHERE l.stage != 'lost' ORDER BY CASE l.temp WHEN 'hot' THEN 0 WHEN 'warm' THEN 1 ELSE 2 END, l.updated_at DESC`)).map(leadView);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today.getTime() - 86_400_000);
  const newToday = (await get(`SELECT COUNT(*) c FROM leads WHERE created_at >= ?`, today.toISOString())).c;
  const newYesterday = (await get(`SELECT COUNT(*) c FROM leads WHERE created_at >= ? AND created_at < ?`, yesterday.toISOString(), today.toISOString())).c;
  const total = (await get(`SELECT COUNT(*) c FROM leads`)).c;
  const contracts = (await get(`SELECT COUNT(*) c FROM leads WHERE stage = 'contract'`)).c;
  const m = (await monthStats());
  res.json({
    stages: LEAD_STAGES,
    sources: SOURCES,
    leads,
    kpis: {
      newToday: Number(newToday),
      newDiff: Number(newToday) - Number(newYesterday),
      conversion: total ? Math.round((contracts / total) * 1000) / 10 : 0,
      monthSales: m.income,
      monthPlan: m.plan,
      waiting: leads.filter((l) => l.waitingDays > 0).length,
    },
  });
});

r.post('/leads', async (req, res) => {
  const b = req.body || {};
  if (!b.name?.trim() || !b.item?.trim()) return res.status(400).json({ error: 'Ism va buyurtma majburiy' });
  const id = (await run(
    `INSERT INTO leads (name, phone, item, source, temp, stage, sum, manager_id, last_contact_at) VALUES (?,?,?,?,?,'new',?,?,?)`,
    b.name.trim(), b.phone || null, b.item.trim(), SOURCES.includes(b.source) ? b.source : 'Sayt',
    TEMPS.includes(b.temp) ? b.temp : 'warm', Number(b.sum) || 0, req.user.role === 'sales' ? req.user.id : null, nowIso(),
  )).id;
  emit('lead.created', { actor: req.user, entity: 'lead', entityId: id, details: b.name, scope: 'crm' });
  res.status(201).json(leadView((await get('SELECT * FROM leads WHERE id = ?', id))));
});

r.patch('/leads/:id', async (req, res) => {
  const lead = (await get('SELECT * FROM leads WHERE id = ?', req.params.id));
  if (!lead) return res.status(404).json({ error: 'Lid topilmadi' });
  const b = req.body || {};
  const next = {
    name: b.name ?? lead.name,
    phone: b.phone ?? lead.phone,
    item: b.item ?? lead.item,
    sum: b.sum != null ? Number(b.sum) || 0 : lead.sum,
    temp: TEMPS.includes(b.temp) ? b.temp : lead.temp,
    stage: STAGE_IDS.includes(b.stage) ? b.stage : lead.stage,
    note: b.note ?? lead.note,
  };
  const stageChanged = next.stage !== lead.stage;
  (await run(`UPDATE leads SET name=?, phone=?, item=?, sum=?, temp=?, stage=?, note=?, updated_at=?, last_contact_at = CASE WHEN ? THEN ? ELSE last_contact_at END WHERE id=?`,
    next.name, next.phone, next.item, next.sum, next.temp, next.stage, next.note, nowIso(), stageChanged ? 1 : 0, nowIso(), lead.id));
  const stageName = LEAD_STAGES.find((s) => s.id === next.stage)?.name || next.stage;
  emit(stageChanged ? 'lead.stage_changed' : 'lead.updated', {
    actor: req.user, entity: 'lead', entityId: lead.id, scope: 'crm',
    details: stageChanged ? `${lead.stage} -> ${next.stage}` : null,
    message: stageChanged ? `${lead.name} → «${stageName}»` : null,
  });
  res.json(leadView((await get('SELECT * FROM leads WHERE id = ?', lead.id))));
});

export default r;
