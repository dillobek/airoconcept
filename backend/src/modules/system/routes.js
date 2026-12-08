// Auth, agent tavsiyalari, sayt formasi, Telegram bot uchun endpointlar
import { Router } from 'express';
import { all, get, run, nowIso } from '../../db/index.js';
import { login, loginByTelegram, requireAuth, requireBot, publicUser, hasPerm, isBoss, userPerms, SCOPES } from '../../core/auth.js';
import { bossGenerate, chat as aiChat, opusMode } from '../ai/ai.js';
import { enqueueMontage, ffmpegReady, VIDEO_LIMITS } from '../ai/video.js';
import { sendMessage, webAppKeyboard, setMenuButton, escHtml, verifyInitData, telegramEnabled, getWebappUrl, getClientUrl } from '../../core/telegram.js';
import { upsertClient } from '../crm/clients.js';
import { hashPassword } from '../../core/auth.js';
import { config } from '../../core/config.js';
import { emit, audit, sseHandler } from '../../core/events.js';
import { execute, dismiss, summary } from '../ai/brain.js';
import { SOURCES, taskView, mln } from '../../rules/domain.js';
import { approvePurchase, rejectPurchase } from '../production/purchases.js';
import { recordIncoming } from '../inbox/inbox.js';
import { initLead, logActivity, notifyStaff } from '../crm/sales.js';
import { resolveAttribution } from '../ads/links.js';
import { demoPresence } from '../../rules/metrics.js';

// ---------- Auth ----------
export const authRouter = Router();
authRouter.post('/login', async (req, res) => {
  const r = await login(req.body?.login ?? req.body?.email, req.body?.password);
  if (r.error) return res.status(401).json({ error: r.error });
  emit('auth.login', { actor: r.user, entity: 'user', entityId: r.user.id, scope: 'none' });
  res.json(r);
});
// Telegram WebApp orqali kirish: initData imzosi tekshiriladi, telegram_id bo'yicha xodim topiladi
authRouter.post('/telegram', async (req, res) => {
  if (!telegramEnabled()) return res.status(503).json({ error: 'Telegram orqali kirish sozlanmagan: rahbar Sozlamalar bo‘limida bot tokenini kiritishi kerak' });
  const tgUser = verifyInitData(String(req.body?.initData || ''));
  if (!tgUser?.id) return res.status(401).json({ error: 'Telegram ma’lumoti tasdiqlanmadi. Botni qayta oching.' });
  const r = await loginByTelegram(String(tgUser.id));
  if (r.error) return res.status(403).json({ error: r.error });
  emit('auth.login', { actor: r.user, entity: 'user', entityId: r.user.id, details: 'telegram', scope: 'none' });
  res.json(r);
});
authRouter.get('/me', requireAuth, async (req, res) => res.json(publicUser(req.user)));
// O'z parolini o'zgartirish (joriy parol bilan). Boshqa qurilmalardagi sessiyalar yopiladi.
authRouter.post('/password', requireAuth, async (req, res) => {
  const { current, next } = req.body || {};
  const u = await get('SELECT * FROM users WHERE id = ?', req.user.id);
  if (!u.password_hash) return res.status(400).json({ error: 'Sizda parol yo‘q — Telegram orqali kirasiz. Parolni rahbar beradi.' });
  const bcrypt = (await import('bcryptjs')).default;
  if (!(await bcrypt.compare(String(current || ''), u.password_hash))) return res.status(400).json({ error: 'Joriy parol noto‘g‘ri' });
  if (String(next || '').length < 8) return res.status(400).json({ error: 'Yangi parol kamida 8 belgi bo‘lsin' });
  await run('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', await hashPassword(String(next)), u.id);
  emit('auth.password_changed', { actor: req.user, entity: 'user', entityId: u.id, scope: 'none' });
  const fresh = await get('SELECT * FROM users WHERE id = ?', u.id);
  const jwt = (await import('jsonwebtoken')).default;
  res.json({ ok: true, token: jwt.sign({ sub: fresh.id, v: fresh.token_version }, config.jwtSecret, { expiresIn: config.jwtExpires }) });
});

