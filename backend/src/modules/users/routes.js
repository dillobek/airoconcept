// Xodimlar boshqaruvi: akkaunt yaratish, ruxsatlar, parol, faol/faolsiz
import { Router } from 'express';
import { all, get, run } from '../../db/index.js';
import { requirePerm, hashPassword, userPerms, ROLES, PERMISSIONS, DEFAULT_PERMS, ALL_PERMS } from '../../core/auth.js';
import { emit, broadcast } from '../../core/events.js';
import { tx, nowIso } from '../../db/index.js';
import { sendMessage, webAppKeyboard, setMenuButton, resetMenuButton, escHtml, telegramEnabled, getWebappUrl } from '../../core/telegram.js';
import { config } from '../../core/config.js';
import { POSITIONS } from '../../rules/process.js';

const r = Router();
r.use(requirePerm('users'));

const LOGIN_RE = /^[a-z0-9._@+-]{3,60}$/;
const digits = (s) => String(s || '').replace(/\D/g, '');

function view(u) {
  return {
    id: u.id, name: u.name, title: u.title, role: u.role, roleName: ROLES[u.role] || u.role, position: u.position || null, positionName: POSITIONS[u.position] || '',
    login: u.email, phone: u.phone, initials: u.initials, active: !!u.active,
    hasLogin: !!u.password_hash, permissions: userPerms(u), telegram: !!u.telegram_id,
    lastLoginAt: u.last_login_at, createdAt: u.created_at,
  };
}

const initialsOf = (name) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

/**
 * actor: o'zgartirayotgan xodim, prev: xodimning avvalgi ruxsatlari.
 * "superadmin" ruxsatini faqat rahbar (owner) bera oladi yoki olib qo'ya oladi —
 * boshqalar uchun u avvalgi holatida qoladi.
 */
export function cleanPerms(role, perms, actor = null, prev = []) {
  if (role === 'owner') return null; // rahbarda hammasi
  let list = Array.isArray(perms) ? perms.filter((p) => ALL_PERMS.includes(p)) : [...(DEFAULT_PERMS[role] || [])];
  if (actor?.role !== 'owner') {
    for (const permission of ['superadmin', 'boss.credentials']) {
      list = list.filter((p) => p !== permission);
      if (prev.includes(permission)) list.push(permission);
    }
  }
  return JSON.stringify([...new Set(list)]);
}

async function validate(b, existingId = null) {
  if (b.name !== undefined && !String(b.name).trim()) return 'Ism majburiy';
  if (b.role !== undefined && !ROLES[b.role]) return 'Rol noto‘g‘ri';
  if (b.login) {
    const login = String(b.login).trim().toLowerCase();
    if (!LOGIN_RE.test(login)) return 'Login 3–60 ta belgi: lotin harflari, raqam, nuqta, @, -, _';
    const dup = await get('SELECT id FROM users WHERE lower(email) = ? AND id != ?', login, existingId ?? 0);
    if (dup) return 'Bu login band';
  }
  if (b.phone) {
    if (digits(b.phone).length < 9) return 'Telefon raqami noto‘g‘ri';
    const dup = (await all('SELECT id, phone FROM users WHERE phone IS NOT NULL AND id != ?', existingId ?? 0))
      .find((x) => digits(x.phone).slice(-9) === digits(b.phone).slice(-9));
    if (dup) return 'Bu telefon raqami boshqa xodimga biriktirilgan';
  }
  if (b.password !== undefined && b.password !== '' && String(b.password).length < 6) return 'Parol kamida 6 ta belgi bo‘lsin';
  return null;
}

export const activeOwners = async (exceptId) => Number((await get(`SELECT COUNT(*) c FROM users WHERE role = 'owner' AND active = 1 AND id != ?`, exceptId)).c);

