// Mijozlar ilovasi (Telegram WebApp) API — xodimlar panelidan butunlay alohida
import { Router } from 'express';
import { initLead } from './sales.js';
import jwt from 'jsonwebtoken';
import { config } from '../../core/config.js';
import { get, run, all } from '../../db/index.js';
import { emit } from '../../core/events.js';
import { verifyInitData, telegramEnabled } from '../../core/telegram.js';
import { upsertClient, clientOverview, notifySalesNewRequest } from './clients.js';

const r = Router();

const ITEMS = ['Oshxona mebeli', 'Shkaf-kupe', 'Yotoqxona mebeli', 'Bolalar xonasi', 'Mehmonxona mebeli', 'Ofis mebeli', 'Boshqa'];

function requireClient(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  try {
    const p = jwt.verify(token, config.jwtSecret);
    if (p.typ !== 'client') throw new Error('typ');
    req.clientId = p.sub;
    next();
  } catch {
    res.status(401).json({ error: 'Ilovani Telegram bot orqali qayta oching' });
  }
}

// Telegram initData orqali kirish (parolsiz)
r.post('/auth', async (req, res) => {
  if (!telegramEnabled()) return res.status(503).json({ error: 'Ilova hozircha sozlanmagan' });
  const tgUser = verifyInitData(String(req.body?.initData || ''));
  if (!tgUser?.id) return res.status(401).json({ error: 'Telegram ma’lumoti tasdiqlanmadi. Ilovani bot orqali qayta oching.' });
  const name = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ');
  const c = await upsertClient({ telegramId: tgUser.id, name, username: tgUser.username });
  const token = jwt.sign({ sub: c.id, typ: 'client' }, config.jwtSecret, { expiresIn: '30d' });
  res.json({ token, items: ITEMS, ...(await clientOverview(c)) });
});

r.get('/me', requireClient, async (req, res) => {
  const c = await get('SELECT * FROM clients WHERE id = ?', req.clientId);
  if (!c) return res.status(401).json({ error: 'Ilovani qayta oching' });
  res.json({ items: ITEMS, ...(await clientOverview(c)) });
});

// Yangi buyurtma so'rovi -> CRM'ga "Yangi" lid bo'lib tushadi
r.post('/requests', requireClient, async (req, res) => {
  const c = await get('SELECT * FROM clients WHERE id = ?', req.clientId);
  if (!c) return res.status(401).json({ error: 'Ilovani qayta oching' });
  const b = req.body || {};
  const name = String(b.name || '').trim().slice(0, 80);
  const phone = String(b.phone || '').trim().slice(0, 30);
  const type = ITEMS.includes(b.item) ? b.item : 'Boshqa';
  const comment = String(b.comment || '').trim().slice(0, 500);
  if (!name) return res.status(400).json({ error: 'Ismingizni kiriting' });
  if (phone.replace(/\D/g, '').length < 9) return res.status(400).json({ error: 'Telefon raqamini to‘g‘ri kiriting' });

  // suiiste'moldan himoya: soatiga 5 tadan ko'p emas
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const recent = Number((await get('SELECT COUNT(*) c FROM leads WHERE client_id = ? AND created_at >= ?', c.id, hourAgo)).c);
  if (recent >= 5) return res.status(429).json({ error: 'Juda ko‘p so‘rov. Birozdan keyin urinib ko‘ring.' });

  const sameVerifiedPhone = c.phone_verified && c.phone?.replace(/\D/g, '').slice(-9) === phone.replace(/\D/g, '').slice(-9);
  await run('UPDATE clients SET name = ?, phone = ?, phone_verified = ? WHERE id = ?', name, phone, sameVerifiedPhone ? 1 : 0, c.id);
  const item = comment ? `${type} — ${comment}`.slice(0, 200) : type;
  const { id } = await run(`INSERT INTO leads (name, phone, item, source, temp, stage, note, client_id, campaign_id, ad_link_id) VALUES (?,?,?, 'Telegram', 'warm', 'new', ?, ?, ?, ?)`,
    name, phone, item, comment || null, c.id, c.campaign_id || null, c.ad_link_id || null);
  await initLead(id, `Mijoz Telegram WebApp orqali buyurtma qoldirdi: ${item}`);
  emit('lead.created', { actor: { id: null, name: 'Mijoz (Telegram)' }, entity: 'lead', entityId: id, details: name, scope: 'crm', message: `Telegram’dan yangi buyurtma: ${name}` });
  notifySalesNewRequest({ id, name, phone, item }).catch(() => {});
  const fresh = await get('SELECT * FROM clients WHERE id = ?', c.id);
  res.status(201).json({ ok: true, ...(await clientOverview(fresh)) });
});

export default r;