// ---------- AI agent ----------
export const agentRouter = Router();
agentRouter.use(requireAuth);
agentRouter.get('/suggestions', async (req, res) => {
  const scopes = SCOPES.filter((s) => hasPerm(req.user, s));
  const scope = req.query.scope && scopes.includes(req.query.scope) ? [req.query.scope] : scopes;
  if (!scope.length) return res.json([]);
  res.json((await all(`SELECT id, scope, kind, tone, text, action_label, created_at FROM suggestions WHERE status = 'pending' AND scope IN (${scope.map(() => '?').join(',')}) ORDER BY id`, ...scope)));
});
agentRouter.post('/suggestions/:id/execute', async (req, res) => res.json((await execute(Number(req.params.id), req.user))));
agentRouter.post('/suggestions/:id/dismiss', async (req, res) => { (await dismiss(Number(req.params.id), req.user)); res.json({ ok: true }); });
agentRouter.get('/status', async (req, res) => {
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const actionsToday = (await get(`SELECT COUNT(*) c FROM suggestions WHERE status = 'done' AND resolved_at >= ?`, day.toISOString())).c;
  const pending = (await get(`SELECT COUNT(*) c FROM suggestions WHERE status = 'pending'`)).c;
  const purchases = (await get(`SELECT COUNT(*) c FROM purchase_requests WHERE status = 'pending'`)).c;
  const accessRequests = hasPerm(req.user, 'users') ? Number((await get(`SELECT COUNT(*) c FROM access_requests WHERE status = 'pending'`)).c) : 0;
  const inboxUnread = hasPerm(req.user, 'inbox') ? Number((await get(`SELECT COUNT(*) c FROM conversations WHERE unread > 0`)).c) : 0;
  // Demo (sinov) yozuvlari hisobotlarga aralashmasligi uchun — panel ogohlantirish ko'rsatadi
  const demo = ['dashboard', 'crm', 'erp', 'settings'].some((p) => hasPerm(req.user, p)) ? await demoPresence() : null;
  res.json({ actionsToday: Number(actionsToday), pending: Number(pending), purchasesPending: Number(purchases), accessRequests, inboxUnread, demo });
});
agentRouter.get('/audit', async (req, res) => {
  if (!hasPerm(req.user, 'users')) return res.status(403).json({ error: 'Faqat rahbar uchun' });
  res.json((await all('SELECT * FROM audit_log ORDER BY id DESC LIMIT 100')));
});

// ---------- Real vaqt (SSE) ----------
export const eventsRouter = Router();
eventsRouter.get('/', requireAuth, sseHandler);

