// Xodimlar boshqaruvi: akkaunt yaratish, ruxsatlar, parol, faol/faolsiz
import { Router } from 'express';
import { all, get, run } from '../db/index.js';
import { requirePerm, hashPassword, userPerms, ROLES, PERMISSIONS, DEFAULT_PERMS, ALL_PERMS } from '../auth.js';
import { emit, broadcast } from '../events.js';

const r = Router();
r.use(requirePerm('users'));

const LOGIN_RE = /^[a-z0-9._@+-]{3,60}$/;
const digits = (s) => String(s || '').replace(/\D/g, '');

function view(u) {
  return {
    id: u.id, name: u.name, title: u.title, role: u.role, roleName: ROLES[u.role] || u.role,
    login: u.email, phone: u.phone, initials: u.initials, active: !!u.active,
    hasLogin: !!u.password_hash, permissions: userPerms(u), telegram: !!u.telegram_id,
    lastLoginAt: u.last_login_at, createdAt: u.created_at,
  };
}

const initialsOf = (name) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

function cleanPerms(role, perms) {
  if (role === 'owner') return null; // rahbarda hammasi
  const list = Array.isArray(perms) ? perms.filter((p) => ALL_PERMS.includes(p)) : DEFAULT_PERMS[role];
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

const activeOwners = async (exceptId) => Number((await get(`SELECT COUNT(*) c FROM users WHERE role = 'owner' AND active = 1 AND id != ?`, exceptId)).c);

// Ro'yxat + rollar va ruxsatlar ma'lumotnomasi
r.get('/', async (req, res) => {
  const users = (await all(`SELECT * FROM users WHERE role != 'agent' ORDER BY active DESC, CASE role WHEN 'owner' THEN 0 WHEN 'sales' THEN 1 WHEN 'accountant' THEN 2 WHEN 'coordinator' THEN 3 ELSE 4 END, name`)).map(view);
  res.json({ users, roles: ROLES, permissions: PERMISSIONS, defaults: DEFAULT_PERMS, meId: req.user.id });
});

// Yangi xodim
r.post('/', async (req, res) => {
  const b = req.body || {};
  if (!b.name?.trim()) return res.status(400).json({ error: 'Ism majburiy' });
  if (!ROLES[b.role]) return res.status(400).json({ error: 'Rolni tanlang' });
  const err = await validate(b);
  if (err) return res.status(400).json({ error: err });
  if (b.login && !b.password) return res.status(400).json({ error: 'Login berilsa, parol ham kerak' });
  if (!b.login && b.password) return res.status(400).json({ error: 'Parol uchun login kiriting' });

  const { id } = await run(
    `INSERT INTO users (name, title, role, email, phone, password_hash, initials, permissions, active, created_by) VALUES (?,?,?,?,?,?,?,?,1,?)`,
    b.name.trim(), (b.title || ROLES[b.role]).trim(), b.role, b.login ? b.login.trim().toLowerCase() : null,
    b.phone ? b.phone.trim() : null, b.password ? hashPassword(b.password) : null, initialsOf(b.name),
    cleanPerms(b.role, b.permissions), req.user.id,
  );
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
    permsChanged ? cleanPerms(role, b.permissions ?? (role === u.role ? userPerms(u) : undefined)) : u.permissions,
    active ? 1 : 0,
    deactivated ? 1 : 0, // faolsizlantirilsa, ochiq sessiyalari darhol yopiladi
    u.id);

  const type = b.active === undefined ? 'user.updated' : active ? 'user.activated' : 'user.deactivated';
  emit(type, { actor: req.user, entity: 'user', entityId: u.id, details: u.name, scope: 'users' });
  if (deactivated || permsChanged) broadcast('account', { userId: u.id }); // o'sha xodimning paneli yangilanadi
  res.json(view(await get('SELECT * FROM users WHERE id = ?', u.id)));
});

// Parol berish / almashtirish (eski sessiyalar yopiladi)
r.post('/:id/password', async (req, res) => {
  const u = await get(`SELECT * FROM users WHERE id = ? AND role != 'agent'`, req.params.id);
  if (!u) return res.status(404).json({ error: 'Xodim topilmadi' });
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
  res.json(view(await get('SELECT * FROM users WHERE id = ?', u.id)));
});

export default r;
