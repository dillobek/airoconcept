import { api } from '../api.js';
import { canSeeBossConnections, loadBossConn } from './dashboard.js';
import { esc, icons, toast, act, ic } from '../ui.js';

export const usersMeta = { label: 'Xodimlar', sub: (user) => userTabs(user).map(([, label]) => label), current: () => userTabs(me).findIndex(([key]) => key === utab) };

let filter = 'all';
let query = '';
let ref = null;
let me = null;
const ctxPerms = () => me?.permissions || []; // { users, roles, permissions, defaults, meId }

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const SHORT = { crm: 'CRM', erp: 'ERP', coord: 'Koordinator', tasks: 'Vazifalar', 'purchases.approve': 'Xarid tasdig‘i', users: 'Xodimlar', settings: 'Sozlamalar', dashboard: 'Dashboard', ai: 'AI agent', inbox: 'Yozishmalar', ads: 'Reklama', 'records.delete': 'O‘chirish', superadmin: 'Super admin', 'boss.credentials': 'Botda login va parol' };
const UTABS = [['all', 'Barcha xodimlar'], ['roles', 'Rollar va ruxsatlar'], ['audit', 'Faoliyat tarixi']];
const userTabs = (user) => canSeeBossConnections(user) ? [...UTABS, ['boss', 'Rahbar boti ulanishlari']] : UTABS;
let utab = 'all';
const utabsHtml = () => `<div class="seg" role="tablist">${userTabs(me).map(([k, l]) => `<button type="button" role="tab" class="${utab === k ? 'on' : ''}" aria-selected="${utab === k}" data-utab="${k}">${l}</button>`).join('')}</div>`;

/** Xavfsiz tasodifiy parol: 10 belgi, chalkash harflarsiz */
function genPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const a = new Uint32Array(10);
  crypto.getRandomValues(a);
  return Array.from(a, (n) => abc[n % abc.length]).join('');
}

export async function renderUsers(root, ctx) {
  me = ctx.me;
  const sub = sessionStorage.getItem('sub:xodimlar');
  if (sub !== null) { utab = userTabs(me)[Number(sub)]?.[0] || 'all'; sessionStorage.removeItem('sub:xodimlar'); }
  if (utab === 'boss') {
    if (canSeeBossConnections(me)) {
      root.innerHTML = `${ctx.topbar()}${utabsHtml()}<section class="card boss-conn" id="boss-conn"><p class="muted">Yuklanmoqda…</p></section>`;
      bindUTabs(root, ctx);
      return loadBossConn(root.querySelector('#boss-conn'));
    }
    utab = 'all';
  }
  if (utab === 'audit') return renderAudit(root, ctx);
  const [users, reqs] = await Promise.all([api.get('/users'), api.get('/users/requests')]);
  ref = { ...users, requests: reqs.requests, telegramEnabled: reqs.telegramEnabled };
  if (utab === 'roles') return renderRoles(root, ctx);
  draw(root, ctx);
}

