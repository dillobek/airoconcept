// Ishlab chiqarish: 13 bosqich, har bosqichda mas'ul + muddat + bajarilgan ish tasdig'i.
// Darvozalar: 70% avanssiz boshlanmaydi · sifat nazoratidan o'tmagan mahsulot jo'natilmaydi · 30% to'lovsiz yopilmaydi.
import { all, get, run, nowIso } from '../../db/index.js';
import { emit } from '../../core/events.js';
import { ORDER_STAGES, ORDER_STAGE_IDS, orderStage, QC_CHECKS, ADVANCE_SHARE, addWorkDays, CLIENT_STEPS, clientStepIndex } from '../../rules/process.js';
import { pickAssignee, addTask, httpError, logActivity } from '../crm/sales.js';

const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('ru-RU').replace(/ /g, ' ');

/** Keyingi bosqichga o'tish sharti bajarilganmi. Qaytaradi: null (mumkin) yoki xato matni */
export function gateError(o, fromStage) {
  const st = orderStage(fromStage);
  if (st.gate === 'advance' && Number(o.paid) < Math.round(Number(o.total) * ADVANCE_SHARE)) {
    return `70% avans tushmagan (${fmt(Math.round(o.total * ADVANCE_SHARE) - o.paid)} so‘m yetishmaydi) — ishlab chiqarish boshlanmaydi`;
  }
  if (st.gate === 'qc' && !o.qc_passed_at) return 'Sifat nazoratidan o‘tmagan mahsulot jo‘natilmaydi — avval nazorat natijasini kiriting';
  if (st.gate === 'final') {
    if (Number(o.paid) < Number(o.total)) return `Yakuniy to‘lov tushmagan (${fmt(o.total - o.paid)} so‘m qoldiq)`;
    if (!o.act_signed_at) return 'Qabul hujjati (dalolatnoma) imzolanmagan';
  }
  return null;
}

/** Bosqichni boshlash: mas'ul (lavozim bo'yicha), muddat (ish kunlari), vazifa, tarix */
export async function startStage(orderId, stageId, user, { ownerId = null, dueAt = null } = {}) {
  const o = await get('SELECT * FROM orders WHERE id = ?', orderId);
  const st = orderStage(stageId);
  const now = nowIso();
  if (stageId === 'closed') {
    await run('UPDATE orders SET stage = ?, stage_owner_id = NULL, stage_started_at = ?, stage_due_at = NULL WHERE id = ?', stageId, now, o.id);
    return;
  }
  const owner = ownerId ? await get('SELECT id, name FROM users WHERE id = ? AND active = 1', ownerId) : await pickAssignee(st.owners);
  const due = dueAt ? new Date(dueAt) : addWorkDays(new Date(), st.days);
  await run('UPDATE orders SET stage = ?, stage_owner_id = ?, stage_started_at = ?, stage_due_at = ? WHERE id = ?', stageId, owner?.id ?? null, now, due.toISOString(), o.id);
  await run('INSERT INTO order_stage_log (order_id, stage, owner_id, started_at, due_at) VALUES (?,?,?,?,?)', o.id, stageId, owner?.id ?? null, now, due.toISOString());
  await addTask({ title: `${st.n}. ${st.name} — ${o.number} ${o.client_name}`, assigneeId: owner?.id, dueAt: due.toISOString(), hours: Math.max(2, st.days * 4), orderId: o.id, stage: stageId, by: user?.id ?? null });
}

/**
 * Joriy bosqich bajarildi (tasdiq) → keyingisi boshlanadi.
 * Faqat bosqich mas'uli, ishlab chiqarish/ERP ruxsati borlar.
 */
export async function advanceOrder(orderId, user, { note = null } = {}) {
  const o = await get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!o) throw httpError(404, 'Buyurtma topilmadi');
  if (o.stage === 'closed') throw httpError(409, 'Buyurtma allaqachon yopilgan');
  const err = gateError(o, o.stage);
  if (err) throw httpError(400, err);
  const idx = ORDER_STAGE_IDS.indexOf(o.stage);
  const nextId = ORDER_STAGE_IDS[idx + 1];
  const now = nowIso();
  await run('UPDATE order_stage_log SET done_at = ?, done_by = ?, note = ? WHERE order_id = ? AND stage = ? AND done_at IS NULL', now, user?.id ?? null, note || null, o.id, o.stage);
  await run('UPDATE tasks SET done = 1, done_at = ? WHERE order_id = ? AND stage = ? AND done = 0', now, o.id, o.stage);
  await startStage(o.id, nextId, user);

  const from = orderStage(o.stage); const to = orderStage(nextId);
  emit('order.stage_changed', {
    actor: user, entity: 'order', entityId: o.id, scope: 'all', details: `${o.stage} -> ${nextId}${note ? `: ${note}` : ''}`,
    message: `${o.number}: «${from.name}» bajarildi → «${to.name}»`,
  });
  if (o.lead_id) await logActivity(o.lead_id, user, 'system', { text: `${o.number}: «${from.name}» bajarildi → «${to.name}»` });
  // Mijozga faqat katta qadam o'zgarganda xabar
  if (clientStepIndex(o.stage) !== clientStepIndex(nextId)) {
    const { notifyClientForOrder } = await import('../crm/clients.js');
    const step = CLIENT_STEPS[clientStepIndex(nextId)];
    notifyClientForOrder(o.id, nextId === 'closed'
      ? `✅ ${o.number} buyurtmangiz topshirildi. Airo Concept’ni tanlaganingiz uchun rahmat!`
      : `📦 ${o.number} buyurtmangiz yangi bosqichda: <b>${step.name}</b>`);
  }
  return get('SELECT * FROM orders WHERE id = ?', o.id);
}

