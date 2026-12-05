// Meta webhook (Instagram, Messenger, Lead Ads) + Yozishmalar API + Reklama API
import { Router } from 'express';
import express from 'express';
import crypto from 'node:crypto';
import { all, get, run, nowIso } from '../db/index.js';
import { requireSection, requirePerm } from '../auth.js';
import { emit, broadcast } from '../events.js';
import { getMetaConfig, saveMetaConfig, verifySignature, fetchLeadgen, syncCampaigns, setCampaignStatus, campaignByExternal, graph } from '../meta/graph.js';
import { recordIncoming, recordLeadgen, sendReply, getRules, saveRules, CHANNELS } from '../meta/inbox.js';
import { telegramState } from '../telegram.js';

// ================================================================ Webhook (ochiq, imzo bilan himoyalangan)
export const webhookRouter = Router();

webhookRouter.get('/meta', async (req, res) => {
  const cfg = await getMetaConfig();
  if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === cfg.verifyToken) return res.type('text').send(String(req.query['hub.challenge'] || ''));
  res.sendStatus(403);
});

webhookRouter.post('/meta', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  const cfg = await getMetaConfig();
  if (!cfg.appSecret) return res.status(503).json({ error: 'App Secret kiritilmagan' });
  if (!verifySignature(req.body, req.get('x-hub-signature-256'), cfg.appSecret)) return res.sendStatus(401);
  res.sendStatus(200); // Meta 20 soniyada javob kutadi — ishlov fonda
  let payload;
  try { payload = JSON.parse(req.body.toString('utf8')); } catch { return; }
  handleMetaEvent(payload, cfg).catch((e) => console.error('[meta webhook]', e.message));
});

async function handleMetaEvent(p, cfg) {
  const channel = p.object === 'instagram' ? 'instagram' : p.object === 'page' ? 'facebook' : null;
  if (!channel) return;
  for (const entry of p.entry || []) {
    for (const m of entry.messaging || []) {
      const ownId = channel === 'instagram' ? (cfg.igId || entry.id) : (cfg.pageId || entry.id);
      if (!m.message || m.message.is_echo || String(m.sender?.id) === String(ownId)) continue;
      const text = m.message.text || (m.message.attachments?.length ? `📎 ${m.message.attachments.map((a) => a.type).join(', ')}` : '');
      // Reklamadan kelgan suhbat (Click-to-Message): referral.ad_id
      const adId = m.message.referral?.ad_id || m.referral?.ad_id;
      const campaignId = adId && cfg.adsReady ? async () => {
        const ad = await graph(adId, { token: cfg.adsToken, params: { fields: 'campaign{id,name}' } });
        return campaignByExternal(ad.campaign?.id, ad.campaign?.name);
      } : null;
      await recordIncoming({ channel, externalId: m.sender.id, text, mid: m.message.mid, campaignId });
    }
    for (const ch of entry.changes || []) {
      if (ch.field !== 'leadgen' || !ch.value?.leadgen_id) continue;
      if (await get('SELECT id FROM audit_log WHERE action = ? AND details = ?', 'meta.leadgen', String(ch.value.leadgen_id))) continue;
      const l = await fetchLeadgen(ch.value.leadgen_id);
      const campaignId = await campaignByExternal(l.campaignId, l.campaignName);
      const leadId = await recordLeadgen({ ...l, campaignId });
      emit('meta.leadgen', { actor: { name: 'Meta Lead Ads' }, entity: 'lead', entityId: leadId, details: String(ch.value.leadgen_id), scope: 'crm' });
    }
  }
}

// ================================================================ Yozishmalar
export const inboxRouter = Router();
inboxRouter.use(requireSection('inbox'));

const convView = (c) => ({ ...c, unread: Number(c.unread), channelName: CHANNELS[c.channel] });

inboxRouter.get('/', async (req, res) => {
  const { channel, status, q } = req.query;
  const where = []; const params = [];
  if (CHANNELS[channel]) { where.push('c.channel = ?'); params.push(channel); }
  if (status === 'unread') where.push('c.unread > 0');
  else if (['open', 'closed'].includes(status)) { where.push('c.status = ?'); params.push(status); }
  if (q?.trim()) { where.push(`(c.name ILIKE ? OR c.username ILIKE ? OR c.last_text ILIKE ? OR l.phone ILIKE ?)`); const like = `%${q.trim()}%`; params.push(like, like, like, like); }
  const rows = await all(`SELECT c.*, l.stage AS lead_stage, l.phone AS lead_phone, l.name AS lead_name FROM conversations c LEFT JOIN leads l ON l.id = c.lead_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.last_message_at DESC NULLS LAST LIMIT 200`, ...params);
  const counts = await all(`SELECT channel, COUNT(*) total, SUM(CASE WHEN unread > 0 THEN 1 ELSE 0 END) unread FROM conversations GROUP BY channel`);
  const [meta, rules] = await Promise.all([getMetaConfig(), getRules()]);
  res.json({
    conversations: rows.map(convView),
    counts: Object.fromEntries(counts.map((c) => [c.channel, { total: Number(c.total), unread: Number(c.unread) }])),
    connected: { instagram: meta.messagingReady && !!meta.igId, facebook: meta.messagingReady, telegram: !!telegramState().token },
    autoEnabled: rules.enabled,
  });
});

