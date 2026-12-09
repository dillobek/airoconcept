// Rahbar boti uchun boshqaruv amallari. Har bir amal adminkadagi bilan bir xil himoyaga ega
// (oxirgi rahbar qoladi, o'zini faolsizlantirmaydi, super adminni faqat rahbar beradi) va audit log'ga yoziladi.
import crypto from 'node:crypto';
import { all, get, run, tx, nowIso } from '../../db/index.js';
import { isBoss, userPerms, ROLES, PERMISSIONS, DEFAULT_PERMS, hashPassword } from '../../core/auth.js';
import { emit, broadcast } from '../../core/events.js';
import { sendMessage, webAppKeyboard, setMenuButton, resetMenuButton, checkToken, saveTelegramSettings, telegramState } from '../../core/telegram.js';
import { insertUser, sendCredentials, cleanPerms, activeOwners } from '../users/routes.js';
import { approvePurchase, rejectPurchase } from '../production/purchases.js';
import { execute, dismiss } from '../ai/brain.js';
import { getAiConfig, saveAiConfig, getSettingValue, setSettingValue } from '../ai/ai-config.js';
import { mln } from '../../rules/domain.js';

export const err = (message, status = 400) => Object.assign(new Error(message), { status });

// ---------------------------------------------------------------- Kim
export async function bossByTg(tgId) {
  const u = await get('SELECT * FROM users WHERE telegram_id = ?', String(tgId));
  return isBoss(u) ? u : null;
}

// ---------------------------------------------------------------- Rahbar botiga kirish so'rovi (login-parolsiz)
// Kishi rahbar botida /start bosadi → so'rov rahbarga (rahbar botida va adminkada) boradi →
// rahbar uni mavjud xodimga bog'laydi yoki yangi super admin qiladi. Keyin kirish faqat Telegram ID bo'yicha.

/** /start: { status: 'pending' | 'rejected', isNew, until } */
export async function requestBossAccess(from) {
  const tg = String(from.id);
  const last = await get(`SELECT * FROM access_requests WHERE telegram_id = ? AND kind = 'boss' ORDER BY id DESC LIMIT 1`, tg);
  if (last?.status === 'pending') return { status: 'pending', isNew: false };
  // blok: rad etilgandan keyin 24 soat yoki rahbar qo'lda bloklagan (dashboard → Rahbar boti ulanishlari)
  const { blockInfo } = await import('./connections.js');
  const blk = await blockInfo(tg);
  if (blk.blocked) return { status: 'rejected', until: blk.until, manual: blk.manual };
  const clip = (v, n) => (v ? String(v).slice(0, n) : null);
  const { id } = await run(`INSERT INTO access_requests (telegram_id, first_name, last_name, username, kind) VALUES (?,?,?,?,'boss')`,
    tg, clip(from.first_name, 64), clip(from.last_name, 64), clip(from.username, 64));
  const name = [from.first_name, from.last_name].filter(Boolean).join(' ') || 'Noma’lum';
  // access.requested → adminka (Xodimlar bo'limi) yangilanadi va rahbarlarga kartochka boradi (notify.js)
  emit('access.requested', { actor: { id: null, name: 'Rahbar boti' }, entity: 'access_request', entityId: id, details: `${name} — rahbar boti`, scope: 'users', message: `👑 Rahbar botiga kirish so‘rovi: ${name}` });
  return { status: 'pending', isNew: true };
}

/**
 * Rahbar boti so'roviga qaror (faqat rahbar).
 * target: { userId } — mavjud xodimga bog'lash; { name, role } — yangi xodim; null — rad etish.
 * Bog'langan xodimga super admin huquqi beriladi (rahbarda u doim bor).
 */
