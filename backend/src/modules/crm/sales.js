// Sotuv jarayoni: bosqich o'tishlari, aloqa natijalari, shartnoma → buyurtma, 70% avans → sotuv.
// Barcha qoidalar process.js'dagi sxemaga tayanadi; route'lar va AI agent shu funksiyalarni chaqiradi.
import { all, get, run, nowIso } from '../../db/index.js';
import { emit } from '../../core/events.js';
import { sendMessage, webAppKeyboard, escHtml } from '../../core/telegram.js';
import {
  LEAD_STAGE_IDS, leadStage, missingFor, NEED_LABELS, LOST_REASONS, OUTCOMES, FOLLOWUP_DAYS, MAX_CALL_ATTEMPTS, POSTPONE_DAYS,
  ADVANCE_SHARE, addWorkDays, POSITIONS,
} from '../../rules/process.js';
import { nextOrderNumber } from '../../rules/domain.js';

const H = 3_600_000;
const D = 24 * H;
export const httpError = (status, message) => Object.assign(new Error(message), { status });
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('ru-RU').replace(/\u00a0/g, ' ');
const at18 = (days) => { const d = new Date(Date.now() + days * D); d.setHours(18, 0, 0, 0); return d.toISOString(); };
const isHead = (u) => u?.role === 'owner';

// ---------------------------------------------------------------- Mas'ul tanlash
/** Lavozim bo'yicha eng kam band faol xodim */
export async function pickAssignee(positions = []) {
  for (const p of positions) {
    const u = await get(`SELECT u.id, u.name, u.telegram_id FROM users u
      LEFT JOIN tasks t ON t.assignee_id = u.id AND t.done = 0
      WHERE u.active = 1 AND u.position = ? GROUP BY u.id ORDER BY u.is_demo, COUNT(t.id), u.id LIMIT 1`, p);
    if (u) return u;
  }
  return null;
}

/** Xodimga Telegram orqali vazifa haqida xabar (ulangan bo'lsa) */
/** button: { text, route } — xabardagi tugma panelning aynan kerakli joyini ochadi (lid, vazifa) */
export async function notifyStaff(userId, text, button = { text: '📋 Vazifalarim', route: 'vazifalarim' }) {
  if (!userId) return;
  const u = await get('SELECT telegram_id FROM users WHERE id = ? AND active = 1', userId);
  if (u?.telegram_id) await sendMessage(u.telegram_id, text, webAppKeyboard(button.text, button.route)).catch(() => {});
}

export async function addTask({ title, assigneeId, dueAt, hours = 2, orderId = null, leadId = null, stage = null, by = null }) {
  const { id } = await run(`INSERT INTO tasks (title, order_id, lead_id, stage, assignee_id, due_at, hours, created_by) VALUES (?,?,?,?,?,?,?,?)`,
    title, orderId, leadId, stage, assigneeId || null, dueAt, hours, by);
  if (assigneeId) {
    const when = new Date(dueAt).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    void notifyStaff(assigneeId, `🆕 Yangi vazifa: <b>${escHtml(title)}</b>\nMuddat: ${when}`, { text: '📋 Vazifani ochish', route: `vazifalarim?task=${id}` });
  }
  return id;
}

export async function logActivity(leadId, user, kind, { outcome = null, text = null } = {}) {
  await run('INSERT INTO lead_activities (lead_id, user_id, kind, outcome, text) VALUES (?,?,?,?,?)', leadId, user?.id ?? null, kind, outcome, text);
}

// ---------------------------------------------------------------- Bosqich o'tishi
/**
 * Lidni bosqichga o'tkazish. Qoidalar:
 *  - kerakli maydonlar to'ldirilmagan bo'lsa — rad (rahbar force bilan o'tkaza oladi)
 *  - "70% avans — sotuv" bosqichiga faqat avans tushganda o'tiladi
 *  - "Yo'qotilgan" uchun sabab majburiy
 * Har bir o'tishda: mas'ul, keyingi harakat va muddat avtomatik qo'yiladi.
 */