function draw(root, ctx) {
  const { users } = ref;
  const q = query.trim().toLowerCase();
  const list = users
    .filter((u) => filter === 'all' || (filter === 'active' ? u.active : !u.active))
    .filter((u) => !q || [u.name, u.title, u.login, u.phone, u.roleName].join(' ').toLowerCase().includes(q));
  const activeN = users.filter((u) => u.active).length;
  const withLogin = users.filter((u) => u.active && u.hasLogin).length;

  root.innerHTML = `
  ${ctx.topbar(`<label class="search">${icons.search}<span class="sr-only">Qidiruv</span><input id="u-search" placeholder="Ism, login yoki telefon" value="${esc(query)}"></label>`)}
  <div class="page-head">
    <div><h1>Xodimlar va ruxsatlar</h1><p>Akkaunt yarating, login-parol bering, bo‘limlarga ruxsatni belgilang. Faolsizlantirilgan xodim tizimga kira olmaydi.</p></div>
    <button class="btn primary" id="add-user">+ Xodim qo‘shish</button>
  </div>
  ${utabsHtml()}

  <div class="kpis">
    <div class="kpi"><span>Faol xodimlar</span><strong>${activeN}</strong><small>Jami ${users.length} ta</small></div>
    <div class="kpi"><span>Tizimga kira oladi</span><strong>${withLogin}</strong><small>Login-paroli bor faol xodimlar</small></div>
    <div class="kpi"><span>Faolsizlantirilgan</span><strong>${users.length - activeN}</strong><small class="muted">Ma’lumotlari saqlanadi</small></div>
  </div>

  ${requestsBlock()}

  <section class="card">
    <div class="card-head">
      <div class="seg" role="tablist" aria-label="Holat bo‘yicha">
        ${[['all', 'Hammasi'], ['active', 'Faol'], ['inactive', 'Faolsiz']].map(([k, l]) => `<button type="button" role="tab" aria-selected="${filter === k}" class="${filter === k ? 'on' : ''}" data-filter="${k}">${l}</button>`).join('')}
      </div>
    </div>
    <div class="table-wrap"><table class="users-table">
      <thead><tr><th>Xodim</th><th>Rol</th><th>Login</th><th>Ruxsatlar</th><th>Oxirgi kirish</th><th>Holat</th><th></th></tr></thead>
      <tbody>
      ${list.map((u) => `
        <tr class="${u.active ? '' : 'row-off'}">
          <td><div class="who"><span class="avatar sm">${esc(u.initials)}</span><div><b>${esc(u.name)}</b><small>${esc(u.title || '')}${u.positionName && u.positionName !== u.title ? ` · ${esc(u.positionName)}` : ''}${u.phone ? ` · ${esc(u.phone)}` : ''}</small></div></div></td>
          <td><span class="pill ${u.role === 'owner' ? 'p-today' : 'p-ok'}">${esc(u.roleName)}</span></td>
          <td>${u.hasLogin ? `<code>${esc(u.login)}</code>` : '<span class="muted">Login yo‘q</span>'}${u.telegram ? '<small>Telegram ulangan</small>' : ''}</td>
          <td><div class="chips">${u.permissions.map((p) => `<span class="chip">${SHORT[p] || p}</span>`).join('') || '<span class="muted">—</span>'}</div></td>
          <td class="muted" style="white-space:nowrap">${fmtDate(u.lastLoginAt)}</td>
          <td>
            <label class="switch" title="${u.id === ref.meId ? 'O‘zingizni faolsizlantira olmaysiz' : u.active ? 'Faolsizlantirish' : 'Faollashtirish'}">
              <input type="checkbox" data-toggle="${u.id}" ${u.active ? 'checked' : ''} ${u.id === ref.meId ? 'disabled' : ''} aria-label="${esc(u.name)} — faol">
              <span></span><em>${u.active ? 'Faol' : 'Faolsiz'}</em>
            </label>
          </td>
          <td class="num" style="white-space:nowrap">
            <button class="icon-btn sm" data-edit="${u.id}" aria-label="${esc(u.name)} — tahrirlash" title="Tahrirlash">${icons.edit}</button>
            <button class="icon-btn sm" data-pass="${u.id}" aria-label="${esc(u.name)} — parol" title="${u.hasLogin ? 'Parolni almashtirish' : 'Login va parol berish'}">${icons.key}</button>
          </td>
        </tr>`).join('') || '<tr><td colspan="7" class="muted">Hech kim topilmadi</td></tr>'}
      </tbody>
    </table></div>
  </section>`;

  bind(root, ctx);
}

function bindUTabs(root, ctx) { root.querySelectorAll('[data-utab]').forEach((b) => (b.onclick = () => { utab = b.dataset.utab; ctx.refresh(); })); }

function bind(root, ctx) {
  bindUTabs(root, ctx);
  const search = root.querySelector('#u-search');
  search.oninput = () => {
    query = search.value; const pos = search.selectionStart;
    draw(root, ctx);
    const el = root.querySelector('#u-search'); el.focus(); el.setSelectionRange(pos, pos);
  };
  root.querySelectorAll('[data-filter]').forEach((b) => (b.onclick = () => { filter = b.dataset.filter; draw(root, ctx); }));
  root.querySelector('#add-user').onclick = () => userForm(null, ctx);
  root.querySelectorAll('[data-approve-req]').forEach((b) => (b.onclick = () => approveForm(ref.requests.find((r) => r.id === Number(b.dataset.approveReq)), ctx)));
  root.querySelectorAll('[data-reject-req]').forEach((b) => (b.onclick = () => {
    const r = ref.requests.find((x) => x.id === Number(b.dataset.rejectReq));
    if (!window.confirm(`${r.name} so‘rovini rad etasizmi? Unga Telegram orqali xabar boradi.`)) return;
    act(b, async () => { await api.post(`/users/requests/${r.id}/reject`); toast('So‘rov rad etildi'); ctx.refresh(); });
  }));
  root.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => userForm(ref.users.find((u) => u.id === Number(b.dataset.edit)), ctx)));
  root.querySelectorAll('[data-pass]').forEach((b) => (b.onclick = () => passwordForm(ref.users.find((u) => u.id === Number(b.dataset.pass)), ctx)));

  root.querySelectorAll('[data-toggle]').forEach((cb) => (cb.onchange = () => {
    const u = ref.users.find((x) => x.id === Number(cb.dataset.toggle));
    const active = cb.checked;
    if (!active && !confirmInline(cb, `${u.name} tizimga kira olmaydi va ochiq sessiyalari yopiladi. Davom etasizmi?`)) { cb.checked = true; return; }
    act(cb, async () => {
      try {
        await api.patch(`/users/${u.id}`, { active });
        toast(active ? `${u.name} faollashtirildi` : `${u.name} faolsizlantirildi`);
      } catch (e) { cb.checked = !active; throw e; }
      ctx.refresh();
    });
  }));
}

