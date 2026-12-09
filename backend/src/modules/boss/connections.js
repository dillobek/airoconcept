// Rahbar botiga ulanishlar: kim ulangan, kim so'rov yuborgan, kim bloklangan — dashboarddan boshqarish.
// Blok ikki xil: (1) rahbar qo'lda bloklaydi (24 soat / 7 kun / muddatsiz) — tg_blocks jadvali;
// (2) so'rov rad etilganda avtomatik 24 soatlik blok — rahbar uni erta ochishi mumkin (unblocked_at).
// O'zgartirish amallari faqat rahbar (owner) uchun; ko'rish — rahbar va super adminlar.
import { Router } from 'express';
import { all, get, run, nowIso } from '../../db/index.js';
import { ROLES, isBoss, userPerms } from '../../core/auth.js';
import { emit, broadcast } from '../../core/events.js';
import * as S from './service.js';

const err = S.err;
const DAY = 24 * 3600 * 1000;
const DURATIONS = { '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY, forever: null };

const fullName = (r) => [r?.first_name, r?.last_name].filter(Boolean).join(' ') || null;
const ownerOnly = (actor) => { if (actor?.role !== 'owner') throw err('Rahbar botiga ulanishlarni faqat rahbar boshqaradi', 403); };

/** Telegram ID bloklanganmi: { blocked, manual, until (ISO | null = muddatsiz), reason } */
export async function blockInfo(tgId, bot = 'boss') {
  const tg = String(tgId);
  const b = await get('SELECT * FROM tg_blocks WHERE telegram_id = ? AND bot = ?', tg, bot);
  if (b && (!b.until || b.until > nowIso())) return { blocked: true, manual: true, until: b.until, reason: b.reason || '' };
  if (bot === 'boss') {
    const last = await get(`SELECT * FROM access_requests WHERE telegram_id = ? AND kind = 'boss' ORDER BY id DESC LIMIT 1`, tg);
    if (last?.status === 'rejected' && last.decided_at && !last.unblocked_at) {
      const until = new Date(new Date(last.decided_at).getTime() + DAY);
      if (until > new Date()) return { blocked: true, manual: false, until: until.toISOString(), reason: 'So‘rov rad etilgan' };
    }
  }
  return { blocked: false };
}

/** Odamga ko'rinadigan muddat matni */
export const untilText = (until) => (until ? `${new Date(until).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} gacha` : 'muddatsiz');

/** Dashboard uchun to'liq ro'yxat */
export async function listConnections(actor) {
  await run('DELETE FROM tg_blocks WHERE until IS NOT NULL AND until <= ?', nowIso()); // muddati o'tganlar
  const lastReq = await all(`SELECT DISTINCT ON (telegram_id) telegram_id, first_name, last_name, username, status, decided_at, unblocked_at, created_at
    FROM access_requests WHERE kind = 'boss' ORDER BY telegram_id, id DESC`);
  const reqByTg = new Map(lastReq.map((r) => [r.telegram_id, r]));
  const blocks = await all(`SELECT * FROM tg_blocks WHERE bot = 'boss'`);
  const blockByTg = new Map(blocks.map((b) => [b.telegram_id, b]));

  const users = (await all(`SELECT * FROM users WHERE telegram_id IS NOT NULL AND role != 'agent' ORDER BY active DESC, name`))
    .filter((u) => u.role === 'owner' || userPerms(u).includes('superadmin'));
  const connected = [];
  for (const u of users) {
    const r = reqByTg.get(u.telegram_id);
    connected.push({
      id: u.id, name: u.name, role: u.role, roleName: ROLES[u.role] || u.role, title: u.title || '', phone: u.phone || '',
      botCredentials: userPerms(u).includes('boss.credentials'), active: !!u.active, isOwner: u.role === 'owner', isSelf: u.id === actor.id,
      telegramId: u.telegram_id, username: r?.username || null, lastLoginAt: u.last_login_at || null,
      connectedAt: r?.status === 'approved' ? r.decided_at : null,
      block: await blockInfo(u.telegram_id),
    });
  }
  const connectedTg = new Set(users.map((u) => u.telegram_id));

  const pending = (await all(`SELECT * FROM access_requests WHERE kind = 'boss' AND status = 'pending' ORDER BY id DESC`))
    .map((r) => ({ id: r.id, telegramId: r.telegram_id, name: fullName(r) || 'Noma’lum', username: r.username, createdAt: r.created_at }));

  // Bloklanganlar (ulanmaganlar): qo'lda bloklangan + rad etilgandan keyingi 24 soat
  const blocked = [];
  for (const b of blocks) {
    if (connectedTg.has(b.telegram_id)) continue;
    const r = reqByTg.get(b.telegram_id);
    blocked.push({ telegramId: b.telegram_id, name: b.name || fullName(r) || 'Noma’lum', username: r?.username || null, manual: true, until: b.until, reason: b.reason || '', since: b.created_at });
  }
  for (const r of lastReq) {
    if (blockByTg.has(r.telegram_id) || connectedTg.has(r.telegram_id)) continue;
    const info = await blockInfo(r.telegram_id);
    if (info.blocked) blocked.push({ telegramId: r.telegram_id, name: fullName(r) || 'Noma’lum', username: r.username, manual: false, until: info.until, reason: info.reason, since: r.decided_at });
  }

  // So'rovni mavjud xodimga bog'lash uchun
  const staff = (await all(`SELECT id, name, role FROM users WHERE active = 1 AND role != 'agent' ORDER BY name`))
    .map((u) => ({ id: u.id, name: u.name, roleName: ROLES[u.role] || u.role }));
  const roles = Object.fromEntries(Object.entries(ROLES).filter(([k]) => k !== 'agent'));
  return { canManage: actor.role === 'owner', connected, pending, blocked, staff, roles };
}

/** Bloklash: duration — '24h' | '7d' | '30d' | 'forever' */
export async function blockTg(actor, tgId, { duration = '24h', reason = '' } = {}) {
  ownerOnly(actor);
  const tg = String(tgId || '').trim();
  if (!/^\d{3,20}$/.test(tg)) throw err('Telegram ID noto‘g‘ri');
  if (!(duration in DURATIONS)) throw err('Blok muddati noto‘g‘ri');
  if (actor.telegram_id && String(actor.telegram_id) === tg) throw err('O‘zingizni bloklay olmaysiz');
  const u = await get('SELECT * FROM users WHERE telegram_id = ?', tg);
  if (u?.role === 'owner') throw err('Rahbarni bloklab bo‘lmaydi');
  const ms = DURATIONS[duration];
  const until = ms ? new Date(Date.now() + ms).toISOString() : null;
  const r = await get(`SELECT * FROM access_requests WHERE telegram_id = ? AND kind = 'boss' ORDER BY id DESC LIMIT 1`, tg);
  const name = u?.name || fullName(r) || null;
  await run(`INSERT INTO tg_blocks (telegram_id, bot, until, reason, name, created_by, created_at) VALUES (?, 'boss', ?, ?, ?, ?, ?)
    ON CONFLICT (telegram_id, bot) DO UPDATE SET until = EXCLUDED.until, reason = EXCLUDED.reason, name = EXCLUDED.name, created_by = EXCLUDED.created_by, created_at = EXCLUDED.created_at`,
  tg, until, String(reason || '').slice(0, 200) || null, name, actor.id, nowIso());
  // kutayotgan so'rovi bo'lsa — rad etiladi
  await run(`UPDATE access_requests SET status = 'rejected', decided_by = ?, decided_at = ? WHERE telegram_id = ? AND kind = 'boss' AND status = 'pending'`, actor.id, nowIso(), tg);
  const { sendBossMessage } = await import('../../core/telegram.js');
  await sendBossMessage(tg, `⛔ Rahbar botidan foydalanish bloklandi (${untilText(until)}).`).catch(() => {});
  emit('access.blocked', { actor, entity: 'telegram', details: `${name || tg} — rahbar boti, ${untilText(until)}`, scope: 'users' });
  broadcast('boss-connections', {});
  return { until };
}

/** Blokdan chiqarish (qo'lda qo'yilgan blok ham, rad etilgandan keyingi 24 soat ham) */
export async function unblockTg(actor, tgId) {
  ownerOnly(actor);
  const tg = String(tgId || '').trim();
  await run(`DELETE FROM tg_blocks WHERE telegram_id = ? AND bot = 'boss'`, tg);
  await run(`UPDATE access_requests SET unblocked_at = ? WHERE telegram_id = ? AND kind = 'boss' AND status = 'rejected' AND unblocked_at IS NULL`, nowIso(), tg);
  const u = await get('SELECT * FROM users WHERE telegram_id = ?', tg);
  const { sendBossMessage } = await import('../../core/telegram.js');
  await sendBossMessage(tg, isBoss(u)
    ? '✅ Blok olib tashlandi. /start bosing — menyu ochiladi.'
    : '✅ Blok olib tashlandi. /start bosib qayta so‘rov yuborishingiz mumkin.').catch(() => {});
  emit('access.unblocked', { actor, entity: 'telegram', details: `${u?.name || tg} — rahbar boti`, scope: 'users' });
  broadcast('boss-connections', {});
  return { ok: true };
}

/** Ulangan kishini tahrirlash: ism, lavozim, telefon, rol, faollik */
export async function editConnection(actor, id, b = {}) {
  ownerOnly(actor);
  const u = await S.staffById(Number(id));
  const name = b.name !== undefined ? String(b.name).trim().slice(0, 80) : u.name;
  if (!name) throw err('Ism bo‘sh bo‘lmasin');
  const title = b.title !== undefined ? String(b.title).trim().slice(0, 80) || null : u.title;
  const phone = b.phone !== undefined ? String(b.phone).replace(/[^\d+]/g, '').slice(0, 20) || null : u.phone;
  const initials = name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  if (name !== u.name || title !== u.title || phone !== u.phone) {
    await run('UPDATE users SET name = ?, title = ?, phone = ?, initials = ? WHERE id = ?', name, title, phone, initials, u.id);
    emit('user.updated', { actor, entity: 'user', entityId: u.id, details: `${name}: ma’lumotlar (rahbar boti ulanishlari)`, scope: 'users' });
  }
  if (b.role && b.role !== u.role) await S.setRole(actor, u.id, b.role);
  if (b.active !== undefined && !!b.active !== !!u.active) await S.setActive(actor, u.id, !!b.active);
  if (!['owner', 'agent'].includes(u.role) && typeof b.botCredentials === 'boolean') {
    const fresh = await S.staffById(u.id);
    if (userPerms(fresh).includes('boss.credentials') !== b.botCredentials) await S.togglePerm(actor, u.id, 'boss.credentials');
  }
  broadcast('account', { userId: u.id });
  broadcast('boss-connections', {});
  return S.staffById(u.id);
}

/** Rahbar botidan uzish: super admin huquqi olinadi (xodim hisobi va xodimlar boti saqlanadi) */
export async function disconnect(actor, id) {
  ownerOnly(actor);
  const u = await S.staffById(Number(id));
  if (u.role === 'owner') throw err('Rahbar botdan uzilmaydi — rahbar doim ulangan');
  await S.setSuper(actor, u.id, false);
  broadcast('boss-connections', {});
  return { ok: true };
}

// ---------------------------------------------------------------- API: /api/boss-connections
export const bossConnectionsRouter = Router();
const canSee = (req, res, next) => (req.user?.role === 'owner' || isBoss(req.user) ? next() : res.status(403).json({ error: 'Faqat rahbar va super adminlar uchun' }));
bossConnectionsRouter.use(canSee);
const h = (fn) => async (req, res) => {
  try { res.json(await fn(req)); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
};
bossConnectionsRouter.get('/', h((req) => listConnections(req.user)));
bossConnectionsRouter.post('/block', h((req) => blockTg(req.user, req.body?.telegramId, { duration: req.body?.duration, reason: req.body?.reason })));
bossConnectionsRouter.post('/unblock', h((req) => unblockTg(req.user, req.body?.telegramId)));
bossConnectionsRouter.put('/users/:id', h((req) => editConnection(req.user, req.params.id, req.body || {})));
bossConnectionsRouter.post('/users/:id/disconnect', h((req) => disconnect(req.user, req.params.id)));
// So'rovlar: { userId } — mavjud xodimga bog'lash; { name, role } — yangi super admin; reject — rad etish (24 soat blok)
bossConnectionsRouter.post('/requests/:id/approve', h(async (req) => {
  const b = req.body || {};
  const target = b.userId ? { userId: Number(b.userId) } : { name: b.name, role: b.role };
  target.botCredentials = b.botCredentials === true;
  const r = await S.decideBossRequest(req.user, Number(req.params.id), target);
  broadcast('boss-connections', {});
  return { text: r.text };
}));
bossConnectionsRouter.post('/requests/:id/reject', h(async (req) => {
  const r = await S.decideBossRequest(req.user, Number(req.params.id), null);
  broadcast('boss-connections', {});
  return { text: r.text };
}));