export async function moveLead(leadId, stage, user, { force = false, reason = null, note = null, silent = false } = {}) {
  const l = await get('SELECT * FROM leads WHERE id = ?', leadId);
  if (!l) throw httpError(404, 'Lid topilmadi');
  if (stage === l.stage) return l;
  if (stage !== 'lost' && !LEAD_STAGE_IDS.includes(stage)) throw httpError(400, 'Bosqich noto‘g‘ri');

  if (stage === 'lost') {
    if (!LOST_REASONS[reason]) throw httpError(400, 'Yo‘qotish sababini tanlang');
  } else if (stage === 'won') {
    const o = await get('SELECT total, paid FROM orders WHERE lead_id = ?', l.id);
    if (!o || Number(o.paid) < Math.round(Number(o.total) * ADVANCE_SHARE)) throw httpError(400, '«Sotuv» bosqichi 70% avans tushganda avtomatik qo‘yiladi. Avval avansni kiriting.');
  } else {
    const miss = missingFor(stage, l);
    if (miss.length && !(force && isHead(user))) {
      throw httpError(400, `«${leadStage(stage).name}» bosqichi uchun to‘ldiring: ${miss.map((k) => NEED_LABELS[k] || k).join(', ')}`);
    }
  }

  const now = nowIso();
  const set = { stage, stage_at: now, updated_at: now };
  let next = null; // [matn, muddat]
  const task = [];

  switch (stage) {
    case 'contacted':
      if (!l.last_contact_at) set.last_contact_at = now;
      next = ['O‘lchovga yozish (sana, vaqt, manzil)', at18(1)];
      break;
    case 'measure': {
      const measurer = l.measurer_id ? { id: l.measurer_id } : await pickAssignee(['measurer', 'project']);
      if (measurer) set.measurer_id = measurer.id;
      set.measure_confirmed = 0;
      const mAt = new Date(l.measure_at);
      const confirmAt = new Date(Math.max(Date.now() + 30 * 60_000, mAt.getTime() - D));
      next = ['O‘lchovni mijoz bilan tasdiqlash (1 kun oldin)', confirmAt.toISOString()];
      task.push({ title: `O‘lchov — ${l.name}: ${l.measure_address || ''}`.trim(), assigneeId: measurer?.id, dueAt: mAt.toISOString(), hours: 2, leadId: l.id });
      break;
    }
    case 'measured':
      next = ['O‘lchov fayllarini CRM’ga yuklash va tekshirish', at18(0)];
      break;
    case 'design': {
      const designer = l.designer_id ? { id: l.designer_id } : await pickAssignee(['designer', 'constructor']);
      if (designer) set.designer_id = designer.id;
      const due = addWorkDays(new Date(), 3).toISOString();
      next = ['Dizayn, hisob-kitob va tijoriy taklif tayyorligini tekshirish', due];
      task.push({ title: `Dizayn/eskiz va komplektatsiya — ${l.name} (${l.item})`, assigneeId: designer?.id, dueAt: addWorkDays(new Date(), 2).toISOString(), hours: 6, leadId: l.id });
      const calc = await pickAssignee(['calculator', 'constructor']);
      if (calc) task.push({ title: `Narx hisoblash — ${l.name} (${l.item})`, assigneeId: calc.id, dueAt: due, hours: 4, leadId: l.id });
      break;
    }
    case 'offer':
      set.offer_sent_at = now; set.followups = 0;
      next = [`Follow-up #1 — taklif bo‘yicha fikrini bilish`, new Date(Date.now() + FOLLOWUP_DAYS[0] * D).toISOString()];
      break;
    case 'negotiation':
      if (!l.offer_sent_at) set.offer_sent_at = now;
      next = l.next_action_at && new Date(l.next_action_at) > new Date() ? null : ['E’tirozlar bo‘yicha qayta aloqa', at18(1)];
      break;
    case 'contract':
      next = ['70% avansni olish', at18(2)];
      break;
    case 'won':
      set.won_at = now;
      next = ['Ishlab chiqarish jarayonini kuzatish', at18(7)];
      break;
    case 'lost':
      set.lost_reason = reason; set.lost_note = note || null; set.lost_from = l.stage;
      // raqobatchi / remont: keyinroq qayta aloqa uchun eslatma qoladi
      next = reason === 'competitor' ? ['Keyingi loyiha bo‘yicha qayta aloqa', at18(180)]
        : reason === 'not_ready' ? ['Remont tugadimi — qayta aloqa', at18(60)] : [null, null];
      break;
    default: // rahbar qo'shgan ustun: keyingi harakat bo'sh qolmasin
      next = [`«${leadStage(stage).name}» bo‘yicha keyingi harakat`, at18(1)];
      break;
  }
  if (next) { set.next_action = next[0]; set.next_action_at = next[1]; }
  if (stage !== 'lost' && l.stage === 'lost') { set.lost_reason = null; set.lost_note = null; }

  const cols = Object.keys(set);
  await run(`UPDATE leads SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => set[c]), l.id);
  for (const t of task) await addTask({ ...t, by: user?.id ?? null });
  if (stage === 'lost') await run(`UPDATE tasks SET done = 1, done_at = ? WHERE lead_id = ? AND done = 0`, now, l.id);
  if (stage === 'contract') await ensureOrderForLead(l.id, user);

  const label = stage === 'lost' ? `Yo‘qotildi: ${LOST_REASONS[reason]}${note ? ` — ${note}` : ''}` : `«${leadStage(l.stage).name}» → «${leadStage(stage).name}»`;
  await logActivity(l.id, user, 'stage', { outcome: stage, text: label });
  if (!silent) {
    emit('lead.stage_changed', {
      actor: user, entity: 'lead', entityId: l.id, scope: 'crm', details: `${l.stage} -> ${stage}${reason ? ` (${reason})` : ''}`,
      message: `${l.name} → «${leadStage(stage).name}»`,
    });
  }
  return get('SELECT * FROM leads WHERE id = ?', l.id);
}

// ---------------------------------------------------------------- Aloqa natijasi
/**
 * Har bir qo'ng'iroq/xabar natijasi qayd qilinadi va keyingi harakat qo'yiladi:
 *  - ko'tarmadi: 3–4 urinish (+2 soatdan), 3-urinishda xabar, keyin follow-up
 *  - keyinga qoldirildi (remont tayyor emas): 30/60/90 kundan keyin aloqa
 *  - taklifdan keyin: follow-up 1/3/7/14-kunlar
 */
export async function recordContact(leadId, user, { outcome, text, nextAction, nextActionAt, postponeDays } = {}) {
  const l = await get('SELECT * FROM leads WHERE id = ?', leadId);
  if (!l) throw httpError(404, 'Lid topilmadi');
  if (!OUTCOMES[outcome]) throw httpError(400, 'Natija noto‘g‘ri');
  const now = nowIso();
  const set = { updated_at: now };
  let next = nextAction?.trim() && nextActionAt ? [nextAction.trim(), new Date(nextActionAt).toISOString()] : null;
  let autoText = '';

  if (outcome === 'no_answer') {
    const n = Number(l.attempts) + 1;
    set.attempts = n;
    if (!l.last_contact_at) set.last_contact_at = now; // 10 daqiqalik SLA: urinish qilindi
    if (!next) {
      if (n < 3) next = [`Qayta qo‘ng‘iroq (${n + 1}-urinish)`, new Date(Date.now() + 2 * H).toISOString()];
      else if (n < MAX_CALL_ATTEMPTS) next = [`Xabar yuborish va qayta qo‘ng‘iroq (${n + 1}-urinish)`, new Date(Date.now() + 3 * H).toISOString()];
      else next = ['Follow-up: xabar yozish, ertaga qayta urinish', at18(1)];
    }
    autoText = `${n}-urinish javobsiz`;
  } else if (outcome === 'postponed') {
    const days = POSTPONE_DAYS.includes(Number(postponeDays)) ? Number(postponeDays) : 30;
    set.readiness = 'not_ready'; set.attempts = 0; set.last_contact_at = now;
    next = [`Qayta aloqa: remont tayyormi? (${days} kun)`, at18(days)];
    autoText = `Keyinga qoldirildi — ${days} kundan keyin`;
  } else if (outcome === 'note') {
    // faqat izoh
  } else {
    set.attempts = 0; set.last_contact_at = now;
    if (['offer', 'negotiation'].includes(l.stage) && outcome !== 'message') {
      set.followups = Number(l.followups) + 1;
    }
    if (!next) {
      if (['offer', 'negotiation'].includes(l.stage)) {
        const k = Math.min(Number(set.followups ?? l.followups), FOLLOWUP_DAYS.length - 1);
        const base = new Date(l.offer_sent_at || now).getTime();
        const dueAt = Math.max(base + FOLLOWUP_DAYS[k] * D, Date.now() + 2 * H);
        next = [`Follow-up #${k + 1}`, new Date(dueAt).toISOString()];
      } else next = ['Qayta aloqa', at18(1)];
    }
  }
  if (next) { set.next_action = next[0]; set.next_action_at = next[1]; }
  const cols = Object.keys(set);
  await run(`UPDATE leads SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => set[c]), l.id);
  await logActivity(l.id, user, outcome === 'note' ? 'note' : 'outcome', { outcome, text: [autoText, text?.trim()].filter(Boolean).join('. ') || null });

  // Yangi lid bilan gaplashilgan bo'lsa — kvalifikatsiya bosqichiga
  // avtomatik o'tish — faqat ustun yashirilmagan bo'lsa (kanban sozlamasi)
  if (l.stage === 'new' && ['talked', 'meeting'].includes(outcome) && LEAD_STAGE_IDS.includes('contacted')) await moveLead(l.id, 'contacted', user, { silent: true });
  else if (l.stage === 'offer' && ['talked', 'meeting'].includes(outcome) && LEAD_STAGE_IDS.includes('negotiation')) await moveLead(l.id, 'negotiation', user, { silent: true });

  emit('lead.contact', { actor: user, entity: 'lead', entityId: l.id, scope: 'crm', details: `${outcome}${autoText ? `: ${autoText}` : ''}` });
  return get('SELECT * FROM leads WHERE id = ?', l.id);
}

// ---------------------------------------------------------------- Shartnoma → buyurtma → 70% avans
export async function ensureOrderForLead(leadId, user) {
  const l = await get('SELECT * FROM leads WHERE id = ?', leadId);
  const ex = await get('SELECT * FROM orders WHERE lead_id = ?', leadId);
  if (ex) {
    if (Number(l.sum) > 0 && Number(ex.total) !== Number(l.sum) && Number(ex.paid) === 0) await run('UPDATE orders SET total = ? WHERE id = ?', l.sum, ex.id);
    return ex;
  }
  const due = l.wanted_by ? new Date(l.wanted_by) : addWorkDays(new Date(), 30);
  // Raqam bir vaqtda ikki joyda band qilinsa (UNIQUE) — keyingisini olib qayta urinamiz
  let number; let id;
  for (let attempt = 0; ; attempt++) {
    number = await nextOrderNumber();
    try {
      ({ id } = await run(`INSERT INTO orders (number, lead_id, client_name, client_phone, item, stage, total, paid, due_date, stage_started_at) VALUES (?,?,?,?,?,'accepted',?,0,?,?)`,
        number, l.id, l.name, l.phone, l.item, Number(l.sum) || 0, due.toISOString(), nowIso()));
      break;
    } catch (e) {
      if (e.code !== '23505' || attempt >= 4) throw e;
      const again = await get('SELECT * FROM orders WHERE lead_id = ?', leadId); // parallel so'rov allaqachon ochgan bo'lsa
      if (again) return again;
    }
  }
  await logActivity(l.id, user, 'system', { text: `${number} buyurtma ochildi — 70% avans kutilmoqda (${fmt(Math.round(l.sum * ADVANCE_SHARE))} so‘m)` });
  emit('order.created', { actor: user, entity: 'order', entityId: id, details: `${number} ${l.name}`, scope: 'all', message: `📄 Shartnoma: ${l.name} — ${number}` });
  return get('SELECT * FROM orders WHERE id = ?', id);
}

/** Buyurtma bo'yicha to'lov: kassa + buyurtma; 70% yetganda — sotuv amalga oshdi va ishlab chiqarishga topshiriladi */
export async function recordPayment(orderId, user, { amount, method = 'karta' }) {
  const { tx } = await import('../../db/index.js');
  if (!['naqd', 'karta'].includes(method)) throw httpError(400, 'To‘lov turi noto‘g‘ri');
  if (!(await get('SELECT 1 FROM orders WHERE id = ?', orderId))) throw httpError(404, 'Buyurtma topilmadi');
  // Bir vaqtda ikki to'lov kiritilsa ham ortiqcha yozilmasligi uchun: buyurtma qatori qulflanadi (FOR UPDATE)
  let o; let sum; let rest; let reached70;
  await tx(async () => {
    o = await get('SELECT * FROM orders WHERE id = ? FOR UPDATE', orderId);
    rest = Number(o.total) - Number(o.paid);
    sum = Math.min(Math.round(Number(amount) || 0), rest);
    if (sum <= 0) throw httpError(400, 'Summa noto‘g‘ri yoki qarz yo‘q');
    const need70 = Math.round(Number(o.total) * ADVANCE_SHARE);
    reached70 = Number(o.paid) < need70 && Number(o.paid) + sum >= need70;
    await run('UPDATE orders SET paid = paid + ? WHERE id = ?', sum, o.id);
    await run(`INSERT INTO transactions (date, title, method, amount, category, order_id, created_by) VALUES (?,?,?,?,'sotuv',?,?)`,
      nowIso(), `${reached70 || Number(o.paid) === 0 ? 'Avans' : 'To‘lov'} — ${o.number} ${o.client_name}`, method, sum, o.id, user?.id ?? null);
    if (sum === rest) await run(`UPDATE tasks SET done = 1, done_at = ? WHERE order_id = ? AND done = 0 AND title LIKE 'Qoldiq%'`, nowIso(), o.id);
  });
  emit('payment.received', { actor: user, entity: 'order', entityId: o.id, details: `${sum} ${method}`, scope: 'all' });
  const { notifyClientForOrder } = await import('./clients.js');
  const left = rest - sum;
  if (reached70) await onAdvanceReached(o.id, user);
  else notifyClientForOrder(o.id, `✅ ${o.number} buyurtmangiz bo‘yicha ${fmt(sum)} so‘m to‘lov qabul qilindi.${left > 0 ? `\nQoldiq: ${fmt(left)} so‘m.` : '\nBuyurtma to‘liq to‘landi. Rahmat!'}`);
  return get('SELECT * FROM orders WHERE id = ?', o.id);
}

/** 70% avans tushdi: sotuv yakunlandi (18–20-qadamlar), ishlab chiqarishning 1-bosqichi boshlanadi */
export async function onAdvanceReached(orderId, user) {
  const o = await get('SELECT * FROM orders WHERE id = ?', orderId);
  if (o.lead_id) {
    const l = await get('SELECT * FROM leads WHERE id = ?', o.lead_id);
    if (l && l.stage !== 'won') {
      await run(`UPDATE leads SET stage = 'won', stage_at = ?, won_at = ?, next_action = ?, next_action_at = ?, updated_at = ? WHERE id = ?`,
        nowIso(), nowIso(), 'Ishlab chiqarish jarayonini kuzatish', at18(7), nowIso(), l.id);
      await logActivity(l.id, user, 'stage', { outcome: 'won', text: `70% avans tushdi — sotuv amalga oshdi, ${o.number} ishlab chiqarishga topshirildi` });
    }
  }
  const { startStage } = await import('../production/production.js');
  if (o.stage === 'accepted' && !(await get('SELECT id FROM order_stage_log WHERE order_id = ? AND stage = ? AND done_at IS NULL', o.id, 'accepted'))) {
    await startStage(o.id, 'accepted', user);
  }
  emit('sale.won', { actor: user, entity: 'order', entityId: o.id, details: o.number, scope: 'all', message: `🎉 Sotuv: ${o.client_name} — ${o.number}, 70% avans tushdi` });
  const { notifyClientForOrder } = await import('./clients.js');
  notifyClientForOrder(o.id, `🎉 ${o.number}: 70% avans qabul qilindi. Buyurtmangiz ishlab chiqarishga topshirildi — har bir bosqich haqida shu yerda xabar beramiz.`);
}

export const OWNER_LABEL = (positions) => positions.map((p) => POSITIONS[p] || p).join(' + ');
export { all };

/** Tashqi kanaldan (Meta, Telegram, sayt) kelgan yangi lidni jarayonga kiritish: mas'ul + birinchi harakat + 10 daqiqa */
export async function initLead(leadId, sourceText = null) {
  const l = await get('SELECT * FROM leads WHERE id = ?', leadId);
  if (!l) return;
  const mgr = l.manager_id ? null : await pickAssignee(['sales']);
  await run(`UPDATE leads SET stage_at = COALESCE(stage_at, created_at), manager_id = COALESCE(manager_id, ?),
      next_action = COALESCE(next_action, ?), next_action_at = COALESCE(next_action_at, ?) WHERE id = ?`,
    mgr?.id ?? null, 'Birinchi qo‘ng‘iroq (10 daqiqa ichida)', new Date(new Date(l.created_at).getTime() + 10 * 60_000).toISOString(), l.id);
  await logActivity(l.id, null, 'system', { text: sourceText || `Lid qo‘shildi (${l.source})` });
  if (mgr) void notifyStaff(mgr.id, `🔔 <b>Yangi lid</b> (${escHtml(l.source)}): ${escHtml(l.name)}${l.phone ? ` · ${escHtml(l.phone)}` : ''}\n${escHtml(l.item)}\n⏱ 10 daqiqa ichida bog‘laning.`, { text: '📞 Lidni ochish', route: `crm?lead=${l.id}` });
}

/** Bir martalik moslash: lavozimi yo'q xodimlarga "lavozim" matnidan jarayon lavozimini qo'yish */
export async function migrateProcess() {
  const { guessPosition } = await import('../../rules/process.js');
  for (const u of await all(`SELECT id, title, role FROM users WHERE position IS NULL AND role != 'agent'`)) {
    const p = guessPosition(u.title, u.role);
    if (p) await run('UPDATE users SET position = ? WHERE id = ?', p, u.id);
  }
  // ochiq buyurtmalarda bosqich mas'uli bo'lmasa — lavozim bo'yicha qo'yiladi
  const { orderStage, addWorkDays: awd } = await import('../../rules/process.js');
  for (const o of await all(`SELECT id, stage, stage_started_at FROM orders WHERE stage != 'closed' AND stage_owner_id IS NULL AND stage_due_at IS NULL
      AND NOT (stage = 'accepted' AND paid < ROUND(total * 0.7))`)) {
    const st = orderStage(o.stage);
    const owner = await pickAssignee(st.owners);
    await run('UPDATE orders SET stage_owner_id = ?, stage_due_at = ? WHERE id = ?', owner?.id ?? null, awd(new Date(o.stage_started_at || Date.now()), st.days).toISOString(), o.id);
  }
}
