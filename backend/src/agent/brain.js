// AI agent: tizimni kuzatadi -> tavsiya/so'rov yaratadi -> tasdiqlansa bajaradi.
// Hozir qoidalar asosida ishlaydi (internetsiz, bepul). Keyin LLM (Claude/GPT) ulansa,
// matnlarni yozish va qaror qabul qilish shu yerga qo'shiladi — harakatlar baribir
// shu (await execute()) orqali, rollar va audit bilan cheklangan holda bajariladi.
import { all, get, run, tx, nowIso } from '../db/index.js';
import { bus, broadcast, emit } from '../events.js';
import { waitingDays, orderView, taskView, nextOrderNumber, agentUser, mln, startOfToday, LEAD_STAGES } from '../domain.js';
import { hasPerm } from '../auth.js';
import { getAiConfig } from './config.js';

const HOUR = 3_600_000;

async function exists(dedupKey) {
  return (await get(
    `SELECT id FROM suggestions WHERE dedup_key = ? AND (
       status = 'pending'
       OR (status = 'dismissed' AND resolved_at > ?)
       OR (status = 'done' AND resolved_at > ?))`,
    dedupKey, new Date(Date.now() - 24 * HOUR).toISOString(), new Date(Date.now() - 72 * HOUR).toISOString(),
  ));
}

/** Tavsiya yaratish. Mustaqillik darajasi: off — yaratilmaydi, auto — agent o'zi bajaradi, suggest — tasdiq kutadi */
export async function suggest(s) {
  const cfg = await getAiConfig();
  const mode = cfg.autonomy[s.action_type] || 'suggest';
  if (mode === 'off') return false;
  if ((await exists(s.dedup_key))) return false;
  const { id } = await run(
    `INSERT INTO suggestions (scope, kind, tone, text, action_label, action_type, payload, dedup_key) VALUES (?,?,?,?,?,?,?,?)`,
    s.scope, s.kind, s.tone, s.text, s.action_label, s.action_type, JSON.stringify(s.payload || {}), s.dedup_key,
  );
  if (mode === 'auto') {
    try { await execute(id, await agentUser(), { system: true }); } catch (e) { console.error('[agent auto]', e.message); }
  } else if (cfg.enabled && s.action_type === 'reply_lead') {
    // AI yoqilgan bo'lsa: mijozga javob qoralamasini LLM yozadi
    import('./ai.js').then((m) => m.enrichSuggestion(id)).catch((e) => console.error('[ai enrich]', e.message));
  }
  return id;
}

const workerByTitle = async (word) => (await get(`SELECT * FROM users WHERE role = 'worker' AND active = 1 AND title LIKE ? LIMIT 1`, `%${word}%`));
const at = (dayOffset, h, m = 0) => { const d = startOfToday(); d.setDate(d.getDate() + dayOffset); d.setHours(h, m, 0, 0); return d.toISOString(); };

/** Sharti endi to'g'ri bo'lmagan tavsiyalarni yopish (masalan, vazifa allaqachon bajarilgan) */
async function cleanup() {
  let n = 0;
  for (const s of (await all(`SELECT * FROM suggestions WHERE status = 'pending'`))) {
    const p = JSON.parse(s.payload || '{}');
    let valid = true;
    if (s.action_type === 'reply_lead') {
      const l = (await get('SELECT * FROM leads WHERE id = ?', p.leadId));
      valid = !!l && waitingDays(l) >= 1;
    } else if (s.action_type === 'book_measure') {
      valid = !!(await get(`SELECT id FROM leads WHERE id = ? AND stage = 'contacted'`, p.leadId));
    } else if (s.action_type === 'create_order') {
      valid = !!(await get(`SELECT id FROM leads WHERE id = ? AND stage = 'contract'`, p.leadId)) && !(await get('SELECT id FROM orders WHERE lead_id = ?', p.leadId));
    } else if (s.action_type === 'pause_campaign') {
      valid = !!(await get(`SELECT id FROM ad_campaigns WHERE id = ? AND status = 'ACTIVE'`, p.campaignId));
    } else if (s.action_type === 'remind_debt') {
      const o = (await get('SELECT * FROM orders WHERE id = ?', p.orderId));
      valid = !!o && orderView(o).overdue && !(await get(`SELECT id FROM tasks WHERE order_id = ? AND done = 0 AND title LIKE 'Qoldiq%'`, o.id));
    } else if (s.action_type === 'nudge_task') {
      valid = !!(await get('SELECT id FROM tasks WHERE id = ? AND done = 0 AND due_at < ?', p.taskId, startOfToday().toISOString()));
    }
    if (!valid) { (await run(`UPDATE suggestions SET status = 'done', resolved_at = ? WHERE id = ?`, nowIso(), s.id)); n++; }
  }
  return n;
}

