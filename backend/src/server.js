import express from 'express';
import { config } from './config.js';
import { get, initSchema } from './db/index.js';
import { requireAuth } from './auth.js';
import crmRouter from './routes/crm.js';
import erpRouter from './routes/erp.js';
import coordRouter from './routes/coord.js';
import usersRouter from './routes/users.js';
import settingsRouter from './routes/settings.js';
import clientRouter from './routes/client.js';
import dashboardRouter from './routes/dashboard.js';
import aiRouter from './routes/ai.js';
import { startReportScheduler } from './agent/ai.js';
import { loadTelegramSettings } from './telegram.js';
import { restartBot } from './bot-runner.js';
import { authRouter, agentRouter, eventsRouter, publicRouter, botRouter } from './routes/misc.js';
import { startAgent } from './agent/brain.js';
import { mcpRouter } from './agent/codex-sub.js';
import { redirectHandler, trackerScript } from './links.js';
import { webhookRouter, inboxRouter, adsRouter, metaSettingsRouter } from './routes/meta.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
// Meta webhook imzosi xom (raw) tana ustida tekshiriladi — JSON parserdan oldin ulanadi
app.use('/api/webhooks', webhookRouter);
app.use(express.json({ limit: '200kb' }));

// Oddiy xavfsizlik sarlavhalari
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
  // Admin panel Telegram Web (web.telegram.org) ichida WebApp sifatida ochilishi mumkin
  if (req.path.startsWith('/admin') || req.path.startsWith('/app')) res.set('Content-Security-Policy', "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org");
  else res.set('X-Frame-Options', 'DENY');
  next();
});

// ---------- API ----------
app.get('/api/health', async (req, res) => {
  await get('SELECT 1 AS ready');
  res.json({ ok: true, time: new Date().toISOString() });
});
app.use('/api/internal/mcp', mcpRouter); // Codex MCP ko'prik — faqat localhost + bir martalik token
app.use('/api/auth', authRouter);
app.use('/api/public', publicRouter);
app.use('/api/bot', botRouter);
app.use('/api/events', eventsRouter);
app.use('/api/agent', agentRouter);
app.use('/api/crm', requireAuth, crmRouter);
app.use('/api/erp', requireAuth, erpRouter);
app.use('/api/coord', requireAuth, coordRouter);
app.use('/api/users', requireAuth, usersRouter);
app.use('/api/settings/meta', requireAuth, metaSettingsRouter);
app.use('/api/settings', requireAuth, settingsRouter);
app.use('/api/dashboard', requireAuth, dashboardRouter);
app.use('/api/ai', requireAuth, aiRouter);
app.use('/api/inbox', requireAuth, inboxRouter);
app.use('/api/ads', requireAuth, adsRouter);
app.use('/api/client', clientRouter); // mijozlar ilovasi — o'z autentifikatsiyasi bilan
app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint topilmadi' }));

// ---------- Reklama havolalari: qisqa redirect va landing kuzatuv skripti ----------
const safe = (fn) => (req, res) => fn(req, res).catch((e) => { console.error('[links]', e.message); res.status(500).type('text').send('Xato'); });
app.get('/r/:code', safe(redirectHandler));
app.get('/t.js', safe(trackerScript));

// ---------- Statik: admin panel va sayt ----------
app.use('/admin', express.static(config.adminDir, { extensions: ['html'] }));
app.use('/', express.static(config.frontendDir, { extensions: ['html'] }));

// ---------- Xatolar ----------
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Serverda xatolik' : err.message });
});

await initSchema();
await (await import('./sales.js')).migrateProcess();

// Baza bo'sh bo'lsa, ogohlantiramiz
if (!(await get('SELECT id FROM users LIMIT 1'))) {
  console.warn('⚠ Bazada foydalanuvchi yo‘q. Avval demo ma’lumotlarni yuklang:  npm run seed');
}

app.listen(config.port, config.host, async () => {
  console.log(`✔ Airoconcept API:   http://localhost:${config.port}/api/health`);
  console.log(`✔ Admin panel:       http://localhost:${config.port}/admin`);
  console.log(`✔ Sayt (lid formasi): http://localhost:${config.port}/`);
  await startAgent(config.agentIntervalSec);
  // Telegram bot: token adminkadagi Sozlamalardan (yoki .env BOT_TOKEN)
  await loadTelegramSettings();
  await restartBot();
  startReportScheduler(); // AI kunlik hisobot (belgilangan vaqtda Telegram'ga)
});