export async function decideBossRequest(actor, id, target) {
  if (actor.role !== 'owner') throw err('Rahbar botiga kirishga faqat rahbar ruxsat beradi', 403);
  const r = await get(`SELECT * FROM access_requests WHERE id = ? AND kind = 'boss' AND status = 'pending'`, id);
  if (!r) throw err('So‘rov topilmadi yoki allaqachon hal qilingan', 404);
  const { sendBossMessage } = await import('../../core/telegram.js');

  if (!target) {
    await run(`UPDATE access_requests SET status = 'rejected', decided_by = ?, decided_at = ? WHERE id = ?`, actor.id, nowIso(), r.id);
    await sendBossMessage(r.telegram_id, '❌ Rahbar botiga kirish so‘rovingiz rad etildi.');
    emit('access.rejected', { actor, entity: 'access_request', entityId: r.id, details: 'rahbar boti', scope: 'users' });
    return { text: 'Rad etildi' };
  }

  let userId;
  if (target.userId) {
    const u = await staffById(Number(target.userId));
    if (!u.active) throw err('Bu xodim faolsizlantirilgan — avval faollashtiring');
    if (u.role === 'owner') throw err('Rahbar hisobini boshqa Telegram hisobiga bog‘lab bo‘lmaydi', 403);
    await tx(async () => {
      await run('UPDATE users SET telegram_id = NULL WHERE telegram_id = ? AND id != ?', r.telegram_id, u.id);
      await run('UPDATE users SET telegram_id = ? WHERE id = ?', r.telegram_id, u.id);
      const perms = new Set([...userPerms(u), 'superadmin']);
      perms.delete('boss.credentials');
      if (target.botCredentials === true) perms.add('boss.credentials');
      await run('UPDATE users SET permissions = ? WHERE id = ?', JSON.stringify([...perms]), u.id);
    });
    userId = u.id;
  } else {
    const role = ROLES[target.role] && target.role !== 'owner' ? target.role : 'coordinator';
    const name = String(target.name || [r.first_name, r.last_name].filter(Boolean).join(' ') || 'Super admin').trim().slice(0, 80);
    await run('UPDATE users SET telegram_id = NULL WHERE telegram_id = ?', r.telegram_id);
    // login-parolsiz: kirish faqat Telegram ID orqali (keyin kerak bo'lsa «Yangi parol» bilan beriladi)
    userId = await insertUser({ name, role, permissions: [...(DEFAULT_PERMS[role] || []), 'superadmin', ...(target.botCredentials === true ? ['boss.credentials'] : [])] }, actor, r.telegram_id);
  }
  await run(`UPDATE access_requests SET status = 'approved', user_id = ?, decided_by = ?, decided_at = ? WHERE telegram_id = ? AND kind = 'boss' AND status = 'pending'`, userId, actor.id, nowIso(), r.telegram_id);
  const u = await staffById(userId);
  await sendBossMessage(r.telegram_id, `✅ Rahbar botiga kirish ruxsati berildi, ${u.name}!\n/start bosing — menyu ochiladi.`);
  emit('access.approved', { actor, entity: 'user', entityId: userId, details: `${u.name} — rahbar boti (super admin)`, scope: 'users' });
  broadcast('account', { userId });
  return { text: `Ruxsat berildi: ${u.name} (super admin)`, user: u };
}

const genPassword = () => crypto.randomBytes(9).toString('base64').replace(/[^a-zA-Z0-9]/g, '').slice(0, 10).padEnd(10, '7');

// ---------------------------------------------------------------- Xodimlar
export const staffList = async () => all(`SELECT * FROM users WHERE role != 'agent' ORDER BY active DESC,
  CASE role WHEN 'owner' THEN 0 WHEN 'sales' THEN 1 WHEN 'accountant' THEN 2 WHEN 'coordinator' THEN 3 ELSE 4 END, name`);

export async function staffById(id) {
  const u = await get(`SELECT * FROM users WHERE id = ? AND role != 'agent'`, id);
  if (!u) throw err('Xodim topilmadi', 404);
  return u;
}

export function staffCard(u) {
  const perms = userPerms(u);
  return [
    `${u.active ? '🟢' : '⚪️'} ${u.name}`,
    `Rol: ${ROLES[u.role] || u.role}${u.title ? ` · ${u.title}` : ''}`,
    `Login: ${u.email || '—'} · Telefon: ${u.phone || '—'}`,
    `Telegram: ${u.telegram_id ? 'ulangan' : 'ulanmagan'}`,
    `Ruxsatlar: ${u.role === 'owner' ? 'hammasi (rahbar)' : perms.map((p) => PERM_SHORT[p] || p).join(', ') || '—'}`,
    u.last_login_at ? `Oxirgi kirish: ${new Date(u.last_login_at).toLocaleString('ru-RU')}` : '',
  ].filter(Boolean).join('\n');
}

export const PERM_SHORT = {
  crm: 'CRM', erp: 'ERP', coord: 'Koordinator', tasks: 'Vazifalar', 'purchases.approve': 'Xarid tasdig‘i', users: 'Xodimlar',
  settings: 'Sozlamalar', dashboard: 'Dashboard', ai: 'AI agent', inbox: 'Yozishmalar', ads: 'Reklama', superadmin: 'Super admin',
};

