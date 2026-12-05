import { api } from '../api.js';
import { esc, icons, toast, act } from '../ui.js';

export const usersMeta = { label: 'Xodimlar', sub: ['Barcha xodimlar', 'Rollar va ruxsatlar', 'Faoliyat tarixi'] };

let filter = 'all';
let query = '';
let ref = null; // { users, roles, permissions, defaults, meId }

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const SHORT = { crm: 'CRM', erp: 'ERP', coord: 'Koordinator', tasks: 'Vazifalar', 'purchases.approve': 'Xarid tasdig‘i', users: 'Xodimlar' };

/** Xavfsiz tasodifiy parol: 10 belgi, chalkash harflarsiz */
function genPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const a = new Uint32Array(10);
  crypto.getRandomValues(a);
  return Array.from(a, (n) => abc[n % abc.length]).join('');
}

export async function renderUsers(root, ctx) {
  ref = await api.get('/users');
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

  <div class="kpis">
    <div class="kpi"><span>Faol xodimlar</span><strong>${activeN}</strong><small>Jami ${users.length} ta</small></div>
    <div class="kpi"><span>Tizimga kira oladi</span><strong>${withLogin}</strong><small>Login-paroli bor faol xodimlar</small></div>
    <div class="kpi"><span>Faolsizlantirilgan</span><strong>${users.length - activeN}</strong><small class="muted">Ma’lumotlari saqlanadi</small></div>
  </div>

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
          <td><div class="who"><span class="avatar sm">${esc(u.initials)}</span><div><b>${esc(u.name)}</b><small>${esc(u.title || '')}${u.phone ? ` · ${esc(u.phone)}` : ''}</small></div></div></td>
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

function bind(root, ctx) {
  const search = root.querySelector('#u-search');
  search.oninput = () => {
    query = search.value; const pos = search.selectionStart;
    draw(root, ctx);
    const el = root.querySelector('#u-search'); el.focus(); el.setSelectionRange(pos, pos);
  };
  root.querySelectorAll('[data-filter]').forEach((b) => (b.onclick = () => { filter = b.dataset.filter; draw(root, ctx); }));
  root.querySelector('#add-user').onclick = () => userForm(null, ctx);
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
      <label class="field">Lavozim<input name="title" value="${esc(u?.title || '')}" placeholder="Masalan, Sotuv menejeri"></label>
    </div>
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
        ${isNew ? `<label class="field">Parol<span class="pw"><input name="password" value="${pw}" autocomplete="new-password"><button type="button" class="btn sm" id="regen">Yangi</button></span></label>` : '<div class="field muted" style="justify-content:flex-end;font-weight:400">Parolni 🔑 tugmasi orqali almashtiring</div>'}
      </div>
    </fieldset>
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
      permissions: [...form.querySelectorAll('[name=perm]:checked')].map((c) => c.value),
    };
    if (!isSelf) body.role = form.role.value;
    const wantsLogin = isNew ? giveLogin.checked : true;
    if (wantsLogin) body.login = form.login.value.trim();
    if (isNew && wantsLogin) body.password = form.password.value;
    if (isNew && wantsLogin && !body.login) return toast('Login kiriting');
    if (!isNew && !body.login && !u.hasLogin) delete body.login;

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
      showCredentials(u.name, r.login, form.password.value);
      ctx.refresh();
    } catch (err) { toast(err.message); } finally { btn.disabled = false; }
  };
  dlg.showModal();
}

/** Yaratilgan login-parolni ko'rsatish (bir marta) va nusxalash */
function showCredentials(name, login, password) {
  const dlg = document.getElementById('modal');
  const employeeUrl = location.hostname.endsWith('airoconcept.uz') ? 'https://my.airoconcept.uz/' : `${location.origin}/admin/`;
  const text = `Airoconcept tizimi\nManzil: ${employeeUrl}\nLogin: ${login}\nParol: ${password}`;
  dlg.innerHTML = `<form method="dialog">
    <h2>Kirish ma’lumotlari tayyor</h2>
    <p class="muted" style="margin:0;font-size:13px">${esc(name)} uchun. Parol faqat hozir ko‘rinadi — nusxa olib, xodimga yuboring.</p>
    <pre class="creds">${esc(text)}</pre>
    <div class="actions"><button class="btn" type="button" id="copy">Nusxa olish</button><button class="btn primary" type="button" data-close>Tayyor</button></div>
  </form>`;
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  dlg.querySelector('#copy').onclick = async () => {
    try { await navigator.clipboard.writeText(text); toast('Nusxa olindi'); } catch { toast('Nusxa olib bo‘lmadi — qo‘lda belgilang'); }
  };
  if (!dlg.open) dlg.showModal();
}