/** 9-bosqich: sinov yig'uvi va sifat nazorati natijasi */
export async function recordQc(orderId, user, { checks = {}, note = '' } = {}) {
  const o = await get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!o) throw httpError(404, 'Buyurtma topilmadi');
  if (o.stage !== 'qc') throw httpError(400, 'Sifat nazorati 9-bosqichda (sinov yig‘uvi) kiritiladi');
  const failed = Object.keys(QC_CHECKS).filter((k) => !checks[k]);
  const text = failed.length ? `Nuqsonlar: ${failed.map((k) => QC_CHECKS[k]).join(', ')}${note ? `. ${note}` : ''}` : `Hammasi tekshirildi${note ? `. ${note}` : ''}`;
  if (failed.length) {
    await run('UPDATE orders SET qc_passed_at = NULL, qc_by = ?, qc_notes = ? WHERE id = ?', user?.id ?? null, text, o.id);
    await addTask({ title: `Nuqsonni tuzatish — ${o.number}: ${failed.map((k) => QC_CHECKS[k]).join(', ')}`, assigneeId: o.stage_owner_id, dueAt: addWorkDays(new Date(), 1).toISOString(), hours: 3, orderId: o.id, stage: 'qc', by: user?.id ?? null });
  } else {
    await run('UPDATE orders SET qc_passed_at = ?, qc_by = ?, qc_notes = ? WHERE id = ?', nowIso(), user?.id ?? null, text, o.id);
  }
  emit(failed.length ? 'order.qc_failed' : 'order.qc_passed', { actor: user, entity: 'order', entityId: o.id, scope: 'all', details: text, message: failed.length ? `⚠️ ${o.number}: sifat nazoratida nuqson` : `✅ ${o.number}: sifat nazoratidan o‘tdi` });
  return { passed: !failed.length, text };
}

/** 13-bosqich: qabul hujjati (dalolatnoma) imzolandi */
export async function signAct(orderId, user) {
  const o = await get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!o) throw httpError(404, 'Buyurtma topilmadi');
  if (!['install', 'handover'].includes(o.stage)) throw httpError(400, 'Qabul hujjati montajdan keyin imzolanadi');
  await run('UPDATE orders SET act_signed_at = ? WHERE id = ?', nowIso(), o.id);
  emit('order.act_signed', { actor: user, entity: 'order', entityId: o.id, scope: 'all', details: o.number });
}

/** Bosqich mas'uli yoki muddatini o'zgartirish */
export async function reassignStage(orderId, user, { ownerId, dueAt }) {
  const o = await get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!o) throw httpError(404, 'Buyurtma topilmadi');
  const owner = ownerId ? await get('SELECT id, name FROM users WHERE id = ? AND active = 1', ownerId) : null;
  if (ownerId && !owner) throw httpError(400, 'Xodim topilmadi');
  const due = dueAt ? new Date(dueAt) : null;
  if (dueAt && isNaN(due)) throw httpError(400, 'Sana noto‘g‘ri');
  await run('UPDATE orders SET stage_owner_id = COALESCE(?, stage_owner_id), stage_due_at = COALESCE(?, stage_due_at) WHERE id = ?', owner?.id ?? null, due?.toISOString() ?? null, o.id);
  await run('UPDATE order_stage_log SET owner_id = COALESCE(?, owner_id), due_at = COALESCE(?, due_at) WHERE order_id = ? AND stage = ? AND done_at IS NULL', owner?.id ?? null, due?.toISOString() ?? null, o.id, o.stage);
  await run('UPDATE tasks SET assignee_id = COALESCE(?, assignee_id), due_at = COALESCE(?, due_at) WHERE order_id = ? AND stage = ? AND done = 0', owner?.id ?? null, due?.toISOString() ?? null, o.id, o.stage);
  emit('order.reassigned', { actor: user, entity: 'order', entityId: o.id, scope: 'all', details: `${o.stage}: ${owner?.name || ''} ${dueAt || ''}` });
}

/** Buyurtma tafsiloti: bosqichlar tarixi bilan */
export async function orderTimeline(orderId) {
  const log = await all(`SELECT l.*, u.name AS owner_name, d.name AS done_by_name FROM order_stage_log l
    LEFT JOIN users u ON u.id = l.owner_id LEFT JOIN users d ON d.id = l.done_by WHERE l.order_id = ? ORDER BY l.id`, orderId);
  return ORDER_STAGES.filter((s) => s.id !== 'closed').map((s) => {
    const rows = log.filter((x) => x.stage === s.id);
    const last = rows[rows.length - 1];
    return { id: s.id, n: s.n, name: s.name, todo: s.todo, gate: s.gate || null, owners: s.owners, log: last || null };
  });
}