// Ro'yxat + rollar va ruxsatlar ma'lumotnomasi
r.get('/', async (req, res) => {
  const users = (await all(`SELECT * FROM users WHERE role != 'agent' ORDER BY active DESC, CASE role WHEN 'owner' THEN 0 WHEN 'sales' THEN 1 WHEN 'accountant' THEN 2 WHEN 'coordinator' THEN 3 ELSE 4 END, name`)).map(view);
  res.json({ users, roles: ROLES, permissions: PERMISSIONS, defaults: DEFAULT_PERMS, positions: POSITIONS, meId: req.user.id });
});

export async function insertUser(b, actor, telegramId = null) {
  const actorId = actor?.id ?? null;
  const { id } = await run(
    `INSERT INTO users (name, title, role, email, phone, password_hash, initials, permissions, telegram_id, active, created_by, position) VALUES (?,?,?,?,?,?,?,?,?,1,?,?)`,
    b.name.trim(), (b.title || POSITIONS[b.position] || ROLES[b.role]).trim(), b.role, b.login ? b.login.trim().toLowerCase() : null,
    b.phone ? b.phone.trim() : null, b.password ? hashPassword(b.password) : null, initialsOf(b.name),
    cleanPerms(b.role, b.permissions, actor), telegramId, actorId, POSITIONS[b.position] ? b.position : null,
  );
  return id;
}

/** Xodimga Telegram orqali kirish ma'lumotlarini yuborish */
export async function sendCredentials(u, password, intro) {
  if (!u.telegram_id) return false;
  const lines = [
    intro,
    `👤 ${escHtml(u.name)} — ${escHtml(u.title || ROLES[u.role] || '')}`,
    '',
    '📱 Telegram ichida: pastdagi <b>«Panelni ochish»</b> tugmasi — parol so‘ralmaydi.',
    `💻 Kompyuterdan: ${escHtml(getWebappUrl())}`,
    `Login: <code>${escHtml(u.email || '—')}</code>`,
  ];
  if (password) lines.push(`Parol: <code>${escHtml(password)}</code>`, '', '🔒 Parolni hech kimga bermang.');
  const ok = await sendMessage(u.telegram_id, lines.join('\n'), webAppKeyboard());
  await setMenuButton(u.telegram_id);
  return ok;
}

// ---------- Telegram orqali kirish so'rovlari ----------
// Faoliyat tarixi (audit): kim, qachon, nima qildi
r.get('/audit', async (req, res) => {
  const { q, user, entity, days } = req.query;
  const where = ['created_at >= ?']; const p = [new Date(Date.now() - Math.min(365, Number(days) || 30) * 86_400_000).toISOString()];
  if (user === 'agent') where.push(`action LIKE 'agent.%'`);
  else if (user) { where.push('actor_id = ?'); p.push(Number(user)); }
  if (entity) { where.push('entity = ?'); p.push(String(entity)); }
  if (q?.trim()) { where.push('(details ILIKE ? OR action ILIKE ? OR actor_name ILIKE ?)'); const like = `%${q.trim()}%`; p.push(like, like, like); }
  const rows = await all(`SELECT id, actor_id, actor_name, action, entity, entity_id, details, created_at FROM audit_log WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 300`, ...p);
  res.json(rows);
});

r.get('/requests', async (req, res) => {
  const list = await all(`SELECT * FROM access_requests WHERE status = 'pending' ORDER BY id DESC`);
  const users = await all(`SELECT id, phone, name FROM users WHERE phone IS NOT NULL AND role != 'agent'`);
  // telefon raqami mavjud xodimga mos kelsa — rahbarga ishora
  const match = (phone) => phone && users.find((u) => digits(u.phone).slice(-9) === digits(phone).slice(-9));
  res.json({
    telegramEnabled: telegramEnabled(),
    requests: list.map((r) => ({ ...r, name: [r.first_name, r.last_name].filter(Boolean).join(' ') || 'Noma’lum', matchUser: match(r.phone) || null })),
  });
});

