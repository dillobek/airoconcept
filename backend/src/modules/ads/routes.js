// Reklama bo'limi: Meta Ads va Telegram Ads kampaniyalari, reklama havolalari (UTM + qisqa redirect)
import { Router } from 'express';
import crypto from 'node:crypto';
import { all, get, run } from '../../db/index.js';
import { requireSection, requirePerm, hasPerm } from '../../core/auth.js';
import { emit } from '../../core/events.js';
import { telegramState } from '../../core/telegram.js';
import { getMetaConfig, syncCampaigns, setCampaignStatus } from '../inbox/graph.js';
import { attributionSql } from '../../rules/metrics.js';
import { leadView } from '../../rules/domain.js';
import { CHANNELS, newCode, normalizeTarget, isTelegramTarget, shortBase, linkStatsSql, linkView, clicksDaily } from './links.js';

const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Server xatosi' }); if (!e.status) console.error('[ads]', e); }
};
const LEAD_SQL = `SELECT l.*, u.name AS manager_name FROM leads l LEFT JOIN users u ON u.id = l.manager_id`;

export const adsRouter = Router();
adsRouter.use(requireSection('ads'));

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);

async function campaignsWithResults(platform) {
  const rows = await all(`SELECT a.*, ${attributionSql('l.campaign_id = a.id')}
    FROM ad_campaigns a WHERE a.platform = ? ORDER BY CASE a.status WHEN 'ACTIVE' THEN 0 ELSE 1 END, a.spend DESC, a.id DESC`, platform);
  return rows.map((a) => {
    const leads = Number(a.leads);
    const spend = Number(a.spend);
    const allLeads = Math.max(leads, Number(a.platform_leads));
    return {
      ...a, leads, contracts: Number(a.contracts), won: Number(a.won), revenue: Number(a.revenue), spend,
      impressions: Number(a.impressions), clicks: Number(a.clicks), daily_budget: Number(a.daily_budget),
      ctr: a.impressions > 0 ? Math.round((a.clicks / a.impressions) * 1000) / 10 : null,
      cpl: allLeads ? Math.round(spend / allLeads) : null,
      roi: spend ? Math.round(((Number(a.revenue) - spend) / spend) * 100) : null,
    };
  });
}

adsRouter.get('/', async (req, res) => {
  const [meta, telegram, cfg] = await Promise.all([campaignsWithResults('meta'), campaignsWithResults('telegram'), getMetaConfig()]);
  const tot = (list) => list.reduce((a, c) => ({ spend: a.spend + c.spend, leads: a.leads + Math.max(c.leads, c.platform_leads), contracts: a.contracts + c.contracts, won: a.won + c.won, revenue: a.revenue + c.revenue }), { spend: 0, leads: 0, contracts: 0, won: 0, revenue: 0 });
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

// ===================================================================== Reklama havolalari (UTM + qisqa redirect)
const utmSlug = (v, n = 80) => String(v || '').trim().toLowerCase().replace(/['‘’`ʻʼ]/g, '').replace(/[^a-z0-9а-яё]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, n) || null;

adsRouter.get('/links', wrap(async (req, res) => {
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

adsRouter.get('/links/:id', wrap(async (req, res) => {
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
  out.utm_source = utmSlug(b.utmSource ?? cur.utm_source ?? def.utm_source, 60) || def.utm_source;
  out.utm_medium = utmSlug(b.utmMedium ?? cur.utm_medium ?? def.utm_medium, 60) || def.utm_medium;
  out.utm_campaign = b.campaign !== undefined ? utmSlug(b.campaign) : cur.utm_campaign ?? null;
  out.utm_content = b.content !== undefined ? utmSlug(b.content) : cur.utm_content ?? null;
  out.utm_term = b.term !== undefined ? utmSlug(b.term) : cur.utm_term ?? null;
  if (b.campaignId !== undefined) out.campaign_id = Number(b.campaignId) || null;
  if (b.spend !== undefined) out.spend = Math.max(0, Math.round(Number(String(b.spend).replace(/\s/g, '')) || 0));
  if (b.name !== undefined) out.name = String(b.name || '').trim().slice(0, 120) || null;
  if (b.active !== undefined) out.active = b.active ? 1 : 0;
  return out;
}

adsRouter.post('/links', wrap(async (req, res) => {
  const b = req.body || {};
  const f = linkFields({ ...b, url: b.url ?? '' });
  if (f.campaign_id && !(await get('SELECT 1 FROM ad_campaigns WHERE id = ?', f.campaign_id))) f.campaign_id = null;
  const name = f.name || [CHANNELS[f.channel].label, b.campaign || b.content || f.domain].filter(Boolean).join(' · ');
  const code = await newCode();
  const { id } = await run(`INSERT INTO ad_links (code, name, target_url, domain, channel, utm_source, utm_medium, utm_campaign, utm_content, utm_term, campaign_id, spend, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, code, name.slice(0, 120), f.target_url, f.domain, f.channel, f.utm_source, f.utm_medium, f.utm_campaign, f.utm_content, f.utm_term, f.campaign_id ?? null, f.spend ?? 0, req.user.id);
  emit('ads.link', { actor: req.user, entity: 'ad_link', entityId: id, details: `${name} → ${f.domain}`, scope: 'ads' });
  res.status(201).json(linkView(await get(`${linkStatsSql} WHERE a.id = ?`, id), await shortBase(req)));
}));

adsRouter.patch('/links/:id', wrap(async (req, res) => {
  const cur = await get('SELECT * FROM ad_links WHERE id = ?', req.params.id);
  if (!cur) return res.status(404).json({ error: 'Havola topilmadi' });
  const f = linkFields(req.body || {}, cur);
  if (f.name === null) delete f.name;
  const cols = Object.keys(f);
  await run(`UPDATE ad_links SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => f[c]), cur.id);
  emit('ads.link', { actor: req.user, entity: 'ad_link', entityId: cur.id, details: `tahrir: ${cols.join(',')}`, scope: 'ads' });
  res.json(linkView(await get(`${linkStatsSql} WHERE a.id = ?`, cur.id), await shortBase(req)));
}));

adsRouter.delete('/links/:id', wrap(async (req, res) => {
  const cur = await get('SELECT * FROM ad_links WHERE id = ?', req.params.id);
  if (!cur) return res.status(404).json({ error: 'Havola topilmadi' });
  const used = Number((await get('SELECT COUNT(*) c FROM leads WHERE ad_link_id = ?', cur.id)).c);
  if (used) {
    await run('UPDATE ad_links SET active = 0 WHERE id = ?', cur.id); // lidlar statistikasi saqlanib qoladi
    return res.json({ ok: true, archived: true });
  }
  await run('DELETE FROM ad_links WHERE id = ?', cur.id);
  emit('ads.link', { actor: req.user, entity: 'ad_link', entityId: cur.id, details: `o‘chirildi: ${cur.name}`, scope: 'ads' });
  res.json({ ok: true });
}));

adsRouter.put('/links-settings', wrap(async (req, res) => {
  if (!hasPerm(req.user, 'settings')) return res.status(403).json({ error: 'Ruxsat yo‘q' });
  const v = String(req.body?.shortBase || '').trim().replace(/\/$/, '');
  if (v && !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(v)) return res.status(400).json({ error: 'Faqat https://domen ko‘rinishida (yo‘lsiz), masalan https://go.airoconcept.uz' });
  if (v) await run(`INSERT INTO settings (key, value) VALUES ('ad_short_base', ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, v);
  else await run(`DELETE FROM settings WHERE key = 'ad_short_base'`);
  res.json({ shortBase: await shortBase(req) });
}));

