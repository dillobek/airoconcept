// AI agent bo'limi: holat, suhbat, faoliyat tarixi, sozlamalar, kunlik hisobot
import { Router } from 'express';
import { all, get, run } from '../../db/index.js';
import { requirePerm, hasPerm, SCOPES } from '../../core/auth.js';
import { emit } from '../../core/events.js';
import { getAiConfig, saveAiConfig, ACTIONS, PROVIDERS } from './ai-config.js';
import { startLogin, finishLogin, cancelLogin, loginPending } from './claude-login.js';
import { codexLoginStart, codexLoginStatus, codexLoginCancel, codexLogout, codexLoggedIn, onCodexLoggedIn } from './codex-sub.js';
import { getSettingValue, setSettingValue } from './ai-config.js';
import { toolsStatus } from './video-tools.js';
import { ttsConfig, saveTtsConfig } from './tts.js';
import { chat, testConnection, sendDailyReport, dailyReport, lastReport } from './ai.js';
import { videoGenConfig, saveVideoGenConfig, VIDEO_GEN_DEFAULT_MODEL } from './video-gen.js';
import { musicConfig, saveMusicConfig, musicSources, musicDir } from './music.js';

const r = Router();
r.use(requirePerm('ai'));

const mask = (k) => (k ? `${k.slice(0, 7)}••••••${k.slice(-4)}` : null);

async function usageStats() {
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const d30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const rows = await all(`SELECT provider,
      COUNT(*) FILTER (WHERE created_at >= ?) AS today,
      COUNT(*) AS calls, SUM(ok) AS ok, SUM(input_tokens) AS input, SUM(output_tokens) AS output, ROUND(AVG(ms) FILTER (WHERE ok = 1)) AS ms,
      MAX(created_at) FILTER (WHERE ok = 0) AS last_error_at
    FROM ai_usage WHERE created_at >= ? GROUP BY provider`, day.toISOString(), d30);
  const lastErr = await all(`SELECT DISTINCT ON (provider) provider, error, created_at FROM ai_usage WHERE ok = 0 AND created_at >= ? ORDER BY provider, id DESC`, d30);
  const lastOk = await all(`SELECT DISTINCT ON (provider) provider, created_at FROM ai_usage WHERE ok = 1 ORDER BY provider, id DESC`);
  return Object.fromEntries(rows.map((r) => [r.provider, {
    today: Number(r.today), calls: Number(r.calls), ok: Number(r.ok), input: Number(r.input || 0), output: Number(r.output || 0), ms: r.ms ? Number(r.ms) : null,
    lastError: lastErr.find((x) => x.provider === r.provider) || null, lastOkAt: lastOk.find((x) => x.provider === r.provider)?.created_at || null,
  }]));
}

async function configView() {
  const c = await getAiConfig();
  return {
    enabled: c.enabled, switchedOn: c.switchedOn, provider: c.provider, fallback: c.fallbackChoice, model: c.model,
    hasKey: !!c.apiKey, instructions: c.instructions, autonomy: c.autonomy, reportTime: c.reportTime,
    connections: Object.fromEntries(Object.entries(c.providers).map(([id, p]) => [id, {
      ...PROVIDERS[id], id, model: p.model, baseUrl: p.baseUrl, hasKey: !!p.apiKey, keyMasked: mask(p.apiKey),
    }])),
    usage: await usageStats(),
    claudeSub: { since: await getSettingValue('ai_claude_sub_since'), pending: loginPending() },
    codexSub: { since: await getSettingValue('ai_codex_sub_since'), login: codexLoginStatus() },
    music: await (async () => { const m = await musicConfig(); const src = await musicSources(); return { hasKey: !!m.jamendoId, keyMasked: mask(m.jamendoId), library: src.library, libraryDir: musicDir() }; })(),
    videoGen: await (async () => { const v = await videoGenConfig(); return { hasKey: !!v.key, keyMasked: mask(v.key), model: v.model, resolution: v.resolution, defaultModel: VIDEO_GEN_DEFAULT_MODEL }; })(),
    videoTools: await (async () => {
      const t = await ttsConfig();
      return { status: await toolsStatus(), voice: t.voice, rate: t.rate, brand: (await getSettingValue('video_brand')) || '' };
    })(),
    actions: ACTIONS,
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
  for (const k of ['provider', 'fallback', 'instructions', 'enabled', 'reportTime', 'autonomy', 'connections']) if (b[k] !== undefined) update[k] = b[k];
  for (const c of Object.values(update.connections || {})) {
    if (c?.baseUrl && !/^https?:\/\/\S+$/i.test(c.baseUrl)) return res.status(400).json({ error: 'API manzili noto‘g‘ri' });
  }
  const cfg = await saveAiConfig(update);
  if (cfg.switchedOn && !cfg.providers[cfg.provider].apiKey && !cfg.fallback) {
    await saveAiConfig({ enabled: false });
    return res.status(400).json({ error: `Asosiy provayder (${PROVIDERS[cfg.provider].label}) uchun kalit kiritilmagan` });
  }
  const changedKeys = Object.entries(update.connections || {}).filter(([, c]) => c?.apiKey || c?.removeKey).map(([id]) => `${id}.key`);
  emit('ai.config', { actor: req.user, entity: 'settings', details: Object.keys(update).filter((k) => k !== 'connections').concat(changedKeys).join(','), scope: 'none' });
  res.json(await configView());
});