r.post('/requests/:id/approve', async (req, res) => {
  const reqRow = await get(`SELECT * FROM access_requests WHERE id = ? AND status = 'pending'`, req.params.id);
  if (!reqRow) return res.status(404).json({ error: 'So‘rov topilmadi yoki hal qilingan' });
  const b = req.body || {};
  if (reqRow.kind === 'boss') {
    // Rahbar boti: login-parolsiz, faqat rahbar ruxsat beradi (service tekshiradi)
    const { decideBossRequest } = await import('../boss/service.js');
    try {
      const target = b.mode === 'existing' ? { userId: Number(b.userId) } : { name: b.name, role: b.role };
      if (b.mode === 'existing' && !target.userId) return res.status(400).json({ error: 'Xodimni tanlang' });
      const out = await decideBossRequest(req.user, reqRow.id, target);
      return res.json({ user: view(await get('SELECT * FROM users WHERE id = ?', out.user.id)), sent: true, boss: true });
    } catch (e) { return res.status(e.status || 500).json({ error: e.message }); }
  }
  let userId;
  let password = b.password || null;

  if (b.mode === 'existing') {
    const u = await get(`SELECT * FROM users WHERE id = ? AND role != 'agent'`, b.userId);
    if (!u) return res.status(400).json({ error: 'Xodimni tanlang' });
    if (!u.active) return res.status(400).json({ error: 'Bu xodim faolsizlantirilgan — avval faollashtiring' });
    if (!u.email && !(b.login && password)) return res.status(400).json({ error: 'Bu xodimning logini yo‘q — login va parol kiriting' });
    if (b.login && !u.email) { const e = await validate({ login: b.login }, u.id); if (e) return res.status(400).json({ error: e }); }
    if (password && password.length < 6) return res.status(400).json({ error: 'Parol kamida 6 ta belgi bo‘lsin' });
    await tx(async () => {
      await run('UPDATE users SET telegram_id = NULL WHERE telegram_id = ?', reqRow.telegram_id);
      await run('UPDATE users SET telegram_id = ? WHERE id = ?', reqRow.telegram_id, u.id);
      if (b.login && !u.email) await run('UPDATE users SET email = ? WHERE id = ?', b.login.trim().toLowerCase(), u.id);
      if (password) await run('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', hashPassword(password), u.id);
    });
    userId = u.id;
  } else {
    if (!b.name?.trim()) return res.status(400).json({ error: 'Ism majburiy' });
    if (!ROLES[b.role]) return res.status(400).json({ error: 'Rolni tanlang' });
  if (b.role === 'owner' && req.user.role !== 'owner') return res.status(403).json({ error: 'Rahbar rolini faqat rahbar beradi' });
    if (!b.login || !password) return res.status(400).json({ error: 'Login va parol majburiy' });
    const err = await validate(b);
    if (err) return res.status(400).json({ error: err });
    await run('UPDATE users SET telegram_id = NULL WHERE telegram_id = ?', reqRow.telegram_id);
    userId = await insertUser({ ...b, phone: b.phone || reqRow.phone }, req.user, reqRow.telegram_id);
  }

  await run(`UPDATE access_requests SET status = 'approved', user_id = ?, decided_by = ?, decided_at = ? WHERE id = ?`, userId, req.user.id, nowIso(), reqRow.id);
  // shu Telegram'dan qolgan eski so'rovlar ham yopiladi
  await run(`UPDATE access_requests SET status = 'approved', user_id = ?, decided_by = ?, decided_at = ? WHERE telegram_id = ? AND kind = 'staff' AND status = 'pending'`, userId, req.user.id, nowIso(), reqRow.telegram_id);
  const u = await get('SELECT * FROM users WHERE id = ?', userId);
  const sent = await sendCredentials(u, password, '✅ <b>Sizga Airoconcept tizimiga kirish ruxsati berildi!</b>');
  emit('access.approved', { actor: req.user, entity: 'user', entityId: userId, details: `${u.name} (tg ${reqRow.telegram_id})`, scope: 'users' });
  res.json({ user: view(u), sent, login: u.email });
});

