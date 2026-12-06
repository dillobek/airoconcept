import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Barcha sana hisoblari Toshkent vaqtida (server UTC'da bo'lsa ham "bugun", "oy boshi" to'g'ri chiqadi)
process.env.TZ = process.env.APP_TZ || 'Asia/Tashkent';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..', '..', '..');
export const BACKEND_DIR = path.resolve(here, '..', '..');

export const config = {
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT) || 4000,
  jwtSecret: process.env.JWT_SECRET || 'airoconcept-dev-secret',
  jwtExpires: '7d',
  databaseUrl: process.env.DATABASE_URL,
  botKey: process.env.BOT_API_KEY || 'airoconcept-bot-key',
  // Telegram: backend xodimlarga login-parol va xabarlarni shu token orqali yuboradi
  telegramToken: process.env.BOT_TOKEN || '',
  // Telegram Bot API manzili (o'zgartirish shart emas; lokal Bot API server yoki test uchun)
  telegramApiBase: (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/$/, ''),
  // Telegram WebApp manzili (HTTPS bo'lishi shart)
  webappUrl: process.env.WEBAPP_URL || 'https://my.airoconcept.uz/admin/',
  // Mijozlar uchun alohida WebApp (buyurtma berish, buyurtma holati)
  clientWebappUrl: process.env.CLIENT_WEBAPP_URL || 'https://sir.airoconcept.uz/app/',
  agentIntervalSec: Number(process.env.AGENT_INTERVAL_SEC) || 60,
  adminDir: path.join(ROOT, 'admin'),
  frontendDir: path.join(ROOT, 'frontend'),
};

if (process.env.NODE_ENV === 'production' && config.jwtSecret === 'airoconcept-dev-secret') {
  console.error('XATO: production rejimida JWT_SECRET o\'rnatilishi shart (.env)');
  process.exit(1);
}
