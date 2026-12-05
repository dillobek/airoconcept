// AI agent bo'limi: holat, suhbat, faoliyat tarixi, sozlamalar, kunlik hisobot
import { Router } from 'express';
import { all, get, run } from '../db/index.js';
import { requirePerm, hasPerm, SCOPES } from '../auth.js';
import { emit } from '../events.js';
import { getAiConfig, saveAiConfig, ACTIONS, PROVIDERS } from '../agent/config.js';
import { chat, testConnection, sendDailyReport, dailyReport, lastReport } from '../agent/ai.js';

const r = Router();
r.use(requirePerm('ai'));

const mask = (k) => (k ? `${k.slice(0, 7)}••••••${k.slice(-4)}` : null);

async function configView() {
  const c = await getAiConfig();
  return {
    enabled: c.enabled, switchedOn: c.switchedOn, provider: c.provider, model: c.model, baseUrl: c.baseUrl,
    keyMasked: mask(c.apiKey), hasKey: !!c.apiKey, instructions: c.instructions, autonomy: c.autonomy, reportTime: c.reportTime,
    actions: ACTIONS, providers: PROVIDERS,
  };
}

r.get('/', async (req, res) => {
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const scopes = SCOPES.filter((s) => hasPerm(req.user, s));
  const inScopes = scopes.length ? `scope IN (${scopes.map(() => '?').join(',')})` : 'false';
  const pending = await all(`SELECT id, scope, kind, tone, text, action_label, action_type, created_at FROM suggestions WHERE status = 'pending' AND ${inScopes} ORDER BY id DESC`, ...scopes);
  const history = await all(`SELECT s.id, s.scope, s.kind, s.text, s.action_type, s.status, s.resolved_at, u.name AS resolved_by_name, u.role AS resolved_by_role
    FROM suggestions s LEFT JOIN users u ON u.id = s.resolved_by
    WHERE s.status != 'pending' AND ${inScopes} ORDER BY s.resolved_at DESC NULLS LAST LIMIT 40`, ...scopes);
  res.json({
    config: await configView(),
    stats: {
      today: Number((await get(`SELECT COUNT(*) c FROM suggestions WHERE status = 'done' AND resolved_at >= ?`, day.toISOString())).c),
      week: Number((await get(`SELECT COUNT(*) c FROM suggestions WHERE status = 'done' AND resolved_at >= ?`, week)).c),
      auto: Number((await get(`SELECT COUNT(*) c FROM audit_log WHERE action = 'agent.auto' AND created_at >= ?`, week)).c),
      pending: pending.length,
    },
    pending, history,
    report: await lastReport(),
    canConfigure: hasPerm(req.user, 'settings'),
  });
});

// Suhbat
r.get('/chat', async (req, res) => {
  const rows = (await all('SELECT id, role, content, meta, created_at FROM ai_messages WHERE user_id = ? ORDER BY id DESC LIMIT 40', req.user.id)).reverse();
  // takliflar joriy holati bilan (bajarildi / rad etildi / kutmoqda)
  const ids = rows.flatMap((m) => { try { return JSON.parse(m.meta || '{}').proposals || []; } catch { return []; } });
  const props = ids.length ? await all(`SELECT id, scope, kind, text, action_label, status FROM suggestions WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids) : [];
  res.json(rows.map((m) => {
    let meta = {}; try { meta = JSON.parse(m.meta || '{}'); } catch { /* */ }
    return { id: m.id, role: m.role, content: m.content, created_at: m.created_at, tools: meta.tools || [], proposals: (meta.proposals || []).map((id) => props.find((p) => p.id === id)).filter(Boolean) };
  }));
});
r.post('/chat', async (req, res) => {
  const text = String(req.body?.message || '').trim();
  if (!text) return res.status(400).json({ error: 'Savol yozing' });
  res.json(await chat(req.user, text));
});
r.delete('/chat', async (req, res) => {
  await run('DELETE FROM ai_messages WHERE user_id = ?', req.user.id);
  res.json({ ok: true });
});

// Sozlamalar (kalit va mustaqillik) — faqat "Tizim sozlamalari" ruxsati borlar
r.put('/config', requirePerm('settings'), async (req, res) => {
  const b = req.body || {};
  const update = {};
  for (const k of ['provider', 'model', 'baseUrl', 'instructions', 'enabled', 'reportTime', 'autonomy']) if (b[k] !== undefined) update[k] = b[k];
  if (b.apiKey) update.apiKey = String(b.apiKey).trim();
  if (b.removeKey) update.apiKey = '';
  if (update.baseUrl && !/^https?:\/\/\S+$/i.test(update.baseUrl)) return res.status(400).json({ error: 'API manzili noto‘g‘ri' });
  await saveAiConfig(update);
  emit('ai.config', { actor: req.user, entity: 'settings', details: Object.keys(update).filter((k) => k !== 'apiKey').concat(update.apiKey !== undefined ? ['apiKey'] : []).join(','), scope: 'none' });
  res.json(await configView());
});

r.post('/test', requirePerm('settings'), async (req, res) => {
  try {
    const reply = await testConnection();
    res.json({ ok: true, reply });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// Kunlik hisobot: ko'rish / hozir yuborish
r.post('/report', async (req, res) => {
  if (req.body?.send) return res.json(await sendDailyReport());
  res.json({ text: await dailyReport() });
});

export default r;