r.post('/requests/:id/reject', async (req, res) => {
  const reqRow = await get(`SELECT * FROM access_requests WHERE id = ? AND status = 'pending'`, req.params.id);
  if (!reqRow) return res.status(404).json({ error: 'So‘rov topilmadi yoki hal qilingan' });
  if (reqRow.kind === 'boss') {
    const { decideBossRequest } = await import('../boss/service.js');
    try { await decideBossRequest(req.user, reqRow.id, null); return res.json({ ok: true }); }
    catch (e) { return res.status(e.status || 500).json({ error: e.message }); }
  }
  await run(`UPDATE access_requests SET status = 'rejected', decided_by = ?, decided_at = ? WHERE id = ?`, req.user.id, nowIso(), reqRow.id);
  await sendMessage(reqRow.telegram_id, '❌ Kirish so‘rovingiz rad etildi. Savollar bo‘lsa, rahbarga murojaat qiling.');
  emit('access.rejected', { actor: req.user, entity: 'access_request', entityId: reqRow.id, scope: 'users' });
  res.json({ ok: true });
});

// Yangi xodim
r.post('/', async (req, res) => {
  const b = req.body || {};
  if (!b.name?.trim()) return res.status(400).json({ error: 'Ism majburiy' });
  if (!ROLES[b.role]) return res.status(400).json({ error: 'Rolni tanlang' });
  if (b.role === 'owner' && req.user.role !== 'owner') return res.status(403).json({ error: 'Rahbar rolini faqat rahbar beradi' });
  const err = await validate(b);
  if (err) return res.status(400).json({ error: err });
  if (b.login && !b.password) return res.status(400).json({ error: 'Login berilsa, parol ham kerak' });
  if (!b.login && b.password) return res.status(400).json({ error: 'Parol uchun login kiriting' });

  const id = await insertUser(b, req.user);
  emit('user.created', { actor: req.user, entity: 'user', entityId: id, details: `${b.name} (${b.role})`, scope: 'users' });
  res.status(201).json(view(await get('SELECT * FROM users WHERE id = ?', id)));
});

