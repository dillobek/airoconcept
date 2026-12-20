import express from 'express';
import { config } from './core/config.js';
import { get, initSchema } from './db/index.js';
import { requireAuth } from './core/auth.js';
import crmRouter from './modules/crm/routes.js';
import erpRouter from './modules/production/routes.js';
import coordRouter from './modules/coord/routes.js';
import usersRouter from './modules/users/routes.js';
import settingsRouter from './modules/settings/routes.js';
import clientRouter from './modules/crm/client-routes.js';
import dashboardRouter from './modules/dashboard/routes.js';
import { bossConnectionsRouter } from './modules/boss/connections.js';
import aiRouter from './modules/ai/routes.js';
import { startReportScheduler } from './modules/ai/ai.js';
import { loadTelegramSettings, loadBossSettings } from './core/telegram.js';
import { restartBot, restartBossBot } from './core/bot-runner.js';
import { startBossNotifications } from './modules/boss/notify.js';
import { authRouter, agentRouter, eventsRouter, publicRouter, botRouter } from './modules/system/routes.js';
import { startAgent } from './modules/ai/brain.js';
import { mcpRouter } from './modules/ai/codex-sub.js';
import { redirectHandler, trackerScript } from './modules/ads/links.js';
import { webhookRouter, inboxRouter, metaSettingsRouter } from './modules/inbox/routes.js';
import { adsRouter } from './modules/ads/routes.js';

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
app.use('/api/boss-connections', requireAuth, bossConnectionsRouter);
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
app.get('/', (req, res, next) => {
  if (!['sir.airoconcept.uz', 'my.airoconcept.uz'].includes(req.hostname)) return next();
  res.sendFile('index.html', { root: config.adminDir });
});
app.use('/admin', express.static(config.adminDir, { extensions: ['html'] }));
app.use('/', express.static(config.frontendDir, { extensions: ['html'] }));

// ---------- Xatolar ----------
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Serverda xatolik' : err.message });
});

await initSchema();
// CRM kanban ustunlari sozlamasi (nomi, rangi, tartibi, yashirilgani)
try {
  const { applyLeadStageConfig } = await import('./rules/process.js');
  const row = await get(`SELECT value FROM settings WHERE key = 'crm_stages'`);
  if (row?.value) applyLeadStageConfig(JSON.parse(row.value));
} catch (e) { console.error('[crm_stages]', e.message); }
await (await import('./modules/crm/sales.js')).migrateProcess();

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
  await loadBossSettings();
  await restartBot();
  // Rahbar boti: alohida token (Sozlamalar → Rahbar boti), tasdiqlar va o'zgarishlar ogohlantirishlari
  await restartBossBot();
  startBossNotifications();
  startReportScheduler(); // AI kunlik hisobot (belgilangan vaqtda Telegram'ga)
});