export async function setActive(actor, id, active) {
  const u = await staffById(id);
  if (u.id === actor.id && !active) throw err('O‘zingizni faolsizlantira olmaysiz');
  if (u.role === 'owner' && !active && actor.role !== 'owner') throw err('Rahbarni faqat rahbar faolsizlantira oladi', 403);
  if (u.role === 'owner' && !active && (await activeOwners(u.id)) === 0) throw err('Tizimda kamida bitta faol rahbar qolishi kerak');
  if (!!u.active === active) return u;
  await run('UPDATE users SET active = ?, token_version = token_version + ? WHERE id = ?', active ? 1 : 0, active ? 0 : 1, u.id);
  if (u.telegram_id) {
    if (!active) { await sendMessage(u.telegram_id, '⛔ Hisobingiz faolsizlantirildi. Tizimga kira olmaysiz.'); await resetMenuButton(u.telegram_id); }
    else { await sendMessage(u.telegram_id, '✅ Hisobingiz qayta faollashtirildi.', webAppKeyboard()); await setMenuButton(u.telegram_id); }
  }
  emit(active ? 'user.activated' : 'user.deactivated', { actor, entity: 'user', entityId: u.id, details: `${u.name} (rahbar boti)`, scope: 'users' });
  broadcast('account', { userId: u.id });
  return staffById(u.id);
}

export async function setRole(actor, id, role) {
  const u = await staffById(id);
  if (!ROLES[role]) throw err('Rol noto‘g‘ri');
  if (u.id === actor.id) throw err('O‘z rolingizni o‘zgartira olmaysiz');
  if ((role === 'owner' || u.role === 'owner') && actor.role !== 'owner') throw err('Rahbar rolini faqat rahbar beradi yoki oladi', 403);
  if (u.role === 'owner' && role !== 'owner' && (await activeOwners(u.id)) === 0) throw err('Tizimda kamida bitta faol rahbar qolishi kerak');
  const prev = u.role === 'owner' ? [] : userPerms(u);
  // rol o'zgarsa — shu rolning standart ruxsatlari (super admin holati saqlanadi)
  await run('UPDATE users SET role = ?, permissions = ?, token_version = token_version + 1 WHERE id = ?',
    role, cleanPerms(role, undefined, actor, prev), u.id);
  emit('user.updated', { actor, entity: 'user', entityId: u.id, details: `${u.name}: rol → ${ROLES[role]} (rahbar boti)`, scope: 'users' });
  broadcast('account', { userId: u.id });
  return staffById(u.id);
}

export async function togglePerm(actor, id, perm) {
  const u = await staffById(id);
  if (!PERMISSIONS[perm]) throw err('Ruxsat noto‘g‘ri');
  if (u.role === 'owner') throw err('Rahbarda barcha ruxsatlar doim yoqilgan');
  if (['superadmin', 'boss.credentials'].includes(perm) && actor.role !== 'owner') throw err('Bu ruxsatni faqat rahbar boshqaradi', 403);
  const set = new Set(userPerms(u));
  const on = !set.has(perm);
  if (on) set.add(perm); else set.delete(perm);
  if (perm === 'superadmin' && !on) set.delete('boss.credentials');
  await run('UPDATE users SET permissions = ?, token_version = token_version + 1 WHERE id = ?', cleanPerms(u.role, [...set], actor, userPerms(u)), u.id);
  emit('user.updated', { actor, entity: 'user', entityId: u.id, details: `${u.name}: ${PERM_SHORT[perm] || perm} ${on ? 'yoqildi' : 'o‘chirildi'} (rahbar boti)`, scope: 'users' });
  broadcast('account', { userId: u.id });
  if (perm === 'superadmin' && u.telegram_id) {
    await sendMessage(u.telegram_id, on
      ? '👑 Sizga <b>super admin</b> huquqi berildi. Rahbar botiga kiring va /start bosing.'
      : 'ℹ️ Super admin huquqingiz olib tashlandi.');
  }
  return staffById(u.id);
}

/** Yangi parol yaratadi, xodimga xodimlar boti orqali yuboradi va rahbarga ham qaytaradi */
export function canManageCredentials(actor, target) {
  if (!isBoss(actor)) return false;
  if (actor.role === 'owner') return true;
  if (!userPerms(actor).includes('boss.credentials') || target.role === 'owner') return false;
  return actor.id === target.id || !isBoss(target);
}