// AI video generatsiya (Gemini Omni) kaliti: { apiKey?, removeKey?, model?, resolution? }
r.put('/video-config', requirePerm('settings'), async (req, res) => {
  const b = req.body || {};
  if (b.apiKey && !/^[\w\-.]{20,200}$/.test(String(b.apiKey).trim())) return res.status(400).json({ error: 'Kalit noto‘g‘ri ko‘rinishda' });
  await saveVideoGenConfig({ apiKey: b.apiKey, removeKey: !!b.removeKey, model: b.model, resolution: b.resolution });
  emit('ai.config', { actor: req.user, entity: 'settings', details: `video_gen${b.apiKey ? '.key' : ''}${b.removeKey ? '.remove' : ''}`, scope: 'none' });
  res.json(await configView());
});

// Video vositalari: diktor ovozi/tezligi, kartochkalardagi brend nomi; { recheck: true } — o'rnatilganlarni qayta tekshirish
r.put('/video-tools', requirePerm('settings'), async (req, res) => {
  const b = req.body || {};
  if (b.recheck) await toolsStatus(true);
  await saveTtsConfig({ voice: b.voice, rate: b.rate });
  if (b.brand !== undefined) await setSettingValue('video_brand', String(b.brand).replace(/[^\p{L}\p{N} .&’'-]/gu, '').trim().slice(0, 30) || null);
  emit('ai.config', { actor: req.user, entity: 'settings', details: 'video_tools', scope: 'none' });
  res.json(await configView());
});

// Fon musiqasi manbasi (Jamendo client_id): { jamendoId?, removeKey? }
r.put('/music-config', requirePerm('settings'), async (req, res) => {
  const b = req.body || {};
  if (b.jamendoId && !/^[\w-]{4,64}$/.test(String(b.jamendoId).trim())) return res.status(400).json({ error: 'Client ID noto‘g‘ri ko‘rinishda' });
  await saveMusicConfig({ jamendoId: b.jamendoId, removeKey: !!b.removeKey });
  emit('ai.config', { actor: req.user, entity: 'settings', details: `music${b.removeKey ? '.remove' : '.key'}`, scope: 'none' });
  res.json(await configView());
});

// Provayderni tekshirish: { provider, apiKey?, model?, baseUrl? } — kalit saqlanmasdan oldin ham sinash mumkin
r.post('/test', requirePerm('settings'), async (req, res) => {
  const b = req.body || {};
  try {
    const r2 = await testConnection(b.provider || null, { apiKey: b.apiKey?.trim(), model: b.model?.trim(), baseUrl: b.baseUrl?.trim() });
    res.json({ ok: true, ...r2 });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// Claude obunasini ulash (rasmiy `claude setup-token` orqali): havola → kod → token (faqat serverda)
r.post('/claude-login/start', requirePerm('settings'), async (req, res) => {
  try { res.json(await startLogin(req.user.id)); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
r.post('/claude-login/finish', requirePerm('settings'), async (req, res) => {
  try {
    await finishLogin(req.body?.code, async (token) => {
      const cur = await getAiConfig();
      // birinchi marta ulanganda — asosiy provayder qilib qo'yamiz (eski asosiy — zaxiraga)
      const makePrimary = !cur.providers[cur.provider]?.apiKey || cur.provider !== 'claude_sub';
      await saveAiConfig({
        connections: { claude_sub: { apiKey: token } },
        ...(makePrimary ? { provider: 'claude_sub', ...(cur.providers[cur.provider]?.apiKey && cur.provider !== 'claude_sub' && !cur.fallbackChoice ? { fallback: cur.provider } : {}) } : {}),
      });
    });
    emit('ai.config', { actor: req.user, entity: 'settings', details: 'claude_sub.login', scope: 'none' });
    res.json(await configView());
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
r.post('/claude-login/cancel', requirePerm('settings'), (req, res) => { cancelLogin(); res.json({ ok: true }); });
r.post('/claude-login/logout', requirePerm('settings'), async (req, res) => {
  cancelLogin();
  const cur = await getAiConfig();
  await saveAiConfig({ connections: { claude_sub: { removeKey: true } }, ...(cur.provider === 'claude_sub' ? { provider: cur.fallbackChoice && cur.fallbackChoice !== 'claude_sub' ? cur.fallbackChoice : 'claude', fallback: '' } : {}), ...(cur.fallbackChoice === 'claude_sub' ? { fallback: '' } : {}) });
  const { setSettingValue } = await import('./ai-config.js');
  await setSettingValue('ai_claude_sub_since', '');
  emit('ai.config', { actor: req.user, entity: 'settings', details: 'claude_sub.logout', scope: 'none' });
  res.json(await configView());
});

// Codex obunasini ulash: `codex login --device-auth` → havola + bir martalik kod → (fon) tasdiqlanishini kutish
onCodexLoggedIn(async () => {
  const { setSettingValue } = await import('./ai-config.js');
  const cur = await getAiConfig();
  const primaryOk = !!cur.providers[cur.provider]?.apiKey;
  await saveAiConfig({
    connections: { codex_sub: { apiKey: 'chatgpt-login' } },
    ...(!primaryOk ? { provider: 'codex_sub' } : !cur.fallbackChoice && cur.provider !== 'codex_sub' ? { fallback: 'codex_sub' } : {}),
  });
  await setSettingValue('ai_codex_sub_since', new Date().toISOString());
  emit('ai.config', { actor: { name: 'Codex' }, entity: 'settings', details: 'codex_sub.login', scope: 'none' });
});
r.post('/codex-login/start', requirePerm('settings'), async (req, res) => {
  try { res.json(await codexLoginStart()); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
r.get('/codex-login/status', requirePerm('settings'), async (req, res) => {
  const st = codexLoginStatus();
  res.json({ ...st, connected: codexLoggedIn() && !!(await getAiConfig()).providers.codex_sub?.apiKey });
});
r.post('/codex-login/cancel', requirePerm('settings'), (req, res) => { codexLoginCancel(); res.json({ ok: true }); });
r.post('/codex-login/logout', requirePerm('settings'), async (req, res) => {
  await codexLogout();
  const cur = await getAiConfig();
  await saveAiConfig({ connections: { codex_sub: { removeKey: true } }, ...(cur.provider === 'codex_sub' ? { provider: cur.fallbackChoice && cur.fallbackChoice !== 'codex_sub' ? cur.fallbackChoice : 'claude', fallback: '' } : {}), ...(cur.fallbackChoice === 'codex_sub' ? { fallback: '' } : {}) });
  emit('ai.config', { actor: req.user, entity: 'settings', details: 'codex_sub.logout', scope: 'none' });
  res.json(await configView());
});

// Kunlik hisobot: ko'rish / hozir yuborish
r.post('/report', async (req, res) => {
  if (req.body?.send) return res.json(await sendDailyReport());
  res.json({ text: await dailyReport() });
});

export default r;