/** Tizimni ko'zdan kechirish: yangi tavsiyalar va xarid so'rovlari */
let scanRunning = false;
export async function scan() {
  if (scanRunning) return 0;
  scanRunning = true;
  try {
  const agent = (await agentUser());
  const cleaned = (await cleanup());
  let created = 0;

  // 1) Javobsiz qolgan lidlar
  for (const l of (await all(`SELECT * FROM leads WHERE stage IN ('new','contacted')`))) {
    const d = waitingDays(l);
    if (d >= 1 && (await suggest({
      scope: 'crm', kind: 'JAVOB KUTILMOQDA', tone: 'red',
      text: `${l.name} ${d} kundan beri javob olmadi. «${l.item}» bo‘yicha javob qoralamasi tayyor.`,
      action_label: 'Yuborish', action_type: 'reply_lead', payload: { leadId: l.id }, dedup_key: `reply:${l.id}:${l.last_contact_at || l.created_at}`,
    }))) created++;
  }

  // 2) Issiq lid -> o'lchovga yozish
  for (const l of (await all(`SELECT * FROM leads WHERE stage = 'contacted' AND temp = 'hot'`))) {
    if ((await suggest({
      scope: 'crm', kind: 'ISSIQ LID', tone: 'orange',
      text: `${l.name} — issiq lid («${l.item}»). Ertaga o‘lchovga yozib qo‘yishni tavsiya qilaman.`,
      action_label: 'O‘lchovga yozish', action_type: 'book_measure', payload: { leadId: l.id }, dedup_key: `measure:${l.id}`,
    }))) created++;
  }

  // 3) Shartnoma bosqichidagi, lekin buyurtmasi ochilmagan lidlar
  for (const l of (await all(`SELECT l.* FROM leads l LEFT JOIN orders o ON o.lead_id = l.id WHERE l.stage = 'contract' AND o.id IS NULL`))) {
    if ((await suggest({
      scope: 'crm', kind: 'SHARTNOMA', tone: 'green',
      text: `${l.name} bilan shartnoma tuzildi (${mln(l.sum)} so‘m). ERP’da buyurtma ochib, loyiha vazifasini dizaynerga beraymi?`,
      action_label: 'Buyurtma ochish', action_type: 'create_order', payload: { leadId: l.id }, dedup_key: `order:${l.id}`,
    }))) created++;
  }

  // 4) Omborda kam qolgan material -> xarid so'rovi (egasining tasdig'iga)
  for (const s of (await all(`SELECT * FROM stock_items WHERE qty < min_qty`))) {
    const pending = (await get(`SELECT id FROM purchase_requests WHERE stock_item_id = ? AND status = 'pending'`, s.id));
    if (pending) continue;
    const qty = s.max_qty - s.qty;
    const sum = qty * s.unit_price;
    const r = (await run(
      `INSERT INTO purchase_requests (stock_item_id, title, text, supplier, qty, sum, created_by) VALUES (?,?,?,?,?,?,?)`,
      s.id, `${s.name} — xarid so‘rovi`,
      `Qoldiq ${s.qty} ${s.unit}, minimal ${s.min_qty} ${s.unit}. ${s.supplier ? `«${s.supplier}»dan ` : ''}${qty} ${s.unit} olish taklif qilinadi.`,
      s.supplier, qty, sum, agent.id,
    ));
    emit('purchase.requested', { actor: agent, entity: 'purchase', entityId: r.id, details: `${s.name}: ${qty} ${s.unit}`, scope: 'erp' });
    created++;
  }

  // 5) Muddati o'tgan qarzlar
  for (const o of (await all(`SELECT * FROM orders WHERE paid < total`)).map(orderView).filter((o) => o.overdue)) {
    const hasTask = (await get(`SELECT id FROM tasks WHERE order_id = ? AND done = 0 AND title LIKE 'Qoldiq%'`, o.id));
    if (!hasTask && (await suggest({
      scope: 'erp', kind: 'QARZDORLIK', tone: 'red',
      text: `${o.number} ${o.client_name}: ${mln(o.rest)} so‘m qoldiq to‘lov muddati o‘tgan. Sotuv menejeriga eslatish vazifasini ochaymi?`,
      action_label: 'Vazifa ochish', action_type: 'remind_debt', payload: { orderId: o.id }, dedup_key: `debt:${o.id}`,
    }))) created++;
  }

  // 6) Kechikayotgan vazifalar
  for (const t of (await all(`SELECT t.*, u.name AS assignee_name FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id WHERE t.done = 0 AND t.due_at < ?`, startOfToday().toISOString()))) {
    if ((await suggest({
      scope: 'coord', kind: 'KECHIKISH', tone: 'red',
      text: `«${t.title}» (${t.assignee_name || 'mas’ul yo‘q'}) kechikmoqda. Xodimga Telegram orqali eslatma yuborib, muddatni ertaga 12:00 ga ko‘chiraymi?`,
      action_label: 'Eslatish', action_type: 'nudge_task', payload: { taskId: t.id }, dedup_key: `late:${t.id}`,
    }))) created++;
  }

  const som = (v) => `${Math.round(v).toLocaleString('ru-RU').replace(/\u00a0/g, ' ')} so‘m`;
  // 7) Reklama: pul ketayapti, lid yo'q yoki lid narxi o'rtachadan 2 baravar qimmat
  const camps = await all(`SELECT a.*, (SELECT COUNT(*) FROM leads l WHERE l.campaign_id = a.id) AS crm_leads FROM ad_campaigns a WHERE a.platform = 'meta' AND a.status = 'ACTIVE' AND a.spend > 0`);
  const withLeads = camps.map((c) => ({ ...c, n: Math.max(Number(c.crm_leads), Number(c.platform_leads)) }));
  const tot = withLeads.reduce((a, c) => ({ s: a.s + Number(c.spend), n: a.n + c.n }), { s: 0, n: 0 });
  const avgCpl = tot.n ? tot.s / tot.n : 0;
  for (const c of withLeads) {
    const spend = Number(c.spend);
    const cpl = c.n ? spend / c.n : null;
    const bad = (!c.n && avgCpl && spend >= avgCpl * 2) || (cpl && avgCpl && cpl >= avgCpl * 2 && withLeads.length > 1);
    if (!bad) continue;
    if ((await suggest({
      scope: 'ads', kind: 'QIMMAT REKLAMA', tone: 'orange',
      text: c.n
        ? `«${c.name}»: 1 ta lid ${som(cpl)} ga tushmoqda — o‘rtachadan (${som(avgCpl)}) ${Math.round(cpl / avgCpl * 10) / 10} baravar qimmat. Kampaniyani to‘xtatib, byudjetni samaraliroqqa o‘tkazishni tavsiya qilaman.`
        : `«${c.name}»: ${som(spend)} sarflandi, lekin birorta ham lid kelmadi. Kampaniyani to‘xtataymi?`,
      action_label: 'To‘xtatish', action_type: 'pause_campaign', payload: { campaignId: c.id }, dedup_key: `pause:${c.id}:${Math.round(spend / 100000)}`,
    }))) created++;
  }

  if (created || cleaned) broadcast('change', { type: 'agent.scan', scope: 'all', message: null });
  return created;
  } finally {
    scanRunning = false;
  }
}