export async function resetPassword(actor, id, requestedLogin) {
  const currentActor = await staffById(actor.id);
  const u = await staffById(id);
  if (currentActor.telegram_id !== actor.telegram_id || !canManageCredentials(currentActor, u)) throw err('Login va parolni o‘zgartirishga ruxsat yo‘q', 403);
  let loginName = requestedLogin === undefined ? u.email : String(requestedLogin).trim().toLowerCase();
  if (requestedLogin !== undefined) {
    if (!/^[a-z0-9.@_-]{3,60}$/.test(loginName)) throw err('Login 3–60 ta belgi: lotin harflari, raqam, nuqta, @, -, _');
    if (await get('SELECT id FROM users WHERE lower(email) = ? AND id != ?', loginName, u.id)) throw err('Bu login band', 409);
  }
  if (!loginName) {
    loginName = await freeLogin(u.name);
  }
  const password = genPassword();
  try {
    await run('UPDATE users SET email = ?, password_hash = ?, token_version = token_version + 1 WHERE id = ?', loginName, hashPassword(password), u.id);
  } catch (error) {
    if (error.code === '23505') throw err('Bu login band', 409);
    throw error;
  }
  emit('user.password_set', { actor, entity: 'user', entityId: u.id, details: `${u.name} (rahbar boti)`, scope: 'users' });
  broadcast('account', { userId: u.id });
  const fresh = await staffById(u.id);
  const sent = fresh.active && fresh.role !== 'owner' ? await sendCredentials(fresh, password, '🔑 <b>Kirish ma’lumotlaringiz yangilandi</b>').catch(() => false) : false;
  return { login: loginName, password, sent };
}

