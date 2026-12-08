// Rahbar botiga ogohlantirishlar:
//  * tasdiqlash so'rovlari (xarid, AI agent tavsiyasi, xodimning kirish so'rovi) — darhol, tugmalari bilan;
//  * tizimdagi o'zgarishlar (kim nima qildi) — 20 soniyalik to'plam bo'lib, bitta xabarda.
// Har bir rahbar/super admin toifalarni rahbar botining «🔔 Ogohlantirishlar» bo'limida yoqib-o'chiradi.
import { all, get } from '../../db/index.js';
import { bus } from '../../core/events.js';
import { isBoss, ROLES } from '../../core/auth.js';
import { sendBossMessage, bossState, escHtml } from '../../core/telegram.js';
import { notifyPrefs } from './service.js';
import { mln } from '../../rules/domain.js';

const LABELS = {
  'lead.created': 'yangi lid', 'lead.updated': 'lidni tahrirladi', 'lead.stage_changed': 'lid bosqichini o‘zgartirdi', 'lead.contact': 'aloqa natijasini yozdi',
  'order.created': 'buyurtma ochdi', 'sale.won': 'sotuvni yakunladi', 'order.stage_changed': 'ishlab chiqarish bosqichini o‘tkazdi',
  'order.qc_passed': 'sifat nazoratidan o‘tkazdi', 'order.qc_failed': 'nuqson qayd qildi', 'order.act_signed': 'qabul hujjatini rasmiylashtirdi',
  'order.reassigned': 'bosqich mas’ulini o‘zgartirdi', 'payment.received': 'to‘lov qabul qildi', 'transaction.created': 'kassaga yozuv qo‘shdi',
  'task.created': 'vazifa berdi', 'task.updated': 'vazifani tahrirladi', 'task.deleted': 'vazifani o‘chirdi', 'task.done': 'vazifani bajardi',
  'purchase.approved': 'xaridni tasdiqladi', 'purchase.rejected': 'xaridni rad etdi',
  'stock.created': 'omborga material qo‘shdi', 'stock.moved': 'ombor harakati qildi', 'stock.updated': 'materialni tahrirladi',
  'user.created': 'xodim qo‘shdi', 'user.updated': 'xodimni tahrirladi', 'user.activated': 'xodimni faollashtirdi', 'user.deactivated': 'xodimni faolsizlantirdi',
  'user.password_set': 'parol berdi', 'user.credentials_self': 'login/parolini o‘zgartirdi', 'user.telegram_linked': 'Telegram’ni bog‘ladi',
  'access.approved': 'kirishga ruxsat berdi', 'access.rejected': 'kirish so‘rovini rad etdi',
  'agent.executed': 'agent tavsiyasini bajardi', 'agent.auto': 'avtomatik bajardi', 'agent.dismissed': 'tavsiyani rad etdi',
  'settings.meta': 'Meta sozlamasini o‘zgartirdi', 'settings.telegram': 'Telegram sozlamasini o‘zgartirdi', 'ai.config': 'AI sozlamasini o‘zgartirdi',
  'inbox.rules': 'avto-javobni o‘zgartirdi', 'ads.sync': 'reklamani yangiladi', 'ads.status': 'kampaniya holatini o‘zgartirdi', 'meta.leadgen': 'Lead Ads lidi keldi',
  'demo.filled': 'demo ma’lumot qo‘shdi', 'demo.cleared': 'demo ma’lumotni o‘chirdi',
};
// Shovqin: ogohlantirish yuborilmaydi
const SKIP = new Set(['auth.login', 'purchase.requested', 'access.requested', 'access.updated', 'ads.click']);

function category(e) {
  const t = e.type;
  if (t.startsWith('agent.')) return 'agent';
  if (t.startsWith('user.') || t.startsWith('access.')) return 'users';
  if (t.startsWith('settings.') || t.startsWith('ai.') || t.startsWith('demo.') || t === 'inbox.rules') return 'settings';
  if (t.startsWith('ads.') || t.startsWith('meta.') || t.startsWith('inbox.') || t.startsWith('message.')) return 'ads';
  if (t.startsWith('lead.') || t.startsWith('sale.')) return 'crm';
  if (t.startsWith('task.')) return 'coord';
  if (t.startsWith('order.') || t.startsWith('payment.') || t.startsWith('transaction.') || t.startsWith('stock.') || t.startsWith('purchase.')) return 'erp';
  return e.scope === 'crm' ? 'crm' : e.scope === 'coord' ? 'coord' : e.scope === 'users' ? 'users' : 'erp';
}

async function recipients(cat) {
  if (!bossState().token) return [];
  const users = (await all(`SELECT * FROM users WHERE active = 1 AND telegram_id IS NOT NULL`)).filter(isBoss);
  const out = [];
  for (const u of users) if ((await notifyPrefs(u.id))[cat]) out.push(u);
  return out;
}

// ---------------------------------------------------------------- Tasdiqlash kartochkalari
const kb = (rows) => ({ reply_markup: { inline_keyboard: rows } });

export async function sendPurchaseCard(p, to = null) {
  const list = to ? [to] : await recipients('approvals');
  for (const u of list) {
    await sendBossMessage(u.telegram_id, `🧾 <b>Xarid tasdig‘i kerak</b>\n${escHtml(p.title)}\n${escHtml(p.text || '')}\n💰 ${mln(p.sum)} so‘m`,
      kb([[{ text: '✅ Tasdiqlash', callback_data: `ap:pur:${p.id}:ok` }, { text: '✖️ Rad etish', callback_data: `ap:pur:${p.id}:no` }]]));
  }
}