/** Tavsiyani bajarish (foydalanuvchi tasdiqlagandan keyin) */
export async function execute(id, user, opts = {}) {
  const s = (await get('SELECT * FROM suggestions WHERE id = ?', id));
  if (!s) throw httpError(404, 'Tavsiya topilmadi');
  if (s.status !== 'pending') throw httpError(409, 'Bu tavsiya allaqachon hal qilingan');
  if (!opts.system && !hasPerm(user, s.scope)) throw httpError(403, 'Bu tavsiyani bajarishga ruxsatingiz yo‘q');
  const p = JSON.parse(s.payload || '{}');
  const agent = (await agentUser());
  let message = 'Bajarildi';

  (await tx(async () => {
    switch (s.action_type) {
      case 'reply_lead': {
        const l = (await get('SELECT * FROM leads WHERE id = ?', p.leadId));
        if (!l) break;
        (await run(`UPDATE leads SET last_contact_at = ?, stage = CASE WHEN stage = 'new' THEN 'contacted' ELSE stage END, updated_at = ? WHERE id = ?`, nowIso(), nowIso(), l.id));
        message = `${l.name}ga javob yuborildi (${l.source})`;
        break;
      }
      case 'book_measure': {
        const l = (await get('SELECT * FROM leads WHERE id = ?', p.leadId));
        if (!l) break;
        (await run(`UPDATE leads SET stage = 'measure', last_contact_at = ?, updated_at = ? WHERE id = ?`, nowIso(), nowIso(), l.id));
        const m = (await workerByTitle('O‘lchov')) || (await workerByTitle('lchov'));
        (await run(`INSERT INTO tasks (title, assignee_id, due_at, hours, created_by) VALUES (?,?,?,?,?)`, `O‘lchov olish — ${l.name} (${l.item})`, m?.id ?? null, at(1, 10), 2, agent.id));
        message = `${l.name} «O‘lchov» bosqichiga o‘tdi, ${m?.name || 'o‘lchovchi'}ga ertaga 10:00 ga vazifa berildi`;
        break;
      }
      case 'create_order': {
        const l = (await get('SELECT * FROM leads WHERE id = ?', p.leadId));
        if (!l) break;
        const number = (await nextOrderNumber());
        const due = new Date(Date.now() + 30 * 24 * HOUR).toISOString();
        const r = (await run(`INSERT INTO orders (number, lead_id, client_name, client_phone, item, stage, total, paid, due_date) VALUES (?,?,?,?,?,'design',?,0,?)`,
          number, l.id, l.name, l.phone, l.item, l.sum, due));
        const d = (await workerByTitle('Dizayner'));
        (await run(`INSERT INTO tasks (title, order_id, assignee_id, due_at, hours, created_by) VALUES (?,?,?,?,?,?)`, `3D loyiha tayyorlash`, r.id, d?.id ?? null, at(2, 12), 4, agent.id));
        message = `${number} buyurtma ochildi, loyiha ${d?.name || 'dizayner'}ga topshirildi`;
        break;
      }
      case 'remind_debt': {
        const o = (await get('SELECT * FROM orders WHERE id = ?', p.orderId));
        if (!o) break;
        const lead = o.lead_id ? (await get('SELECT manager_id FROM leads WHERE id = ?', o.lead_id)) : null;
        const mgr = lead?.manager_id || (await get(`SELECT id FROM users WHERE role = 'sales' LIMIT 1`))?.id;
        (await run(`INSERT INTO tasks (title, order_id, assignee_id, due_at, hours, created_by) VALUES (?,?,?,?,?,?)`, `Qoldiq to‘lovni eslatish`, o.id, mgr, at(0, 18), 1, agent.id));
        message = `${o.number} bo‘yicha qarz eslatish vazifasi ochildi`;
        break;
      }
      case 'nudge_task': {
        const t = (await get('SELECT * FROM tasks WHERE id = ?', p.taskId));
        if (!t) break;
        (await run('UPDATE tasks SET due_at = ? WHERE id = ?', at(1, 12), t.id));
        message = 'Xodimga eslatma yuborildi, muddat ertaga 12:00 ga ko‘chirildi';
        break;
      }
      case 'create_task': {
        const r = await run(`INSERT INTO tasks (title, order_id, assignee_id, due_at, hours, created_by) VALUES (?,?,?,?,?,?)`,
          p.title, p.orderId || null, p.assigneeId || null, p.dueAt || at(0, 18), p.hours || 2, agent.id);
        message = `Vazifa yaratildi: «${p.title}»${p.assigneeName ? ` — ${p.assigneeName}` : ''}`;
        void r;
        break;
      }
      case 'move_lead': {
        const l = (await get('SELECT * FROM leads WHERE id = ?', p.leadId));
        if (!l) break;
        (await run('UPDATE leads SET stage = ?, last_contact_at = ?, updated_at = ? WHERE id = ?', p.stage, nowIso(), nowIso(), l.id));
        message = `${l.name} «${LEAD_STAGES.find((x) => x.id === p.stage)?.name || p.stage}» bosqichiga o‘tkazildi`;
        break;
      }
      case 'pause_campaign': {
        const { setCampaignStatus } = await import('../meta/graph.js');
        const c = await setCampaignStatus(p.campaignId, 'PAUSED');
        message = `Reklama to‘xtatildi: «${c.name}»`;
        break;
      }
      default: throw httpError(400, 'Noma’lum harakat');
    }
    (await run(`UPDATE suggestions SET status = 'done', resolved_by = ?, resolved_at = ? WHERE id = ?`, user.id, nowIso(), s.id));
  }));

  emit(opts.system ? 'agent.auto' : 'agent.executed', { actor: user, entity: 'suggestion', entityId: s.id, details: `${s.action_type}: ${message}`, scope: 'all', message: opts.system ? `🤖 ${message}` : message });
  return { message };
}