// Tahrirlash: ism, lavozim, rol, login, telefon, ruxsatlar, faollik
r.patch('/:id', async (req, res) => {
  const u = await get(`SELECT * FROM users WHERE id = ? AND role != 'agent'`, req.params.id);
  if (!u) return res.status(404).json({ error: 'Xodim topilmadi' });
  const b = req.body || {};
  const err = await validate(b, u.id);
  if (err) return res.status(400).json({ error: err });

  const role = b.role ?? u.role;
  if (req.user.role !== 'owner' && (role === 'owner' || u.role === 'owner' || (u.id !== req.user.id && userPerms(u).includes('superadmin')))) {
    return res.status(403).json({ error: 'Bu hisobni faqat rahbar tahrirlay oladi' });
  }
  const active = b.active === undefined ? !!u.active : !!b.active;
  const isSelf = u.id === req.user.id;

  if (isSelf && !active) return res.status(400).json({ error: 'O‘zingizni faolsizlantira olmaysiz' });
  if (isSelf && role !== u.role) return res.status(400).json({ error: 'O‘z rolingizni o‘zgartira olmaysiz' });
  if (u.role === 'owner' && (role !== 'owner' || !active) && (await activeOwners(u.id)) === 0) {
    return res.status(400).json({ error: 'Tizimda kamida bitta faol rahbar qolishi kerak' });
  }
  if (b.login === '' && u.password_hash) return res.status(400).json({ error: 'Loginni o‘chirish uchun avval kirishni yoping (faolsizlantiring)' });

  const permsChanged = b.permissions !== undefined || role !== u.role;
  const deactivated = !!u.active && !active;
  await run(`UPDATE users SET name = ?, title = ?, role = ?, email = ?, phone = ?, initials = ?, permissions = ?, active = ?,
       token_version = token_version + ? WHERE id = ?`,
    (b.name ?? u.name).trim(), (b.title ?? u.title ?? '').trim(), role,
    b.login !== undefined ? (b.login ? b.login.trim().toLowerCase() : null) : u.email,
    b.phone !== undefined ? (b.phone ? b.phone.trim() : null) : u.phone,
    b.name ? initialsOf(b.name) : u.initials,
    permsChanged ? cleanPerms(role, b.permissions ?? (role === u.role ? userPerms(u) : undefined), req.user, u.role === 'owner' ? [] : userPerms(u)) : u.permissions,
    active ? 1 : 0,
    deactivated || (b.unlinkTelegram && u.telegram_id) ? 1 : 0, // kirish uzilsa, ochiq sessiyalar ham yopiladi
    u.id);
  if (b.position !== undefined) await run('UPDATE users SET position = ? WHERE id = ?', POSITIONS[b.position] ? b.position : null, u.id);

  if (b.unlinkTelegram && u.telegram_id) {
    await run('UPDATE users SET telegram_id = NULL WHERE id = ?', u.id);
    await sendMessage(u.telegram_id, 'ℹ️ Telegram hisobingiz Airoconcept tizimidan uzildi.');
    await resetMenuButton(u.telegram_id);
  }
  // xodimni Telegram orqali xabardor qilish
  if (u.telegram_id && !b.unlinkTelegram) {
    if (deactivated) {
      await sendMessage(u.telegram_id, '⛔ Hisobingiz faolsizlantirildi. Tizimga kira olmaysiz.');
      await resetMenuButton(u.telegram_id);
    } else if (!u.active && active) {
      await sendMessage(u.telegram_id, '✅ Hisobingiz qayta faollashtirildi.', webAppKeyboard());
      await setMenuButton(u.telegram_id);
    }
  }

  const type = b.active === undefined ? 'user.updated' : active ? 'user.activated' : 'user.deactivated';
  emit(type, { actor: req.user, entity: 'user', entityId: u.id, details: u.name, scope: 'users' });
  if (deactivated || permsChanged || (b.unlinkTelegram && u.telegram_id)) broadcast('account', { userId: u.id }); // o'sha xodimning paneli yangilanadi
  res.json(view(await get('SELECT * FROM users WHERE id = ?', u.id)));
});

// Parol berish / almashtirish (eski sessiyalar yopiladi)
r.post('/:id/password', async (req, res) => {
  const u = await get(`SELECT * FROM users WHERE id = ? AND role != 'agent'`, req.params.id);
  if (!u) return res.status(404).json({ error: 'Xodim topilmadi' });
  if (req.user.role !== 'owner' && req.user.id !== u.id && (u.role === 'owner' || userPerms(u).includes('superadmin'))) {
    return res.status(403).json({ error: 'Bu hisobning parolini faqat rahbar boshqaradi' });
  }
  const password = String(req.body?.password || '');
  if (password.length < 6) return res.status(400).json({ error: 'Parol kamida 6 ta belgi bo‘lsin' });
  let login = u.email;
  if (!login) {
    login = String(req.body?.login || '').trim().toLowerCase();
    const err = await validate({ login }, u.id);
    if (!login || err) return res.status(400).json({ error: err || 'Avval login kiriting' });
  }
  await run('UPDATE users SET email = ?, password_hash = ?, token_version = token_version + 1 WHERE id = ?', login, hashPassword(password), u.id);
  emit('user.password_set', { actor: req.user, entity: 'user', entityId: u.id, details: u.name, scope: 'users' });
  broadcast('account', { userId: u.id });
  const fresh = await get('SELECT * FROM users WHERE id = ?', u.id);
  const sent = fresh.active && req.body?.sendTelegram !== false ? await sendCredentials(fresh, password, '🔑 <b>Kirish ma’lumotlaringiz yangilandi</b>') : false;
  res.json({ ...view(fresh), sent });
});

export default r;
