import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { get, run, nowIso } from '../db/index.js';

/**
 * Ruxsatlar. Har bir xodimga rahbar alohida belgilaydi (users.permissions).
 * Rahbar (owner) rolida hammasi doim yoqilgan — tizimdan "qulflanib" qolmaslik uchun.
 */
export const PERMISSIONS = {
  crm: 'CRM — sotuv voronkasi',
  erp: 'ERP — moliya, kassa, ombor',
  coord: 'Koordinator — nazorat va vazifa berish',
  tasks: 'Mening vazifalarim',
  'purchases.approve': 'Xarid va pul chiqimini tasdiqlash',
  users: 'Xodimlar va ruxsatlarni boshqarish',
  settings: 'Tizim sozlamalari (Telegram bot)',
  dashboard: 'Dashboard — umumiy statistika',
  ai: 'AI agent bo‘limi (suhbat, sozlamalar)',
  inbox: 'Yozishmalar — Instagram, Facebook, Telegram',
  ads: 'Reklama — Meta Ads va Telegram Ads',
  'records.delete': 'Yozuvlarni o‘chirish — lid, buyurtma, kassa yozuvi, material',
  'boss.credentials': 'Login va parolni rahbar boti orqali o‘zgartirish (faqat rahbar beradi)',
  superadmin: 'Super admin — Telegram botda AI agentni boshqarish (faqat rahbar beradi)',
};
export const ALL_PERMS = Object.keys(PERMISSIONS);

export const ROLES = {
  owner: 'Rahbar',
  sales: 'Sotuv menejeri',
  accountant: 'Buxgalter',
  coordinator: 'Koordinator',
  worker: 'Ishchi',
};

/** Rol tanlanganda taklif qilinadigan standart ruxsatlar */
export const DEFAULT_PERMS = {
  owner: ALL_PERMS,
  sales: ['crm', 'inbox', 'tasks'],
  accountant: ['erp', 'tasks'],
  coordinator: ['coord', 'tasks'],
  worker: ['tasks'],
  agent: [],
};

export function userPerms(u) {
  if (!u) return [];
  if (u.role === 'owner') return [...ALL_PERMS];
  if (u.permissions) {
    try { return JSON.parse(u.permissions).filter((p) => ALL_PERMS.includes(p)); } catch { /* */ }
  }
  return [...(DEFAULT_PERMS[u.role] || [])];
}
export const hasPerm = (u, perm) => userPerms(u).includes(perm);

/** Botdagi AI boshqaruv menyusi: rahbar va u super admin qilgan xodimlar */
export const isBoss = (u) => !!u && !!u.active && hasPerm(u, 'superadmin');

/** Agent tavsiyalari qaysi bo'limga tegishli bo'lsa, o'sha ruxsat kerak */
export const SCOPES = ['crm', 'erp', 'coord', 'ads'];

export function publicUser(u) {
  return {
    id: u.id, name: u.name, login: u.email, role: u.role, roleName: ROLES[u.role] || u.role,
    title: u.title, initials: u.initials, permissions: userPerms(u),
  };
}

const digits = (s) => String(s || '').replace(/\D/g, '');

/** Login: email/login yoki telefon raqami orqali */
const panelLoginError = (host, user) =>
  /^sir\.airoconcept\.uz(?::\d+)?$/i.test(host || '') && !isBoss(user) ? 'Rahbar paneliga kirish uchun ruxsat kerak' : null;

export async function login(identifier, password, host) {
  const id = String(identifier || '').trim().toLowerCase();
  if (!id) return { error: 'Login va parolni kiriting' };
  let u = await get('SELECT * FROM users WHERE lower(email) = ?', id);
  if (!u && digits(id).length >= 9) {
    u = await get(`SELECT * FROM users WHERE right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 9) = ?`, digits(id).slice(-9));
  }
  if (!u || !u.password_hash) return { error: 'Login yoki parol noto‘g‘ri' };
  const ok = await bcrypt.compare(String(password || ''), u.password_hash);
  if (!ok) return { error: 'Login yoki parol noto‘g‘ri' };
  if (!u.active) return { error: 'Hisobingiz faolsizlantirilgan. Rahbarga murojaat qiling.' };
  const panelError = panelLoginError(host, u);
  if (panelError) return { error: panelError };
  await run('UPDATE users SET last_login_at = ? WHERE id = ?', nowIso(), u.id);
  // token_version: parol almashtirilsa yoki faolsizlantirilsa, eski sessiyalar bekor bo'ladi
  const token = jwt.sign({ sub: u.id, v: u.token_version || 0 }, config.jwtSecret, { expiresIn: config.jwtExpires });
  return { token, user: publicUser(u) };
}

/** Telegram WebApp orqali kirish (initData oldindan tekshirilgan) */
export async function loginByTelegram(telegramId, host) {
  const u = await get('SELECT * FROM users WHERE telegram_id = ?', telegramId);
  if (!u) return { error: 'Sizga hali ruxsat berilmagan. Botda /start bosing va rahbar tasdiqlashini kuting.' };
  if (!u.active) return { error: 'Hisobingiz faolsizlantirilgan. Rahbarga murojaat qiling.' };
  const panelError = panelLoginError(host, u);
  if (panelError) return { error: panelError };
  await run('UPDATE users SET last_login_at = ? WHERE id = ?', nowIso(), u.id);
  const token = jwt.sign({ sub: u.id, v: u.token_version || 0 }, config.jwtSecret, { expiresIn: config.jwtExpires });
  return { token, user: publicUser(u) };
}

export async function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : req.query.token; // SSE uchun ?token=
  if (!token) return res.status(401).json({ error: 'Tizimga kiring' });
  let p;
  try {
    p = jwt.verify(token, config.jwtSecret);
  } catch {
    return res.status(401).json({ error: 'Sessiya tugagan, qayta kiring' });
  }
  if (p.typ === 'client') return res.status(401).json({ error: 'Mijoz hisobi bilan xodimlar paneliga kirib bo‘lmaydi' });
  const u = await get('SELECT * FROM users WHERE id = ?', p.sub);
  if (!u) return res.status(401).json({ error: 'Foydalanuvchi topilmadi' });
  if (!u.active) return res.status(401).json({ error: 'Hisobingiz faolsizlantirilgan' });
  if ((u.token_version || 0) !== (p.v || 0)) return res.status(401).json({ error: 'Sessiya tugagan, qayta kiring' });
  const panelError = panelLoginError(req.get('host'), u);
  if (panelError) return res.status(403).json({ error: panelError });
  req.user = u;
  next();
}

export const requirePerm = (perm) => (req, res, next) =>
  hasPerm(req.user, perm) ? next() : res.status(403).json({ error: 'Bu bo‘lim uchun ruxsatingiz yo‘q' });

export const requireSection = requirePerm;

export const hashPassword = (p) => bcrypt.hashSync(String(p), 10);

/** Telegram bot backend bilan maxfiy kalit orqali gaplashadi */
export function requireBot(req, res, next) {
  if (req.get('x-bot-key') !== config.botKey) return res.status(401).json({ error: 'Bot kaliti noto‘g‘ri' });
  next();
}