// window.confirm ishlatamiz — oddiy va ishonchli
function confirmInline(_el, text) { return window.confirm(text); }

// ---------- Xodim qo'shish / tahrirlash ----------
function userForm(u, ctx) {
  const isNew = !u;
  const isSelf = u && u.id === ref.meId;
  const role = u?.role || 'sales';
  const perms = new Set(u ? u.permissions : ref.defaults[role]);
  const pw = genPassword();
  const dlg = document.getElementById('modal');

  dlg.innerHTML = `<form method="dialog" class="user-form">
    <h2>${isNew ? 'Yangi xodim' : `${esc(u.name)} — tahrirlash`}</h2>
    <div class="grid-2">
      <label class="field">Ism familiya<input name="name" required value="${esc(u?.name || '')}" placeholder="Masalan, Aziz Rahimov"></label>
      <label class="field">Lavozim (matn)<input name="title" value="${esc(u?.title || '')}" placeholder="Masalan, Sotuv menejeri"></label>
    </div>
    <label class="field">Jarayondagi lavozim
        <select name="position"><option value="">— tanlanmagan —</option>${Object.entries(ref.positions || {}).map(([k, v]) => `<option value="${k}" ${k === (u?.position || (isNew ? 'sales' : '')) ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
      </label>
    <p class="muted" style="margin:-6px 0 0;font-size:12px">Jarayonda mas’ul shu lavozim bo‘yicha avtomatik tanlanadi: o‘lchov — O‘lchovchiga, dizayn — Dizaynerga, kesish — Kesish ustasiga va hokazo.</p>
    <div class="grid-2">
      <label class="field">Rol
        <select name="role" ${isSelf ? 'disabled' : ''}>${Object.entries(ref.roles).map(([k, v]) => `<option value="${k}" ${k === role ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
      </label>
      <label class="field">Telefon (Telegram bot uchun)<input name="phone" value="${esc(u?.phone || '')}" placeholder="+998 90 123 45 67"></label>
    </div>
    <fieldset class="access">
      <legend>Tizimga kirish</legend>
      ${isNew ? `<label class="check-row"><input type="checkbox" name="giveLogin" checked> Login va parol berish</label>` : ''}
      <div class="grid-2 login-fields">
        <label class="field">Login<input name="login" value="${esc(u?.login || '')}" placeholder="aziz yoki aziz@airoconcept.uz" autocomplete="off"></label>
        ${isNew ? `<label class="field">Parol<span class="pw"><input name="password" value="${pw}" autocomplete="new-password"><button type="button" class="btn sm" id="regen">Yangi</button></span></label>` : '<div class="field muted" style="justify-content:flex-end;font-weight:400">Parolni kalit tugmasi orqali almashtiring</div>'}
      </div>
    </fieldset>
    ${!isNew && u.telegram ? `<label class="check-row"><input type="checkbox" name="unlinkTg"> Telegram bog‘lanishini uzish (xodim bot orqali kira olmaydi)</label>` : ''}
    <fieldset class="access">
      <legend>Ruxsatlar ${role === 'owner' ? '<small class="muted">(rahbarda hammasi yoqilgan)</small>' : ''}</legend>
      <div class="perm-grid">
        ${Object.entries(ref.permissions).map(([k, label]) => `
          <label class="check-row"><input type="checkbox" name="perm" value="${k}" ${perms.has(k) || role === 'owner' ? 'checked' : ''} ${role === 'owner' ? 'disabled' : ''}> ${esc(label)}</label>`).join('')}
      </div>
    </fieldset>
    <div class="actions">
      <button class="btn" type="button" data-close>Bekor qilish</button>
      <button class="btn primary" type="submit">${isNew ? 'Yaratish' : 'Saqlash'}</button>
    </div>
  </form>`;

  const form = dlg.querySelector('form');
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  form.querySelector('#regen')?.addEventListener('click', () => { form.password.value = genPassword(); });

  // rol o'zgarsa, standart ruxsatlar taklif qilinadi
  form.role.onchange = () => {
    const r = form.role.value;
    const defs = new Set(ref.defaults[r] || []);
    form.querySelectorAll('[name=perm]').forEach((c) => { c.checked = r === 'owner' || defs.has(c.value); c.disabled = r === 'owner'; });
    if (!form.title.value || Object.values(ref.roles).includes(form.title.value)) form.title.value = ref.roles[r];
  };
  form.position.onchange = () => {
    const known = [...Object.values(ref.roles), ...Object.values(ref.positions || {})];
    if (form.position.value && (!form.title.value || known.includes(form.title.value))) form.title.value = ref.positions[form.position.value];
  };
  const giveLogin = form.giveLogin;
  const syncLogin = () => form.querySelectorAll('.login-fields input').forEach((i) => { i.disabled = giveLogin && !giveLogin.checked; });
  giveLogin?.addEventListener('change', syncLogin);

  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    const body = {
      name: form.name.value.trim(),
      title: form.title.value.trim(),
      phone: form.phone.value.trim(),
      position: form.position.value,
      permissions: [...form.querySelectorAll('[name=perm]:checked')].map((c) => c.value),
    };
    if (!isSelf) body.role = form.role.value;
    const wantsLogin = isNew ? giveLogin.checked : true;
    if (wantsLogin) body.login = form.login.value.trim();
    if (isNew && wantsLogin) body.password = form.password.value;
    if (isNew && wantsLogin && !body.login) return toast('Login kiriting');
    if (!isNew && !body.login && !u.hasLogin) delete body.login;
    if (form.unlinkTg?.checked) body.unlinkTelegram = true;

    btn.disabled = true;
    try {
      if (isNew) {
        await api.post('/users', body);
        dlg.close();
        if (wantsLogin) showCredentials(body.name, body.login, body.password);
        else toast(`${body.name} qo‘shildi`);
      } else {
        await api.patch(`/users/${u.id}`, body);
        dlg.close();
        toast('Saqlandi');
      }
      ctx.refresh();
    } catch (err) { toast(err.message); } finally { btn.disabled = false; }
  };
  dlg.showModal();
  form.name.focus();
}

// ---------- Parol berish / almashtirish ----------
function passwordForm(u, ctx) {
  const dlg = document.getElementById('modal');
  dlg.innerHTML = `<form method="dialog">
    <h2>${u.hasLogin ? 'Parolni almashtirish' : 'Login va parol berish'}</h2>
    <p class="muted" style="margin:0;font-size:13px">${esc(u.name)} · ${u.hasLogin ? 'eski parol va ochiq sessiyalar bekor bo‘ladi' : 'xodim shu login bilan tizimga kiradi'}</p>
    ${u.hasLogin ? '' : `<label class="field">Login<input name="login" required placeholder="masalan, ${esc((u.name.split(' ')[0] || 'xodim').toLowerCase())}" autocomplete="off"></label>`}
    <label class="field">Yangi parol<span class="pw"><input name="password" required minlength="6" value="${genPassword()}" autocomplete="new-password"><button type="button" class="btn sm" id="regen">Yangi</button></span></label>
    <div class="actions"><button class="btn" type="button" data-close>Bekor qilish</button><button class="btn primary" type="submit">Saqlash</button></div>
  </form>`;
  const form = dlg.querySelector('form');
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  form.querySelector('#regen').onclick = () => { form.password.value = genPassword(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const r = await api.post(`/users/${u.id}/password`, { password: form.password.value, login: form.login?.value.trim() });
      dlg.close();
      showCredentials(u.name, r.login, form.password.value, r.sent);
      ctx.refresh();
    } catch (err) { toast(err.message); } finally { btn.disabled = false; }
  };
  dlg.showModal();
}

/** Yaratilgan login-parolni ko'rsatish (bir marta) va nusxalash */
function showCredentials(name, login, password, sentToTelegram = false) {
  const dlg = document.getElementById('modal');
  const employeeUrl = location.hostname.endsWith('airoconcept.uz') ? 'https://my.airoconcept.uz/' : `${location.origin}/admin/`;
  const text = `Airoconcept tizimi\nManzil: ${employeeUrl}\nLogin: ${login}\nParol: ${password}`;
  dlg.innerHTML = `<form method="dialog">
    <h2>Kirish ma’lumotlari tayyor</h2>
    ${sentToTelegram ? '<div class="result ok">Login, parol va «Panelni ochish» tugmasi xodimga Telegram orqali yuborildi.</div>' : ''}
    <p class="muted" style="margin:0;font-size:13px">${esc(name)} uchun. Parol faqat hozir ko‘rinadi${sentToTelegram ? '' : ' — nusxa olib, xodimga yuboring'}.</p>
    <pre class="creds">${esc(text)}</pre>
    <div class="actions"><button class="btn" type="button" id="copy">Nusxa olish</button><button class="btn primary" type="button" data-close>Tayyor</button></div>
  </form>`;
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  dlg.querySelector('#copy').onclick = async () => {
    try { await navigator.clipboard.writeText(text); toast('Nusxa olindi'); } catch { toast('Nusxa olib bo‘lmadi — qo‘lda belgilang'); }
  };
  if (!dlg.open) dlg.showModal();
}

// ---------- Telegram kirish so'rovlari ----------
const ago = (iso) => {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'hozirgina';
  if (m < 60) return `${m} daqiqa oldin`;
  if (m < 1440) return `${Math.round(m / 60)} soat oldin`;
  return new Date(iso).toLocaleDateString('ru-RU');
};

function requestsBlock() {
  const list = ref.requests || [];
  const warn = !ref.telegramEnabled
    ? `<div class="result no">Telegram bot ulanmagan — xodimlarga xabar yuborilmaydi.${ctxPerms().includes('settings') ? ' <a href="#/sozlamalar">Sozlamalar</a> bo‘limida bot tokenini kiriting.' : ''}</div>` : '';
  if (!list.length) return warn ? `<section class="card">${warn}</section>` : '';
  return `<section class="card req-card" aria-label="Kirish so‘rovlari">
    <div class="card-head"><h2>Telegram orqali kirish so‘rovlari <span class="nav-badge static">${list.length}</span></h2></div>
    ${warn}
    <div class="req-list">
    ${list.map((r) => `
      <div class="req">
        <span class="avatar sm">${esc((r.name || '?').slice(0, 1).toUpperCase())}</span>
        <div class="req-body">
          <b>${esc(r.name)}</b> ${r.kind === 'boss' ? `<span class="pill p-today pill-ic">${ic('crown')} Rahbar boti</span>` : ''}
          <small>${r.username ? `@${esc(r.username)} · ` : ''}${r.kind === 'boss' ? `TG ID ${esc(r.telegram_id)}` : r.phone ? esc(r.phone) : 'raqam yuborilmagan'} · ${ago(r.created_at)}</small>
          ${r.matchUser ? `<small class="text-orange">Bu raqam «${esc(r.matchUser.name)}» xodimiga tegishli</small>` : ''}
        </div>
        <div class="req-actions">
          ${r.kind === 'boss' && me?.role !== 'owner' ? '<small class="muted">Faqat rahbar hal qiladi</small>' : `
          <button class="btn primary sm" data-approve-req="${r.id}">Ruxsat berish</button>
          <button class="btn sm" data-reject-req="${r.id}">Rad etish</button>`}
        </div>
      </div>`).join('')}
    </div>
  </section>`;
}

/** Rahbar boti so'rovi: login-parolsiz — mavjud xodimga (o'zingizga ham) bog'lash yoki yangi super admin */
function bossApproveForm(r, ctx) {
  const dlg = document.getElementById('modal');
  const candidates = ref.users.filter((u) => u.active);
  let mode = 'existing';
  dlg.innerHTML = `<form method="dialog" class="user-form">
    <h2 class="h-ic">${ic('crown')} Rahbar botiga ruxsat — ${esc(r.name)}</h2>
    <p class="muted" style="margin:0;font-size:13px">${r.username ? `@${esc(r.username)} · ` : ''}Telegram ID ${esc(r.telegram_id)}. Login-parol kerak emas: bu Telegram hisobi tanlangan xodimga bog‘lanadi va unga super admin huquqi beriladi.</p>
    <div class="seg" role="tablist">
      <button type="button" data-mode="existing" class="on">Mavjud xodimga bog‘lash</button>
      <button type="button" data-mode="new">Yangi super admin</button>
    </div>
    <div data-pane="existing">
      <label class="field">Xodim
        <select name="userId">${candidates.map((u) => `<option value="${u.id}">${esc(u.name)} — ${esc(u.roleName)}${u.id === ref.meId ? ' (siz)' : ''}${u.telegram ? ' · Telegram almashtiriladi' : ''}</option>`).join('')}</select>
      </label>
    </div>
    <div data-pane="new" hidden style="display:none;flex-direction:column;gap:14px">
      <div class="grid-2">
        <label class="field">Ism familiya<input name="name" value="${esc(r.name)}"></label>
        <label class="field">Rol<select name="role">${Object.entries(ref.roles).filter(([k]) => k !== 'owner').map(([k, v]) => `<option value="${k}" ${k === 'coordinator' ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      </div>
      <small class="muted">Rolning standart ruxsatlari + super admin beriladi. Keyin «Rollar va ruxsatlar»da o‘zgartirsa bo‘ladi.</small>
    </div>
    <div class="actions">
      <button class="btn" type="button" data-close>Bekor qilish</button>
      <button class="btn primary" type="submit">Ruxsat berish</button>
    </div>
  </form>`;
  const form = dlg.querySelector('form');
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  form.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => {
    mode = b.dataset.mode;
    form.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x === b));
    form.querySelectorAll('[data-pane]').forEach((p) => { const on = p.dataset.pane === mode; p.hidden = !on; p.style.display = on ? (mode === 'new' ? 'flex' : 'block') : 'none'; });
  }));
  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = mode === 'existing' ? { mode, userId: Number(form.userId.value) } : { mode, name: form.name.value.trim(), role: form.role.value };
    if (mode === 'existing' && !body.userId) return toast('Xodimni tanlang');
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const res = await api.post(`/users/requests/${r.id}/approve`, body);
      dlg.close();
      toast(`${res.user.name}ga rahbar boti ruxsati berildi — Telegram orqali xabar yuborildi`);
      ctx.refresh();
    } catch (err) { toast(err.message); } finally { btn.disabled = false; }
  };
  dlg.showModal();
}

/** Kirish so'roviga ruxsat berish: yangi xodim yaratish yoki mavjud xodimga bog'lash */
function approveForm(r, ctx) {
  if (r.kind === 'boss') return bossApproveForm(r, ctx);
  const dlg = document.getElementById('modal');
  const candidates = ref.users.filter((u) => u.active && !u.telegram);
  const role = 'sales';
  const suggestLogin = (r.username || r.first_name || 'xodim').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 30) || 'xodim';
  const mode0 = r.matchUser && candidates.some((u) => u.id === r.matchUser.id) ? 'existing' : 'new';

  dlg.innerHTML = `<form method="dialog" class="user-form">
    <h2>Ruxsat berish — ${esc(r.name)}</h2>
    <p class="muted" style="margin:0;font-size:13px">${r.username ? `@${esc(r.username)} · ` : ''}${esc(r.phone || 'raqam yo‘q')}. Tasdiqlangach, login-parol va panel tugmasi unga Telegram orqali boradi.</p>
    <div class="seg" role="tablist">
      <button type="button" data-mode="new" class="${mode0 === 'new' ? 'on' : ''}">Yangi xodim</button>
      <button type="button" data-mode="existing" class="${mode0 === 'existing' ? 'on' : ''}" ${candidates.length ? '' : 'disabled'}>Mavjud xodimga bog‘lash</button>
    </div>

    <div data-pane="existing" ${mode0 === 'existing' ? '' : 'hidden'}>
      <label class="field">Xodim
        <select name="userId">${candidates.map((u) => `<option value="${u.id}" ${r.matchUser?.id === u.id ? 'selected' : ''}>${esc(u.name)} — ${esc(u.roleName)}${u.hasLogin ? ` (login: ${esc(u.login)})` : ' (login yo‘q)'}</option>`).join('')}</select>
      </label>
      <label class="check-row" style="margin-top:10px"><input type="checkbox" name="newPass" checked> Yangi parol berish va Telegram’ga yuborish</label>
    </div>

    <div data-pane="new" ${mode0 === 'new' ? '' : 'hidden'} style="display:${mode0 === 'new' ? 'flex' : 'none'};flex-direction:column;gap:14px">
      <div class="grid-2">
        <label class="field">Ism familiya<input name="name" value="${esc(r.name)}"></label>
        <label class="field">Lavozim (matn)<input name="title" value="${esc(ref.roles[role])}"></label>
      </div>
      <label class="field">Jarayondagi lavozim
        <select name="position"><option value="">— tanlanmagan —</option>${Object.entries(ref.positions || {}).map(([k, v]) => `<option value="${k}" ${k === 'sales' ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
      </label>
      <div class="grid-2">
        <label class="field">Rol<select name="role">${Object.entries(ref.roles).map(([k, v]) => `<option value="${k}" ${k === role ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
        <label class="field">Telefon<input name="phone" value="${esc(r.phone || '')}"></label>
      </div>
      <fieldset class="access">
        <legend>Ruxsatlar</legend>
        <div class="perm-grid">
          ${Object.entries(ref.permissions).map(([k, label]) => `<label class="check-row"><input type="checkbox" name="perm" value="${k}" ${(ref.defaults[role] || []).includes(k) ? 'checked' : ''}> ${esc(label)}</label>`).join('')}
        </div>
      </fieldset>
    </div>

    <fieldset class="access" data-login>
      <legend>Kompyuterdan kirish uchun</legend>
      <div class="grid-2">
        <label class="field">Login<input name="login" value="${esc(suggestLogin)}" autocomplete="off"></label>
        <label class="field">Parol<span class="pw"><input name="password" value="${genPassword()}" autocomplete="new-password"><button type="button" class="btn sm" id="regen">Yangi</button></span></label>
      </div>
      <small class="muted">Telegram ichida parol so‘ralmaydi — xodim Telegram ID orqali avtomatik kiradi.</small>
    </fieldset>

    <div class="actions">
      <button class="btn" type="button" data-close>Bekor qilish</button>
      <button class="btn primary" type="submit">Ruxsat berish</button>
    </div>
  </form>`;

  const form = dlg.querySelector('form');
  let mode = mode0;
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  form.querySelector('#regen').onclick = () => { form.password.value = genPassword(); };

  const sync = () => {
    form.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    form.querySelectorAll('[data-pane]').forEach((p) => { const on = p.dataset.pane === mode; p.hidden = !on; p.style.display = on ? (p.dataset.pane === 'new' ? 'flex' : 'block') : 'none'; });
    const sel = ref.users.find((u) => u.id === Number(form.userId?.value));
    const needPass = mode === 'new' || form.newPass.checked;
    form.querySelector('[data-login]').hidden = mode === 'existing' && !needPass;
    form.login.disabled = mode === 'existing' && !!sel?.hasLogin;
    if (mode === 'existing' && sel?.hasLogin) form.login.value = sel.login;
  };
  form.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => { if (!b.disabled) { mode = b.dataset.mode; sync(); } }));
  form.userId && (form.userId.onchange = sync);
  form.newPass.onchange = sync;
  form.role.onchange = () => {
    const rr = form.role.value;
    const defs = new Set(ref.defaults[rr] || []);
    form.querySelectorAll('[name=perm]').forEach((c) => { c.checked = rr === 'owner' || defs.has(c.value); c.disabled = rr === 'owner'; });
    if (!form.title.value || Object.values(ref.roles).includes(form.title.value)) form.title.value = ref.roles[rr];
  };
  sync();

  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    let body;
    if (mode === 'existing') {
      if (!form.userId.value) return toast('Xodimni tanlang');
      const sel = ref.users.find((u) => u.id === Number(form.userId.value));
      body = { mode, userId: Number(form.userId.value) };
      if (form.newPass.checked || !sel.hasLogin) { body.password = form.password.value; if (!sel.hasLogin) body.login = form.login.value.trim(); }
    } else {
      body = {
        mode, name: form.name.value.trim(), title: form.title.value.trim(), role: form.role.value, phone: form.phone.value.trim(), position: form.position.value,
        login: form.login.value.trim(), password: form.password.value,
        permissions: [...form.querySelectorAll('[name=perm]:checked')].map((c) => c.value),
      };
    }
    btn.disabled = true;
    try {
      const res = await api.post(`/users/requests/${r.id}/approve`, body);
      dlg.close();
      if (body.password) showCredentials(res.user.name, res.login, body.password, res.sent);
      else toast(res.sent ? `${res.user.name}ga ruxsat berildi va Telegram orqali xabar yuborildi` : `${res.user.name}ga ruxsat berildi`);
      ctx.refresh();
    } catch (err) { toast(err.message); } finally { btn.disabled = false; }
  };
  dlg.showModal();
}

// =====================================================================================
// Rollar va ruxsatlar: xodim × bo'lim matritsasi (bir bosishda yoqish/o'chirish)
// =====================================================================================
function renderRoles(root, ctx) {
  const perms = Object.keys(ref.permissions);
  const users = ref.users.filter((u) => u.active);
  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head"><div><h1>Rollar va ruxsatlar</h1><p>Katakchani bossangiz — xodimga bo‘lim ochiladi yoki yopiladi. Rahbar (owner) hamma bo‘limni ko‘radi.</p></div></div>
  ${utabsHtml()}
  <section class="card">
    <div class="table-wrap"><table class="perm-matrix">
      <thead><tr><th>Xodim</th>${perms.map((p) => `<th title="${esc(ref.permissions[p])}"><span>${esc(SHORT[p] || p)}</span></th>`).join('')}</tr></thead>
      <tbody>${users.map((u) => `<tr><td><div class="who"><span class="avatar sm">${esc(u.initials)}</span><div><b>${esc(u.name)}</b><small>${esc(u.roleName)}${u.positionName ? ` · ${esc(u.positionName)}` : ''}</small></div></div></td>
        ${perms.map((p) => {
          const on = u.permissions.includes(p);
          const locked = u.role === 'owner' || u.id === ref.meId && p === 'users';
          return `<td class="pm"><button type="button" class="pm-btn ${on ? 'on' : ''}" ${locked ? 'disabled' : ''} data-pu="${u.id}" data-pp="${p}" aria-pressed="${on}" aria-label="${esc(u.name)} — ${esc(SHORT[p] || p)}">${on ? ic('check') : ''}</button></td>`;
        }).join('')}</tr>`).join('')}</tbody>
    </table></div>
    <div class="perm-legend">${perms.map((p) => `<div><b>${esc(SHORT[p] || p)}</b> — ${esc(ref.permissions[p])}</div>`).join('')}</div>
  </section>`;
  bindUTabs(root, ctx);
  root.querySelectorAll('[data-pu]').forEach((b) => (b.onclick = () => act(b, async () => {
    const u = ref.users.find((x) => x.id === Number(b.dataset.pu));
    const p = b.dataset.pp;
    const next = u.permissions.includes(p) ? u.permissions.filter((x) => x !== p) : [...u.permissions, p];
    await api.patch(`/users/${u.id}`, { permissions: next });
    toast(`${u.name}: «${SHORT[p] || p}» ${next.includes(p) ? 'ochildi' : 'yopildi'}`);
    ctx.refresh();
  })));
}

// =====================================================================================
// Faoliyat tarixi (audit log)
// =====================================================================================
const af = { q: '', user: '', days: 7 };
const ACT = {
  'auth.login': 'tizimga kirdi', 'auth.password_changed': 'parolini o‘zgartirdi', 'lead.created': 'lid qo‘shdi', 'lead.updated': 'lidni tahrirladi',
  'lead.stage_changed': 'lid bosqichini o‘zgartirdi', 'lead.contact': 'aloqa natijasini qayd qildi', 'order.created': 'buyurtma ochdi', 'sale.won': 'sotuvni yakunladi',
  'order.stage_changed': 'ishlab chiqarish bosqichini tasdiqladi', 'order.qc_passed': 'sifat nazoratini o‘tkazdi', 'order.qc_failed': 'nuqson qayd qildi',
  'order.act_signed': 'qabul hujjatini rasmiylashtirdi', 'order.reassigned': 'bosqich mas’ulini o‘zgartirdi', 'payment.received': 'to‘lov qabul qildi',
  'task.created': 'vazifa berdi', 'task.updated': 'vazifani tahrirladi', 'task.deleted': 'vazifani o‘chirdi', 'task.done': 'vazifani bajardi',
  'purchase.requested': 'xarid so‘radi', 'purchase.approved': 'xaridni tasdiqladi', 'purchase.rejected': 'xaridni rad etdi',
  'stock.created': 'omborga material qo‘shdi', 'stock.moved': 'ombor harakati qildi', 'stock.updated': 'materialni tahrirladi',
  'user.created': 'xodim qo‘shdi', 'user.updated': 'xodimni tahrirladi', 'agent.executed': 'agent tavsiyasini bajardi', 'agent.auto': 'avtomatik bajardi',
  'agent.dismissed': 'tavsiyani rad etdi', 'settings.meta': 'Meta sozlamasini o‘zgartirdi', 'ai.config': 'AI sozlamasini o‘zgartirdi', 'inbox.rules': 'avto-javobni o‘zgartirdi',
  'ads.sync': 'reklamani yangiladi', 'ads.status': 'kampaniya holatini o‘zgartirdi', 'meta.leadgen': 'Lead Ads lidini qabul qildi',
};
async function renderAudit(root, ctx) {
  const [rows, users] = await Promise.all([
    api.get(`/users/audit?days=${af.days}${af.q ? `&q=${encodeURIComponent(af.q)}` : ''}${af.user ? `&user=${af.user}` : ''}`),
    ref?.users ? Promise.resolve({ users: ref.users }) : api.get('/users'),
  ]);
  ref = { ...(ref || {}), ...users };
  let lastDay = '';
  root.innerHTML = `
  ${ctx.topbar(`<label class="search">${icons.search}<span class="sr-only">Qidiruv</span><input id="a-search" placeholder="Harakat yoki tafsilot" value="${esc(af.q)}"></label>`)}
  <div class="page-head"><div><h1>Faoliyat tarixi</h1><p>Kim, qachon va nima qildi — har bir o‘zgarish jurnalda saqlanadi</p></div></div>
  ${utabsHtml()}
  <section class="card">
    <div class="toolbar">
      <select id="a-user"><option value="">Barcha xodimlar</option><option value="agent" ${af.user === 'agent' ? 'selected' : ''}>AI agent</option>${ref.users.map((u) => `<option value="${u.id}" ${String(u.id) === af.user ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>
      <div class="seg sm">${[[1, 'Bugun'], [7, '7 kun'], [30, '30 kun']].map(([d, l]) => `<button type="button" class="${af.days === d ? 'on' : ''}" data-days="${d}">${l}</button>`).join('')}</div>
      <span class="muted" style="margin-left:auto;font-size:13px">${rows.length} ta yozuv</span>
    </div>
    <ul class="audit">${rows.map((a) => {
      const d = new Date(a.created_at);
      const day = d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
      const sep = day !== lastDay ? `<li class="audit-day">${day}</li>` : ''; lastDay = day;
      return `${sep}<li><time>${d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</time><span class="avatar xs">${esc((a.actor_name || 'T').split(/\s+/).map((w) => w[0]).join('').slice(0, 2))}</span>
        <div><b>${esc(a.actor_name || 'Tizim')}</b> ${esc(ACT[a.action] || a.action)}${a.details ? `<small>${esc(a.details).slice(0, 220)}</small>` : ''}</div></li>`;
    }).join('') || '<li class="muted">Yozuv yo‘q</li>'}</ul>
  </section>`;
  bindUTabs(root, ctx);
  root.querySelector('#a-user').onchange = (e) => { af.user = e.target.value; ctx.refresh(); };
  root.querySelectorAll('[data-days]').forEach((b) => (b.onclick = () => { af.days = Number(b.dataset.days); ctx.refresh(); }));
  let qt; const q = root.querySelector('#a-search');
  q.oninput = () => { clearTimeout(qt); qt = setTimeout(async () => { af.q = q.value.trim(); await ctx.refresh(); const n = root.querySelector('#a-search'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 400); };
}