export async function sendSuggestionCard(s, to = null) {
  const list = to ? [to] : await recipients('approvals');
  for (const u of list) {
    await sendBossMessage(u.telegram_id, `🤖 <b>${escHtml(s.kind || 'Agent tavsiyasi')}</b>\n${escHtml(s.text)}`,
      kb([[{ text: `✅ ${s.action_label || 'Bajarish'}`, callback_data: `ap:sug:${s.id}:ok` }, { text: '✖️ Bekor', callback_data: `ap:sug:${s.id}:no` }]]));
  }
}

/** Rahbar boti so'rovi: kim ekanini tanlash tugmalari (faqat rahbar hal qiladi) */
export function bossRequestCard(r) {
  const name = [r.first_name, r.last_name].filter(Boolean).join(' ') || 'Noma’lum';
  const text = `👑 <b>Rahbar botiga kirish so‘rovi</b>\n${escHtml(name)}${r.username ? ` (@${escHtml(r.username)})` : ''}\nTelegram ID: <code>${escHtml(r.telegram_id)}</code>\n\nBu kim? Mavjud xodimga bog‘lang yoki yangi super admin qiling. Login-parol kerak emas — kirish Telegram ID orqali.`;
  return {
    text,
    rows: [
      [{ text: '🔗 Mavjud xodimga bog‘lash', callback_data: `bq:${r.id}:pick:0` }],
      [{ text: '➕ Yangi super admin', callback_data: `bq:${r.id}:new` }, { text: '✖️ Rad etish', callback_data: `bq:${r.id}:no` }],
    ],
  };
}

export async function sendAccessCard(r, to = null) {
  if (r.kind === 'boss') {
    const owners = to ? [to] : (await all(`SELECT * FROM users WHERE active = 1 AND role = 'owner' AND telegram_id IS NOT NULL`));
    const c = bossRequestCard(r);
    for (const u of owners) await sendBossMessage(u.telegram_id, c.text, kb(c.rows));
    return;
  }
  const list = to ? [to] : await recipients('approvals');
  const name = [r.first_name, r.last_name].filter(Boolean).join(' ') || 'Noma’lum';
  const roles = Object.entries(ROLES).filter(([k]) => k !== 'owner');
  const rows = [];
  for (let i = 0; i < roles.length; i += 2) rows.push(roles.slice(i, i + 2).map(([k, v]) => ({ text: `➕ ${v}`, callback_data: `ap:acc:${r.id}:${k}` })));
  rows.push([{ text: '✖️ Rad etish', callback_data: `ap:acc:${r.id}:no` }]);
  for (const u of list) {
    await sendBossMessage(u.telegram_id, `🔔 <b>Yangi xodim kirish so‘rovi</b>\n${escHtml(name)}${r.username ? ` (@${escHtml(r.username)})` : ''}${r.phone ? `\n📱 ${escHtml(r.phone)}` : ''}\n\nRolni tanlang — login va parol xodimga avtomatik yuboriladi.`, kb(rows));
  }
}

// ---------------------------------------------------------------- O'zgarishlar to'plami
const BATCH_MS = 20_000;
let batch = [];
let timer = null;

async function flush() {
  timer = null;
  const items = batch; batch = [];
  if (!items.length) return;
  const byCat = new Map();
  for (const e of items) { const c = category(e); if (!byCat.has(c)) byCat.set(c, []); byCat.get(c).push(e); }
  const users = bossState().token ? (await all(`SELECT * FROM users WHERE active = 1 AND telegram_id IS NOT NULL`)).filter(isBoss) : [];
  for (const u of users) {
    const prefs = await notifyPrefs(u.id);
    // o'zi qilgan ishlar haqida o'ziga xabar bermaymiz
    const lines = [];
    for (const [c, list] of byCat) {
      if (!prefs[c]) continue;
      for (const e of list) if (e.actor?.id !== u.id) lines.push(line(e));
    }
    if (!lines.length) continue;
    const shown = lines.slice(0, 25);
    await sendBossMessage(u.telegram_id, `🔔 <b>O‘zgarishlar</b>\n${shown.join('\n')}${lines.length > shown.length ? `\n…va yana ${lines.length - shown.length} ta` : ''}`);
  }
}

function line(e) {
  const who = escHtml(e.actor?.name || 'Tizim');
  if (e.message) return `• ${escHtml(e.message)}${e.actor?.name ? ` — <i>${who}</i>` : ''}`;
  return `• <b>${who}</b> ${escHtml(LABELS[e.type] || e.type)}${e.details ? `: ${escHtml(String(e.details).slice(0, 120))}` : ''}`;
}

/** Server ishga tushganda bir marta chaqiriladi */
export function startBossNotifications() {
  bus.on('domain', (e) => {
    void (async () => {
      try {
        if (!bossState().token) return;
        if (e.type === 'purchase.requested' && e.entityId) {
          const p = await get(`SELECT * FROM purchase_requests WHERE id = ? AND status = 'pending'`, e.entityId);
          if (p) await sendPurchaseCard(p);
        } else if (e.type === 'access.requested' && e.entityId) {
          const r = await get(`SELECT * FROM access_requests WHERE id = ? AND status = 'pending'`, e.entityId);
          if (r) await sendAccessCard(r);
        }
        if (SKIP.has(e.type)) return;
        batch.push(e);
        if (!timer) timer = setTimeout(() => { flush().catch((er) => console.error('[boss-notify]', er.message)); }, BATCH_MS);
      } catch (er) { console.error('[boss-notify]', er.message); }
    })();
  });
  // AI agentning yangi tavsiyasi (tasdiq kutadigan)
  bus.on('suggestion', ({ id }) => {
    void (async () => {
      try {
        const s = await get(`SELECT * FROM suggestions WHERE id = ? AND status = 'pending'`, id);
        if (s) await sendSuggestionCard(s);
      } catch (er) { console.error('[boss-notify]', er.message); }
    })();
  });
}
