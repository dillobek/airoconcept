import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { get } from './db/index.js';

/** Qaysi rol qaysi panelga kira oladi */
export const ACCESS = {
  crm: ['owner', 'sales'],
  erp: ['owner', 'accountant'],
  coord: ['owner', 'coordinator'],
};
export const allowedSections = (role) => Object.keys(ACCESS).filter((k) => ACCESS[k].includes(role));

export function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, role: u.role, title: u.title, initials: u.initials, sections: allowedSections(u.role) };
}

export async function login(email, password) {
  const u = get('SELECT * FROM users WHERE email = ? AND active = 1', String(email || '').trim().toLowerCase());
  if (!u || !u.password_hash) return null;
  const ok = await bcrypt.compare(String(password || ''), u.password_hash);
  if (!ok) return null;
  const token = jwt.sign({ sub: u.id, role: u.role }, config.jwtSecret, { expiresIn: config.jwtExpires });
  return { token, user: publicUser(u) };
}

export function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : req.query.token; // SSE uchun ?token=
  if (!token) return res.status(401).json({ error: 'Tizimga kiring' });
  try {
    const p = jwt.verify(token, config.jwtSecret);
    const u = get('SELECT * FROM users WHERE id = ? AND active = 1', p.sub);
    if (!u) return res.status(401).json({ error: 'Foydalanuvchi topilmadi' });
    req.user = u;
    next();
  } catch {
    res.status(401).json({ error: 'Sessiya tugagan, qayta kiring' });
  }
}

export const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Bu amal uchun ruxsatingiz yo‘q' });

export const requireSection = (section) => requireRole(...ACCESS[section]);

/** Telegram bot backend bilan maxfiy kalit orqali gaplashadi */
export function requireBot(req, res, next) {
  if (req.get('x-bot-key') !== config.botKey) return res.status(401).json({ error: 'Bot kaliti noto‘g‘ri' });
  next();
}
