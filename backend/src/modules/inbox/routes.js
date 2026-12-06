// Meta webhook (Instagram, Messenger, Lead Ads) + Yozishmalar API + Reklama API
import { Router } from 'express';
import express from 'express';
import crypto from 'node:crypto';
import { all, get, run, nowIso } from '../../db/index.js';
import { requireSection, requirePerm } from '../../core/auth.js';
import { emit, broadcast } from '../../core/events.js';
import { getMetaConfig, saveMetaConfig, verifySignature, fetchLeadgen, campaignByExternal, graph } from './graph.js';
import { recordIncoming, recordLeadgen, sendReply, getRules, saveRules, CHANNELS } from './inbox.js';
import { telegramState } from '../../core/telegram.js';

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
    const { inboxReply } = await import('../ai/ai.js');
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