// ---------- Sayt formasi (ochiq) ----------
export const publicRouter = Router();
const hits = new Map(); // oddiy rate-limit: IP bo'yicha daqiqada 5 ta
// Landing sahifalar (boshqa domen, masalan test.uz) /t.js orqali yuboradi — shuning uchun CORS ochiq (cookie'siz)
publicRouter.use('/leads', (req, res, next) => {
  res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' });
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
publicRouter.post('/leads', async (req, res) => {
  const ip = req.ip;
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  if (list.length >= 5) return res.status(429).json({ error: 'Juda ko‘p so‘rov, birozdan keyin urinib ko‘ring' });
  hits.set(ip, [...list, now]);
  if (hits.size > 5000) hits.clear();

  const b = req.body || {};
  const name = String(b.name || '').trim().slice(0, 80);
  const phone = String(b.phone || '').trim().slice(0, 30);
  const item = String(b.item || '').trim().slice(0, 200) || 'Saytdan so‘rov';
  const digits = phone.replace(/\D/g, '');
  if (!name || digits.length < 9) return res.status(400).json({ error: 'Ism va telefon raqamini to‘g‘ri kiriting' });
  const at = await resolveAttribution(b.attr || {});
  const page = b.page ? String(b.page).slice(0, 300) : null;
  const via = at.link ? `«${at.link.name}» havolasi` : page ? (() => { try { return new URL(page).hostname; } catch { return 'sayt'; } })() : 'sayt';

  // Takroriy so'rov: shu raqamli ochiq lid bo'lsa — yangisini ochmaymiz, mavjudiga yozib qo'yamiz
  const dup = await get(`SELECT id, name, manager_id FROM leads WHERE stage NOT IN ('won','lost') AND right(regexp_replace(COALESCE(phone,''), '\D', '', 'g'), 9) = ? ORDER BY id DESC LIMIT 1`, digits.slice(-9));
  if (dup) {
    await logActivity(dup.id, null, 'system', { text: `Qayta so‘rov (${via}): ${item}` });
    await run(`UPDATE leads SET temp = 'hot', updated_at = ?, ad_link_id = COALESCE(ad_link_id, ?), utm = COALESCE(utm, ?) WHERE id = ?`, new Date().toISOString(), at.adLinkId, at.utm, dup.id);
    if (dup.manager_id) void notifyStaff(dup.manager_id, `🔁 <b>Qayta so‘rov</b>: ${escHtml(dup.name)} · ${escHtml(phone)}\n${escHtml(item)}`, { text: '📞 Lidni ochish', route: `crm?lead=${dup.id}` });
    emit('lead.updated', { actor: { id: null, name: 'Sayt' }, entity: 'lead', entityId: dup.id, details: 'qayta so‘rov', scope: 'crm' });
    return res.status(200).json({ ok: true });
  }
  const source = at.source || (SOURCES.includes(b.source) ? b.source : 'Sayt');
  const id = (await run(`INSERT INTO leads (name, phone, item, source, temp, stage, ad_link_id, campaign_id, utm, note) VALUES (?,?,?,?, 'warm', 'new', ?,?,?,?)`,
    name, phone, item, source, at.adLinkId, at.campaignId, at.utm, page ? `Sahifa: ${page}` : null)).id;
  await initLead(id, `Saytdan so‘rov (${via}): ${item}`);
  emit('lead.created', { actor: { id: null, name: 'Sayt' }, entity: 'lead', entityId: id, details: name, scope: 'crm', message: `Saytdan yangi lid: ${name}${at.link ? ` (${at.link.name})` : ''}` });
  res.status(201).json({ ok: true });
});

// ---------- Telegram bot ----------
export const botRouter = Router();
botRouter.use(requireBot);

/** Kirish so'rovini rahbarlarga (Xodimlar ruxsati borlarga) Telegram orqali bildirish */
async function notifyAdmins(text) {
  const admins = (await all(`SELECT * FROM users WHERE active = 1 AND telegram_id IS NOT NULL`)).filter((u) => hasPerm(u, 'users'));
  for (const a of admins) await sendMessage(a.telegram_id, text, webAppKeyboard('👥 Xodimlar bo‘limini ochish', 'xodimlar'));
}

/**
 * /start: kimligini aniqlash.
 *  - bog'langan xodim -> 'linked' (xodimlar paneli)
 *  - mode='staff' (t.me/bot?start=xodim havolasi) -> xodimlik uchun kirish so'rovi
 *  - qolgan hamma -> 'client' (mijozlar ilovasi)
 * Javob: { status: 'linked'|'inactive'|'pending'|'rejected'|'client', ... }
 */
botRouter.post('/start', async (req, res) => {
  const b = req.body || {};
  const tg = String(b.telegramId || '');
  if (!/^\d{3,20}$/.test(tg)) return res.status(400).json({ error: 'telegramId noto‘g‘ri' });
  const u = await get('SELECT * FROM users WHERE telegram_id = ?', tg);
  if (u && u.active) {
    await setMenuButton(tg);
    return res.json({ status: 'linked', webappUrl: getWebappUrl(), user: { name: u.name, title: u.title, canApprove: hasPerm(u, 'purchases.approve'), hasTasks: hasPerm(u, 'tasks'), isBoss: isBoss(u), isOwner: u.role === 'owner' } });
  }
  if (u && !u.active) return res.json({ status: 'inactive' });

  const last = await get(`SELECT * FROM access_requests WHERE telegram_id = ? ORDER BY id DESC LIMIT 1`, tg);
  if (last?.status === 'pending') return res.json({ status: 'pending', isNew: false });

  // Oddiy /start — mijoz
  if (b.mode !== 'staff') {
    const client = await upsertClient({ telegramId: tg, name: [b.firstName, b.lastName].filter(Boolean).join(' '), username: b.username });
    // Telegram Ads: t.me/<bot>?start=ad_<kod> — mijoz qaysi reklamadan kelgani yoziladi (birinchi tegish)
    const adCode = /^ad_([a-z0-9_]{1,40})$/.exec(String(b.mode || ''))?.[1];
    const lnCode = /^ln([a-z0-9]{4,12})$/.exec(adCode || '')?.[1];
    if (lnCode) {
      // Reklama havolasi (/r/<kod>) Telegram botga yo'naltirgan
      const link = await get('SELECT id, campaign_id FROM ad_links WHERE code = ?', lnCode);
      if (link && !client.ad_link_id && !client.campaign_id) await run('UPDATE clients SET ad_link_id = ?, campaign_id = COALESCE(campaign_id, ?) WHERE id = ?', link.id, link.campaign_id, client.id);
    } else if (adCode && !client.campaign_id) {
      const camp = await get(`SELECT id, name FROM ad_campaigns WHERE platform = 'telegram' AND code = ?`, adCode);
      if (camp) {
        await run('UPDATE clients SET campaign_id = ? WHERE id = ?', camp.id, client.id);
        await run(`UPDATE ad_campaigns SET clicks = clicks + 1 WHERE id = ?`, camp.id);
        emit('ads.click', { actor: { name: 'Telegram' }, entity: 'campaign', entityId: camp.id, details: tg, scope: 'ads' });
      }
    }
    return res.json({ status: 'client', clientUrl: getClientUrl(), phoneVerified: !!client.phone_verified });
  }
  if (last?.status === 'rejected' && Date.now() - new Date(last.decided_at).getTime() < 24 * 3600 * 1000) return res.json({ status: 'rejected' });

  const clip = (v, n) => (v ? String(v).slice(0, n) : null);
  const { id } = await run(`INSERT INTO access_requests (telegram_id, first_name, last_name, username) VALUES (?,?,?,?)`,
    tg, clip(b.firstName, 64), clip(b.lastName, 64), clip(b.username, 64));
  const name = [b.firstName, b.lastName].filter(Boolean).join(' ') || 'Noma’lum';
  emit('access.requested', { actor: { id: null, name: 'Telegram' }, entity: 'access_request', entityId: id, details: name, scope: 'users', message: `Yangi kirish so‘rovi: ${name}` });
  await notifyAdmins(`🔔 <b>Yangi kirish so‘rovi</b>\n${escHtml(name)}${b.username ? ` (@${escHtml(b.username)})` : ''}\n\nRuxsat berish uchun Xodimlar bo‘limini oching.`);
  res.json({ status: 'pending', isNew: true });
});

// Mijozning botga yozgan oddiy matni — Yozishmalarga saqlanadi (xodimlar va maxfiy dialoglar bu yerga kelmaydi)
botRouter.post('/message', async (req, res) => {
  const b = req.body || {};
  const tg = String(b.telegramId || '');
  if (!/^\d{3,20}$/.test(tg) || !String(b.text || '').trim()) return res.status(400).json({ error: 'Noto‘g‘ri so‘rov' });
  if (await get('SELECT id FROM users WHERE telegram_id = ?', tg)) return res.json({ ok: true, skipped: 'staff' });
  const client = await upsertClient({ telegramId: tg, name: [b.firstName, b.lastName].filter(Boolean).join(' '), username: b.username });
  const r = await recordIncoming({
    channel: 'telegram', externalId: tg, name: client.name, username: client.username,
    text: String(b.text).slice(0, 4000), mid: b.messageId ? `tgin:${tg}:${b.messageId}` : null, campaignId: client.campaign_id || null, adLinkId: client.ad_link_id || null,
  });
  if (r?.conversationId) {
    const conv = await get('SELECT lead_id FROM conversations WHERE id = ?', r.conversationId);
    if (conv?.lead_id) await run('UPDATE leads SET client_id = COALESCE(client_id, ?) WHERE id = ?', client.id, conv.lead_id);
  }
  res.json({ ok: true });
});

// Xodim so'rovga telefon raqamini qo'shadi (rahbar tanishi oson bo'lsin)
botRouter.post('/contact', async (req, res) => {
  const tg = String(req.body?.telegramId || '');
  const phone = String(req.body?.phone || '').replace(/[^\d+]/g, '').slice(0, 20);
  const normalized = phone.startsWith('+') ? phone : `+${phone}`;
  const r = await get(`SELECT id FROM access_requests WHERE telegram_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1`, tg);
  if (!r) {
    // mijoz raqamini yubordi — profiliga yoziladi (buyurtmalari raqam orqali topiladi)
    const c = await get('SELECT id FROM clients WHERE telegram_id = ?', tg);
    if (!c) return res.status(404).json({ error: '/start bosing.' });
    await run('UPDATE clients SET phone = ?, phone_verified = 1 WHERE id = ?', normalized, c.id);
    return res.json({ ok: true, client: true });
  }
  await run('UPDATE access_requests SET phone = ? WHERE id = ?', normalized, r.id);
  emit('access.updated', { actor: { id: null, name: 'Telegram' }, entity: 'access_request', entityId: r.id, scope: 'users' });
  res.json({ ok: true });
});

const byTg = async (req, res) => {
  const u = (await get('SELECT * FROM users WHERE telegram_id = ? AND active = 1', String(req.params.tg || req.body?.telegramId || '')));
  if (!u) { res.status(404).json({ error: 'Sizga hali ruxsat berilmagan. /start bosing va rahbar tasdiqlashini kuting.' }); return null; }
  return u;
};

// Xodim login va/yoki parolini bot orqali o'zgartiradi (Telegram ID — tasdiqlangan shaxs)
const LOGIN_RE = /^[a-z0-9._@+-]{3,60}$/;
botRouter.get('/:tg/credentials', async (req, res) => {
  const u = (await byTg(req, res)); if (!u) return;
  res.json({ login: u.email, hasPassword: !!u.password_hash });
});
botRouter.post('/:tg/credentials', async (req, res) => {
  const u = (await byTg(req, res)); if (!u) return;
  const b = req.body || {};
  const login = b.login !== undefined && b.login !== null ? String(b.login).trim().toLowerCase() : null;
  const password = b.password !== undefined && b.password !== null ? String(b.password) : null;
  if (!login && !password) return res.status(400).json({ error: 'O‘zgartirish yo‘q' });
  if (login !== null) {
    if (!LOGIN_RE.test(login)) return res.status(400).json({ error: 'Login 3–60 belgi: lotin harflari, raqam, nuqta, @, -, _' });
    if (await get('SELECT id FROM users WHERE lower(email) = ? AND id != ?', login, u.id)) return res.status(400).json({ error: 'Bu login band, boshqasini tanlang' });
  }
  if (password !== null) {
    if (password.length < 6) return res.status(400).json({ error: 'Parol kamida 6 ta belgi bo‘lsin' });
    if (password.length > 128) return res.status(400).json({ error: 'Parol juda uzun' });
  }
  if (!u.email && !login) return res.status(400).json({ error: 'Avval login tanlang' });
  if (!u.password_hash && !password) return res.status(400).json({ error: 'Parol ham kiriting' });
  await run(`UPDATE users SET email = COALESCE(?, email), password_hash = COALESCE(?, password_hash), token_version = token_version + ? WHERE id = ?`,
    login, password ? hashPassword(password) : null, password ? 1 : 0, u.id);
  emit('user.credentials_self', { actor: u, entity: 'user', entityId: u.id, details: `${login ? 'login' : ''}${login && password ? '+' : ''}${password ? 'parol' : ''} (Telegram)`, scope: 'users' });
  const fresh = await get('SELECT email FROM users WHERE id = ?', u.id);
  res.json({ ok: true, login: fresh.email, passwordChanged: !!password });
});

botRouter.get('/:tg/tasks', async (req, res) => {
  const u = (await byTg(req, res)); if (!u) return;
  const tasks = (await all(`SELECT t.*, o.number AS order_number, o.client_name FROM tasks t LEFT JOIN orders o ON o.id = t.order_id
    WHERE t.assignee_id = ? AND t.done = 0 ORDER BY t.due_at LIMIT 15`, u.id)).map(taskView);
  res.json({ user: { name: u.name, role: u.role }, tasks });
});

botRouter.post('/:tg/tasks/:id/done', async (req, res) => {
  const u = (await byTg(req, res)); if (!u) return;
  const t = (await get('SELECT * FROM tasks WHERE id = ? AND assignee_id = ?', req.params.id, u.id));
  if (!t) return res.status(404).json({ error: 'Vazifa topilmadi' });
  (await run('UPDATE tasks SET done = 1, done_at = ? WHERE id = ?', nowIso(), t.id));
  emit('task.done', { actor: u, entity: 'task', entityId: t.id, details: `${t.title} (Telegram)`, scope: 'coord', message: `${u.name}: «${t.title}» bajarildi` });
  res.json({ ok: true });
});

// Rahbar uchun: kunlik hisobot va tasdiq kutayotgan xaridlar
botRouter.get('/:tg/owner', async (req, res) => {
  const u = (await byTg(req, res)); if (!u) return;
  if (!hasPerm(u, 'purchases.approve')) return res.status(403).json({ error: 'Faqat rahbar uchun' });
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const income = Number((await get(`SELECT COALESCE(SUM(amount),0) s FROM transactions WHERE date >= ? AND amount > 0 AND category = 'sotuv'`, day.toISOString())).s);
  const expense = -Number((await get(`SELECT COALESCE(SUM(amount),0) s FROM transactions WHERE date >= ? AND amount < 0`, day.toISOString())).s);
  const leads = Number((await get(`SELECT COUNT(*) c FROM leads WHERE created_at >= ?`, day.toISOString())).c);
  res.json({
    report: `📊 Bugun: ${leads} ta yangi lid, kirim ${mln(income)}, chiqim ${mln(expense)} so‘m.\n🧭 ${(await summary()).text}`,
    purchases: (await all(`SELECT id, title, text, sum FROM purchase_requests WHERE status = 'pending'`)),
  });
});

// ---------- Rahbar / super admin: AI agentni bot orqali boshqarish ----------
const byBoss = async (req, res) => {
  const u = await byTg(req, res); if (!u) return null;
  if (!isBoss(u)) { res.status(403).json({ error: 'Bu bo‘lim faqat rahbar va super adminlar uchun' }); return null; }
  return u;
};

botRouter.get('/:tg/boss', async (req, res) => {
  const u = await byBoss(req, res); if (!u) return;
  res.json({ name: u.name, isOwner: u.role === 'owner' });
});

// kind: scenario | video | ideas | report | meta
botRouter.post('/:tg/boss/ai/:kind', async (req, res) => {
  const u = await byBoss(req, res); if (!u) return;
  const kind = req.params.kind;
  const text = await bossGenerate(kind, req.body?.topic);
  audit(u, 'ai.bot', 'ai', null, `${kind} (Telegram)`); // faqat o'qish — agentni uyg'otish shart emas
  res.json({ text });
});

// Video montaj: kliplar (Telegram file_id) → Claude Opus 5.5 reja tuzadi → ffmpeg yig'adi → video chatga keladi
botRouter.post('/:tg/boss/video', async (req, res) => {
  const u = await byBoss(req, res); if (!u) return;
  const clips = (Array.isArray(req.body?.clips) ? req.body.clips : [])
    .filter((c) => typeof c?.fileId === 'string' && /^[\w-]{10,200}$/.test(c.fileId))
    .slice(0, VIDEO_LIMITS.maxClips);
  if (!clips.length) return res.status(400).json({ error: 'Avval kamida bitta video klip yuboring' });
  if (!(await opusMode())) return res.status(400).json({ error: 'Claude ulanmagan: Adminka → Sozlamalar → AI ulanishlarida Claude API kaliti (yoki Claude obunasi) kerak' });
  if (!(await ffmpegReady())) return res.status(503).json({ error: 'Serverda ffmpeg o‘rnatilmagan. Administrator: apt install ffmpeg fonts-dejavu-core' });
  const { position } = enqueueMontage({ chatId: u.telegram_id, clips, topic: String(req.body?.topic || '').slice(0, 500) });
  audit(u, 'ai.video', 'ai', null, `${clips.length} ta klip (Telegram)`);
  res.json({ ok: true, position });
});

// Erkin suhbat: AI agent bilan (vositalar va takliflar bilan, xuddi adminkadagidek)
botRouter.post('/:tg/boss/chat', async (req, res) => {
  const u = await byBoss(req, res); if (!u) return;
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Xabar bo‘sh' });
  const r = await aiChat(u, text);
  res.json({ reply: r.reply, proposals: r.proposals.filter((p) => p.status === 'pending').map((p) => ({ id: p.id, text: p.text, label: p.action_label })) });
});

botRouter.post('/:tg/boss/proposals/:id/:decision', async (req, res) => {
  const u = await byBoss(req, res); if (!u) return;
  const id = Number(req.params.id);
  if (req.params.decision === 'approve') {
    const r = await execute(id, u);
    return res.json({ ok: true, message: r?.message || 'Bajarildi' });
  }
  await dismiss(id, u);
  res.json({ ok: true, message: 'Bekor qilindi' });
});

// Super adminlar ro'yxati: faqat rahbar qo'sha oladi va olib tashlay oladi
const staffView = (x) => ({ id: x.id, name: x.name, title: x.title, isOwner: x.role === 'owner', isSuper: x.role === 'owner' || userPerms(x).includes('superadmin'), telegram: !!x.telegram_id });

botRouter.get('/:tg/superadmins', async (req, res) => {
  const u = await byBoss(req, res); if (!u) return;
  const staff = (await all(`SELECT * FROM users WHERE active = 1 AND role != 'agent' ORDER BY CASE role WHEN 'owner' THEN 0 ELSE 1 END, name`)).map(staffView);
  res.json({ canManage: u.role === 'owner', staff });
});

botRouter.post('/:tg/superadmins/:id', async (req, res) => {
  const u = await byBoss(req, res); if (!u) return;
  if (u.role !== 'owner') return res.status(403).json({ error: 'Super adminni faqat rahbar qo‘sha oladi' });
  const x = await get(`SELECT * FROM users WHERE id = ? AND active = 1 AND role != 'agent'`, req.params.id);
  if (!x) return res.status(404).json({ error: 'Xodim topilmadi' });
  if (x.role === 'owner') return res.status(400).json({ error: 'Rahbar doim super admin' });
  const on = !!req.body?.on;
  const perms = new Set(userPerms(x));
  if (on) perms.add('superadmin'); else perms.delete('superadmin');
  await run('UPDATE users SET permissions = ? WHERE id = ?', JSON.stringify([...perms]), x.id);
  emit('user.updated', { actor: u, entity: 'user', entityId: x.id, details: `${x.name}: super admin ${on ? 'qo‘shildi' : 'olib tashlandi'} (Telegram)`, scope: 'users' });
  if (x.telegram_id) {
    await sendMessage(x.telegram_id, on
      ? '👑 Sizga <b>super admin</b> huquqi berildi. Botda /start bosing — AI boshqaruv menyusi ochiladi.'
      : 'ℹ️ Super admin huquqingiz olib tashlandi.');
  }
  res.json({ ok: true, staff: staffView(await get('SELECT * FROM users WHERE id = ?', x.id)) });
});

botRouter.post('/:tg/purchases/:id/:decision', async (req, res) => {
  const u = (await byTg(req, res)); if (!u) return;
  if (!hasPerm(u, 'purchases.approve')) return res.status(403).json({ error: 'Xaridni tasdiqlashga ruxsatingiz yo‘q' });
  const ok = req.params.decision === 'approve' ? (await approvePurchase(Number(req.params.id), u)) : (await rejectPurchase(Number(req.params.id), u));
  if (!ok) return res.status(404).json({ error: 'So‘rov topilmadi yoki hal qilingan' });
  res.json({ ok: true });
});
