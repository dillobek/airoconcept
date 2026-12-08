// Hodisalar shinasi + SSE (real vaqt) + audit log
import { EventEmitter } from 'node:events';
import { run } from '../db/index.js';

export const bus = new EventEmitter();
bus.setMaxListeners(100);

const clients = new Set();

/** Panelga real vaqtda xabar: {type, scope, message} */
export function broadcast(type, data = {}) {
  const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) {
    try { c.write(payload); } catch { clients.delete(c); }
  }
}

export function sseHandler(req, res) {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('event: hello\ndata: {}\n\n');
  clients.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', () => { clearInterval(ping); clients.delete(res); });
}

/** Har bir muhim harakat audit log'ga yoziladi (odam ham, agent ham) */
export function audit(actor, action, entity = null, entityId = null, details = null) {
  void run(
    'INSERT INTO audit_log (actor_id, actor_name, action, entity, entity_id, details) VALUES (?, ?, ?, ?, ?, ?)',
    actor?.id ?? null, actor?.name ?? 'tizim', action, entity, entityId, details ? String(details) : null,
  ).catch((error) => console.error('[audit]', error));
}

/**
 * Domen hodisasi: audit + agentni uyg'otish + panellarni yangilash.
 * scope: qaysi panel(lar) yangilanishi kerak — 'crm' | 'erp' | 'coord' | 'all'
 */
export function emit(type, { actor, entity, entityId, details, scope = 'all', message } = {}) {
  audit(actor, type, entity, entityId, details);
  bus.emit('domain', { type, entity, entityId, actor: actor ? { id: actor.id ?? null, name: actor.name ?? null } : null, details: details ?? null, scope, message: message || null });
  broadcast('change', { type, scope, message: message || null, by: actor?.name || null });
}