inboxRouter.get('/stats', async (req, res) => {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const rows = await all(`SELECT m.direction, m.sender, COUNT(*) c FROM messages m WHERE m.created_at >= ? GROUP BY m.direction, m.sender`, since);
  const sum = (f) => rows.filter(f).reduce((a, r) => a + Number(r.c), 0);
  res.json({ incoming: sum((r) => r.direction === 'in'), auto: sum((r) => r.sender === 'auto'), ai: sum((r) => r.sender === 'ai'), operator: sum((r) => r.direction === 'out' && !['auto', 'ai'].includes(r.sender)) });
});

inboxRouter.get('/rules', async (req, res) => res.json(await getRules()));
inboxRouter.put('/rules', requirePerm('settings'), async (req, res) => {
  const rules = await saveRules(req.body || {});
  emit('inbox.rules', { actor: req.user, details: `avto-javob: ${rules.enabled ? 'yoqildi' : 'o‘chirildi'}`, scope: 'inbox' });
  res.json(rules);
});

inboxRouter.get('/:id', async (req, res) => {
  const c = await get(`SELECT c.*, l.stage AS lead_stage, l.phone AS lead_phone, l.name AS lead_name, l.item AS lead_item, a.name AS campaign_name, a.platform AS campaign_platform
    FROM conversations c LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN ad_campaigns a ON a.id = l.campaign_id WHERE c.id = ?`, req.params.id);
  if (!c) return res.status(404).json({ error: 'Suhbat topilmadi' });
  const messages = await all('SELECT id, direction, sender, text, status, error, created_at FROM messages WHERE conversation_id = ? ORDER BY id', c.id);
  if (Number(c.unread)) { await run('UPDATE conversations SET unread = 0 WHERE id = ?', c.id); broadcast('inbox', { conversationId: c.id }); }
  res.json({ conversation: convView({ ...c, unread: 0 }), messages });
});