async function freeLogin(base) {
  const translit = String(base || 'xodim').toLowerCase().replace(/[‘’'`ʻ]/g, '').replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 30) || 'xodim';
  let candidate = translit.length >= 3 ? translit : `xodim.${translit}`;
  for (let i = 0; i < 50; i++) {
    const name = i ? `${candidate}${i + 1}` : candidate;
    if (!(await get('SELECT id FROM users WHERE lower(email) = ?', name))) return name;
  }
  return `xodim${Date.now() % 100000}`;
}

// ---------------------------------------------------------------- Super adminlar
export async function setSuper(actor, id, on) {
  if (actor.role !== 'owner') throw err('Super adminni faqat rahbar qo‘sha oladi', 403);
  const u = await staffById(id);
  if (u.role === 'owner') throw err('Rahbar doim super admin');
  if (!u.active) throw err('Xodim faolsizlantirilgan');
  if (userPerms(u).includes('superadmin') === !!on) return u;
  return togglePerm(actor, id, 'superadmin');
}

// ---------------------------------------------------------------- Tasdiqlashlar
export async function pendingApprovals() {
  const [purchases, suggestions, requests] = await Promise.all([
    all(`SELECT id, title, text, sum FROM purchase_requests WHERE status = 'pending' ORDER BY id`),
    all(`SELECT id, scope, kind, text, action_label FROM suggestions WHERE status = 'pending' ORDER BY id DESC LIMIT 30`),
    all(`SELECT * FROM access_requests WHERE status = 'pending' ORDER BY kind, id`),
  ]);
  return { purchases, suggestions, requests };
}

export async function decidePurchase(actor, id, ok) {
  const done = ok ? await approvePurchase(Number(id), actor) : await rejectPurchase(Number(id), actor);
  if (!done) throw err('So‘rov topilmadi yoki allaqachon hal qilingan', 404);
  return ok ? 'Tasdiqlandi' : 'Rad etildi';
}

export async function decideSuggestion(actor, id, ok) {
  if (ok) return (await execute(Number(id), actor))?.message || 'Bajarildi';
  await dismiss(Number(id), actor);
  return 'Bekor qilindi';
}

/** Kirish so'rovi: role berilsa — yangi xodim yaratiladi, login/parol unga xodimlar botida yuboriladi */
export async function decideAccess(actor, id, role) {
  const r = await get(`SELECT * FROM access_requests WHERE id = ? AND kind = 'staff' AND status = 'pending'`, id);
  if (!r) throw err('So‘rov topilmadi yoki allaqachon hal qilingan', 404);
  if (!role) {
    await run(`UPDATE access_requests SET status = 'rejected', decided_by = ?, decided_at = ? WHERE id = ?`, actor.id, nowIso(), r.id);
    await sendMessage(r.telegram_id, '❌ Kirish so‘rovingiz rad etildi. Savollar bo‘lsa, rahbarga murojaat qiling.');
    emit('access.rejected', { actor, entity: 'access_request', entityId: r.id, details: 'rahbar boti', scope: 'users' });
    return { text: 'Rad etildi' };
  }
  if (!ROLES[role] || (role === 'owner' && actor.role !== 'owner')) throw err('Rol noto‘g‘ri');
  const name = [r.first_name, r.last_name].filter(Boolean).join(' ') || 'Yangi xodim';
  const loginName = await freeLogin(r.username || name);
  const password = genPassword();
  await run('UPDATE users SET telegram_id = NULL WHERE telegram_id = ?', r.telegram_id);
  const userId = await insertUser({ name, role, login: loginName, password, phone: r.phone || null }, actor, r.telegram_id);
  await run(`UPDATE access_requests SET status = 'approved', user_id = ?, decided_by = ?, decided_at = ? WHERE telegram_id = ? AND kind = 'staff' AND status = 'pending'`, userId, actor.id, nowIso(), r.telegram_id);
  const u = await get('SELECT * FROM users WHERE id = ?', userId);
  const sent = await sendCredentials(u, password, '✅ <b>Sizga Airoconcept tizimiga kirish ruxsati berildi!</b>');
  emit('access.approved', { actor, entity: 'user', entityId: userId, details: `${name} — ${ROLES[role]} (rahbar boti)`, scope: 'users' });
  return { text: `Ruxsat berildi: ${name} — ${ROLES[role]}, login ${loginName}${sent ? ' (xodimga yuborildi)' : ''}` };
}

// ---------------------------------------------------------------- Sozlamalar
export async function settingsView() {
  const cfg = await getAiConfig();
  const tg = telegramState();
  return {
    aiOn: cfg.switchedOn, aiReady: cfg.enabled, provider: cfg.provider,
    reportTime: cfg.reportTime || '—', instructions: cfg.instructions || '',
    staffBot: tg.username ? `@${tg.username}` : (tg.token ? 'ulangan' : 'ulanmagan'),
  };
}

export async function setAiEnabled(actor, on) {
  await saveAiConfig({ enabled: !!on });
  emit('ai.config', { actor, entity: 'settings', details: `AI ${on ? 'yoqildi' : 'o‘chirildi'} (rahbar boti)`, scope: 'none' });
}

export async function setReportTime(actor, hm) {
  if (hm && !/^([01]\d|2[0-3]):[0-5]\d$/.test(hm)) throw err('Vaqt HH:MM ko‘rinishida bo‘lsin, masalan 19:00');
  await saveAiConfig({ reportTime: hm || '' });
  emit('ai.config', { actor, entity: 'settings', details: `hisobot vaqti: ${hm || 'o‘chiq'} (rahbar boti)`, scope: 'none' });
}

export async function setInstructions(actor, text) {
  await saveAiConfig({ instructions: String(text || '').slice(0, 4000) });
  emit('ai.config', { actor, entity: 'settings', details: 'AI yo‘riqnomasi yangilandi (rahbar boti)', scope: 'none' });
}

/** Xodimlar boti tokenini almashtirish (faqat rahbar) */
export async function setStaffBotToken(actor, token) {
  if (actor.role !== 'owner') throw err('Bot tokenini faqat rahbar o‘zgartira oladi', 403);
  const check = await checkToken(String(token || '').trim());
  if (!check.ok) throw err(check.error);
  await saveTelegramSettings({ token: String(token).trim(), username: check.username });
  const { restartBot } = await import('../../core/bot-runner.js');
  await restartBot();
  emit('settings.telegram', { actor, entity: 'settings', details: `xodimlar boti @${check.username} (rahbar boti)`, scope: 'none' });
  return check.username;
}

// ---------------------------------------------------------------- Ogohlantirish sozlamalari (har bir rahbar uchun alohida)
export const NOTIFY_CATS = {
  approvals: '📥 Tasdiqlash so‘rovlari',
  crm: '🧲 CRM: lidlar, sotuv',
  erp: '💰 Moliya, buyurtmalar, ombor',
  coord: '🧭 Vazifalar va ishlab chiqarish',
  users: '👥 Xodimlar va kirishlar',
  agent: '🤖 AI agent harakatlari',
  ads: '📣 Reklama va yozishmalar',
  settings: '⚙️ Sozlamalar o‘zgarishi',
};

export async function notifyPrefs(userId) {
  let p = {};
  try { p = JSON.parse((await getSettingValue(`boss_notify_${userId}`)) || '{}'); } catch { /* */ }
  return Object.fromEntries(Object.keys(NOTIFY_CATS).map((k) => [k, p[k] !== false]));
}

export async function toggleNotify(userId, cat) {
  if (!NOTIFY_CATS[cat]) throw err('Noma’lum toifa');
  const p = await notifyPrefs(userId);
  p[cat] = !p[cat];
  await setSettingValue(`boss_notify_${userId}`, JSON.stringify(p));
  return p;
}

export const fmtMoney = mln;