export async function dismiss(id, user) {
  const s = (await get('SELECT * FROM suggestions WHERE id = ?', id));
  if (!s || s.status !== 'pending') throw httpError(404, 'Tavsiya topilmadi');
  (await run(`UPDATE suggestions SET status = 'dismissed', resolved_by = ?, resolved_at = ? WHERE id = ?`, user.id, nowIso(), id));
  emit('agent.dismissed', { actor: user, entity: 'suggestion', entityId: id, scope: s.scope });
}

/** Koordinator uchun qisqa xulosa (agent "ovozi") */
export async function summary() {
  const tasks = (await all(`SELECT t.*, u.name AS assignee_name, o.number, o.client_name FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN orders o ON o.id = t.order_id WHERE t.done = 0`)).map(taskView);
  const late = tasks.filter((t) => t.status === 'late');
  const today = tasks.filter((t) => t.status === 'today');
  const purchases = (await all(`SELECT * FROM purchase_requests WHERE status = 'pending'`));
  const parts = [];
  if (late.length) {
    const t = late[0];
    parts.push(`${late.length} ta vazifa kechikmoqda${t ? `, eng muhimi: «${t.title}»${t.number ? ` (${t.number} ${t.client_name})` : ''} — ${t.assignee_name || 'mas’ul yo‘q'}` : ''}.`);
  } else parts.push('Kechikayotgan vazifa yo‘q.');
  if (purchases.length) parts.push(`${purchases.length} ta xarid so‘rovi ERP’da tasdig‘ingizni kutmoqda (${purchases.map((p) => p.title.split(' — ')[0]).join(', ')}).`);
  parts.push(`Bugun yana ${today.length} ta vazifa bajarilishi kerak.`);
  return { text: parts.join(' '), purchasesPending: purchases.length };
}

export function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

/** Agentni ishga tushirish: davriy + har hodisadan keyin */
export async function startAgent(intervalSec) {
  let timer = null;
  const schedule = () => { clearTimeout(timer); timer = setTimeout(async () => { try { await scan(); } catch (e) { console.error('[agent]', e.message); } }, 400); };
  bus.on('domain', (e) => { if (e.type !== 'purchase.requested') schedule(); });
  setInterval(async () => { try { await scan(); } catch (e) { console.error('[agent]', e.message); } }, intervalSec * 1000);
  const n = await scan();
  console.log(`[agent] ishga tushdi, ${n} ta yangi tavsiya/so‘rov`);
}

export { LEAD_STAGES };