inboxRouter.post('/:id/messages', async (req, res) => {
  try {
    const id = await sendReply(Number(req.params.id), req.body?.text, { user: req.user });
    res.json({ ok: true, id });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

inboxRouter.post('/:id/draft', async (req, res) => {
  const c = await get('SELECT * FROM conversations WHERE id = ?', req.params.id);
  if (!c) return res.status(404).json({ error: 'Suhbat topilmadi' });
  try {
    const { inboxReply } = await import('../agent/ai.js');
    const hist = (await all('SELECT direction, text FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 12', c.id)).reverse();
    const text = await inboxReply(hist, { channel: CHANNELS[c.channel], name: c.name });
    res.json({ text: text || '' });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

inboxRouter.patch('/:id', async (req, res) => {
  const c = await get('SELECT * FROM conversations WHERE id = ?', req.params.id);
  if (!c) return res.status(404).json({ error: 'Suhbat topilmadi' });
  if (['open', 'closed'].includes(req.body?.status)) await run('UPDATE conversations SET status = ? WHERE id = ?', req.body.status, c.id);
  if (req.body?.takeover === true) await run('UPDATE conversations SET last_human_at = ? WHERE id = ?', nowIso(), c.id);
  if (req.body?.takeover === false) await run('UPDATE conversations SET last_human_at = NULL WHERE id = ?', c.id);
  broadcast('inbox', { conversationId: c.id });
  res.json({ ok: true });
});

// ================================================================ Reklama (Meta Ads + Telegram Ads)
export const adsRouter = Router();
adsRouter.use(requireSection('ads'));

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);

async function campaignsWithResults(platform) {
  const rows = await all(`SELECT a.*,
      (SELECT COUNT(*) FROM leads l WHERE l.campaign_id = a.id) AS leads,
      (SELECT COUNT(*) FROM leads l WHERE l.campaign_id = a.id AND l.stage = 'contract') AS contracts,
      (SELECT COALESCE(SUM(o.total),0) FROM orders o JOIN leads l ON l.id = o.lead_id WHERE l.campaign_id = a.id) AS revenue
    FROM ad_campaigns a WHERE a.platform = ? ORDER BY CASE a.status WHEN 'ACTIVE' THEN 0 ELSE 1 END, a.spend DESC, a.id DESC`, platform);
  return rows.map((a) => {
    const leads = Number(a.leads) + (platform === 'meta' ? 0 : 0);
    const spend = Number(a.spend);
    const allLeads = Math.max(leads, Number(a.platform_leads));
    return {
      ...a, leads, contracts: Number(a.contracts), revenue: Number(a.revenue), spend,
      impressions: Number(a.impressions), clicks: Number(a.clicks), daily_budget: Number(a.daily_budget),
      ctr: a.impressions > 0 ? Math.round((a.clicks / a.impressions) * 1000) / 10 : null,
      cpl: allLeads ? Math.round(spend / allLeads) : null,
      roi: spend ? Math.round(((Number(a.revenue) - spend) / spend) * 100) : null,
    };
  });
}

adsRouter.get('/', async (req, res) => {
  const [meta, telegram, cfg] = await Promise.all([campaignsWithResults('meta'), campaignsWithResults('telegram'), getMetaConfig()]);
  const tot = (list) => list.reduce((a, c) => ({ spend: a.spend + c.spend, leads: a.leads + Math.max(c.leads, c.platform_leads), contracts: a.contracts + c.contracts, revenue: a.revenue + c.revenue }), { spend: 0, leads: 0, contracts: 0, revenue: 0 });
  const tg = telegramState();
  res.json({
    meta, telegram,
    totals: { meta: tot(meta), telegram: tot(telegram) },
    metaConnected: cfg.adsReady,
    lastSync: meta.reduce((a, c) => (c.synced_at && c.synced_at > (a || '') ? c.synced_at : a), null),
    botUsername: tg.username || null,
  });
});

adsRouter.post('/meta/sync', requirePerm('ads'), async (req, res) => {
  try {
    const r = await syncCampaigns();
    emit('ads.sync', { actor: req.user, details: `${r.synced} ta kampaniya`, scope: 'ads', message: `📊 Meta Ads: ${r.synced} ta kampaniya yangilandi` });
    res.json(r);
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

adsRouter.post('/meta/:id/status', async (req, res) => {
  try {
    const c = await setCampaignStatus(Number(req.params.id), req.body?.status);
    emit('ads.status', { actor: req.user, entity: 'campaign', entityId: c.id, details: `${c.name}: ${c.status}`, scope: 'ads', message: `${c.status === 'ACTIVE' ? '▶️' : '⏸'} ${c.name}` });
    res.json({ ok: true, status: c.status });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

// Telegram Ads — ochiq API yo'q: deep-link (t.me/bot?start=ad_<kod>) orqali lidlar hisoblanadi, xarajat qo'lda kiritiladi
adsRouter.post('/telegram', async (req, res) => {
  const b = req.body || {};
  if (!b.name?.trim()) return res.status(400).json({ error: 'Nom majburiy' });
  let code = slug(b.code || b.name) || 'kampaniya';
  if (await get('SELECT id FROM ad_campaigns WHERE code = ?', code)) code = `${code.slice(0, 18)}_${crypto.randomBytes(2).toString('hex')}`;
  const { id } = await run(`INSERT INTO ad_campaigns (platform, code, name, spend, impressions, clicks, notes, currency) VALUES ('telegram',?,?,?,?,?,?, 'UZS')`,
    code, b.name.trim().slice(0, 120), Math.max(0, Math.round(Number(b.spend) || 0)), Math.max(0, Number(b.impressions) || 0), Math.max(0, Number(b.clicks) || 0), b.notes?.trim()?.slice(0, 500) || null);
  emit('ads.created', { actor: req.user, entity: 'campaign', entityId: id, details: b.name, scope: 'ads' });
  res.json({ id, code });
});

adsRouter.patch('/telegram/:id', async (req, res) => {
  const c = await get(`SELECT * FROM ad_campaigns WHERE id = ? AND platform = 'telegram'`, req.params.id);
  if (!c) return res.status(404).json({ error: 'Kampaniya topilmadi' });
  const b = req.body || {};
  const num = (v, d) => (v === undefined ? d : Math.max(0, Math.round(Number(v) || 0)));
  await run(`UPDATE ad_campaigns SET name = ?, spend = ?, impressions = ?, clicks = ?, status = ?, notes = ? WHERE id = ?`,
    b.name?.trim() || c.name, num(b.spend, c.spend), num(b.impressions, c.impressions), num(b.clicks, c.clicks),
    ['ACTIVE', 'PAUSED'].includes(b.status) ? b.status : c.status, b.notes !== undefined ? (b.notes?.trim() || null) : c.notes, c.id);
  emit('ads.updated', { actor: req.user, entity: 'campaign', entityId: c.id, details: c.name, scope: 'ads' });
  res.json({ ok: true });
});

adsRouter.delete('/telegram/:id', async (req, res) => {
  const c = await get(`SELECT * FROM ad_campaigns WHERE id = ? AND platform = 'telegram'`, req.params.id);
  if (!c) return res.status(404).json({ error: 'Kampaniya topilmadi' });
  await run('UPDATE leads SET campaign_id = NULL WHERE campaign_id = ?', c.id);
  await run('UPDATE clients SET campaign_id = NULL WHERE campaign_id = ?', c.id);
  await run('DELETE FROM ad_campaigns WHERE id = ?', c.id);
  emit('ads.deleted', { actor: req.user, entity: 'campaign', entityId: c.id, details: c.name, scope: 'ads' });
  res.json({ ok: true });
});

// ================================================================ Meta ulanish sozlamalari (faqat 'settings')
export const metaSettingsRouter = Router();
metaSettingsRouter.use(requirePerm('settings'));
const mask = (s) => (s ? `${s.slice(0, 6)}…${s.slice(-4)}` : '');

metaSettingsRouter.get('/', async (req, res) => {
  const c = await getMetaConfig();
  res.json({
    pageId: c.pageId, igId: c.igId, adAccount: c.adAccount, version: c.version,
    pageToken: mask(c.pageToken), adsToken: mask((await get(`SELECT value FROM settings WHERE key = 'meta_ads_token'`))?.value || ''),
    appSecret: c.appSecret ? '••••••••' : '', verifyToken: c.verifyToken,
    messagingReady: c.messagingReady, adsReady: c.adsReady,
  });
});

metaSettingsRouter.put('/', async (req, res) => {
  const b = req.body || {};
  const patch = {};
  for (const k of ['pageId', 'igId', 'adAccount', 'version']) if (b[k] !== undefined) patch[k] = b[k];
  // Maxfiy qiymatlar faqat yangisi kiritilganda almashtiriladi (maskalangan qiymat qaytib kelsa — e'tiborsiz)
  for (const k of ['pageToken', 'adsToken', 'appSecret']) if (typeof b[k] === 'string' && b[k] && !b[k].includes('…') && !b[k].includes('•')) patch[k] = b[k];
  if (patch.version && !/^v\d{2}\.\d$/.test(patch.version)) return res.status(400).json({ error: 'Versiya formati: v26.0' });
  if (patch.adAccount !== undefined) patch.adAccount = String(patch.adAccount).replace(/^act_/, '').replace(/\D/g, '');
  const cfg = await saveMetaConfig(patch);
  emit('settings.meta', { actor: req.user, details: Object.keys(patch).join(', '), scope: 'all' });
  // Sahifani ilova webhook'iga obuna qilish (aks holda xabarlar va Lead Ads kelmaydi)
  let subscribed = null; let subscribeError = null;
  if (cfg.messagingReady && (patch.pageToken || patch.pageId)) {
    try { await subscribePage(cfg); subscribed = true; } catch (e) { subscribeError = e.message; }
  }
  res.json({ ok: true, subscribed, subscribeError });
});

metaSettingsRouter.delete('/:what', async (req, res) => {
  const keys = { messaging: ['pageToken', 'appSecret'], ads: ['adsToken'] }[req.params.what];
  if (!keys) return res.status(400).json({ error: 'Noto‘g‘ri' });
  await saveMetaConfig(Object.fromEntries(keys.map((k) => [k, ''])));
  emit('settings.meta', { actor: req.user, details: `uzildi: ${req.params.what}`, scope: 'all' });
  res.json({ ok: true });
});

const PAGE_FIELDS = 'messages,messaging_postbacks,message_echoes,leadgen';
async function subscribePage(c) {
  await graph(`${c.pageId}/subscribed_apps`, { method: 'POST', params: { subscribed_fields: PAGE_FIELDS } });
}

metaSettingsRouter.post('/subscribe', async (req, res) => {
  const c = await getMetaConfig();
  if (!c.messagingReady) return res.status(400).json({ error: 'Avval sahifa ID va tokenini kiriting' });
  try { await subscribePage(c); res.json({ ok: true }); } catch (e) { res.status(502).json({ error: e.message }); }
});

metaSettingsRouter.post('/test', async (req, res) => {
  const c = await getMetaConfig();
  const out = {};
  if (c.messagingReady) {
    try {
      const p = await graph(c.pageId, { params: { fields: 'name,instagram_business_account{username}' } });
      out.page = p.name;
      if (p.instagram_business_account) out.instagram = `@${p.instagram_business_account.username || p.instagram_business_account.id}`;
    } catch (e) { out.pageError = e.message; }
    try {
      const subs = await graph(`${c.pageId}/subscribed_apps`);
      out.subscribed = (subs.data || []).length > 0;
    } catch { out.subscribed = false; }
  }
  if (c.adsReady) { try { const a = await graph(`act_${c.adAccount}`, { token: c.adsToken, params: { fields: 'name,currency' } }); out.adAccount = `${a.name} (${a.currency})`; } catch (e) { out.adsError = e.message; } }
  res.json(out);
});
