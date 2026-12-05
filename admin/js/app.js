import { api, token } from './api.js';
import { esc, icons, toast, logoutIcon } from './ui.js';
import { renderCrm, crmMeta } from './views/crm.js';
import { renderErp, erpMeta } from './views/erp.js';
import { renderCoord, coordMeta } from './views/koordinator.js';
import { renderMyTasks, myTasksMeta } from './views/my-tasks.js';
import { renderUsers, usersMeta } from './views/users.js';
import { renderSettings, settingsMeta } from './views/settings.js';

const root = document.getElementById('root');

// hash -> bo'lim
const ROUTES = {
  crm: { section: 'crm', render: renderCrm, meta: crmMeta, icon: icons.crm },
  erp: { section: 'erp', render: renderErp, meta: erpMeta, icon: icons.erp },
  koordinator: { section: 'coord', render: renderCoord, meta: coordMeta, icon: icons.coord },
  vazifalarim: { section: 'tasks', render: renderMyTasks, meta: myTasksMeta, icon: icons.list },
  xodimlar: { section: 'users', render: renderUsers, meta: usersMeta, icon: icons.team },
  sozlamalar: { section: 'settings', render: renderSettings, meta: settingsMeta, icon: icons.gear },
};

let me = null;
let events = null;
let rendering = false;
let pending = false;

// ---------------- Login ----------------
const DEMO = [
  ['ega@airoconcept.uz', 'Rahbar', 'Hamma panellar'],
  ['sotuv@airoconcept.uz', 'Sotuv menejeri', 'CRM'],
  ['hisob@airoconcept.uz', 'Buxgalter', 'ERP'],
  ['koordinator@airoconcept.uz', 'Koordinator', 'Nazorat'],
  ['bobur', 'Ishchi (Bobur)', 'Mening vazifalarim'],
];
const showDemo = ['localhost', '127.0.0.1'].includes(location.hostname);

function renderLogin(error = '') {
  events?.close(); events = null; me = null;
  root.innerHTML = `
  <div class="login">
    <form class="login-card" id="login-form">
      <div class="brand"><img src="assets/logo.png" alt="Airoconcept logotipi"><span class="brand-text"><b>AIRO</b><small>concept</small></span></div>
      <h1>Tizimga kirish</h1>
      <p>CRM, ERP va Koordinator — AI agent boshqaruvida</p>
      ${error ? `<div class="login-error">${esc(error)}</div>` : ''}
      <label class="field" for="login">Login, email yoki telefon<input id="login" name="login" required autocomplete="username" placeholder="ism@airoconcept.uz"></label>
      <label class="field" for="password">Parol<input id="password" name="password" type="password" required autocomplete="current-password"></label>
      <button class="btn primary" type="submit">Kirish</button>
      ${showDemo ? `<p style="font-size:12px">Demo hisoblar (parol: <b>demo1234</b>):</p>
      <div class="demo-users">${DEMO.map(([e, r, s]) => `<button type="button" data-email="${e}"><b>${r}</b>${s}</button>`).join('')}</div>` : ''}
    </form>
  </div>`;
  const form = document.getElementById('login-form');
  form.querySelectorAll('[data-email]').forEach((b) => (b.onclick = () => { form.login.value = b.dataset.email; form.password.value = 'demo1234'; form.requestSubmit(); }));
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const r = await api.post('/auth/login', { login: form.login.value, password: form.password.value });
      token.set(r.token);
      me = r.user;
      startApp();
    } catch (err) {
      renderLogin(err.message);
    }
  };
}

// ---------------- Ilova qobig'i ----------------
function allowedRoutes() {
  return Object.entries(ROUTES).filter(([, r]) => me.permissions.includes(r.section));
}

function currentKey() {
  const key = location.hash.replace('#/', '');
  const allowed = allowedRoutes().map(([k]) => k);
  return allowed.includes(key) ? key : allowed[0];
}

function renderShell() {
  root.innerHTML = `
  <div class="layout">
    <nav class="sidebar" aria-label="Asosiy menyu">
      <a href="#/" class="brand"><img src="assets/logo.png" alt="Airoconcept logotipi"><span class="brand-text"><b>AIRO</b><small>concept</small></span></a>
      <div class="nav-group"><span class="nav-label">TIZIMLAR</span><div id="main-nav"></div></div>
      <div class="nav-group"><span class="nav-label" id="sub-label"></span><div id="sub-nav"></div></div>
      <div class="agent-status">
        <div><span class="dot"></span><b>AI agent faol</b></div>
        <p id="agent-status-text">…</p>
      </div>
    </nav>
    <main class="content" id="app"></main>
  </div>`;
}

async function renderRoute() {
  if (rendering) { pending = true; return; }
  rendering = true;
  try {
    const key = currentKey();
    if (!key) { root.innerHTML = '<div class="login"><div class="login-card"><h1>Panel yo‘q</h1><p>Sizga hali hech qaysi bo‘limga ruxsat berilmagan. Rahbarga murojaat qiling.</p><button class="btn" id="logout">Chiqish</button></div></div>'; return; }
    if (location.hash !== `#/${key}`) history.replaceState(null, '', `#/${key}`);
    const r = ROUTES[key];
    document.getElementById('main-nav').innerHTML = allowedRoutes().map(([k, v]) =>
      `<a href="#/${k}" class="nav-item ${k === key ? 'active' : ''}" ${k === key ? 'aria-current="page"' : ''}>${v.icon}${esc(v.meta.label)}</a>`).join('');
    document.getElementById('sub-label').textContent = r.meta.label.toUpperCase();
    const sub = document.getElementById('sub-nav');
    sub.innerHTML = r.meta.sub.map((s, i) => `<button type="button" class="sub-item ${i === 0 ? 'active' : ''}" data-sub="${esc(s)}">${esc(s)}</button>`).join('');
    sub.querySelectorAll('[data-sub]').forEach((b) => { if (!b.classList.contains('active')) b.onclick = () => toast(`«${b.dataset.sub}» bo‘limi keyingi bosqichda qo‘shiladi`); });
    document.title = `${r.meta.label} — Airoconcept`;

    const app = document.getElementById('app');
    if (!app.dataset.key || app.dataset.key !== key) { app.innerHTML = '<div class="loading">Yuklanmoqda…</div>'; app.dataset.key = key; }
    await r.render(app, { me, refresh: renderRoute, topbar });
    updateAgentStatus();
  } catch (e) {
    if (e.status !== 401) toast(e.message);
  } finally {
    rendering = false;
    if (pending) { pending = false; renderRoute(); }
  }
}

/** Har bir sahifa tepasidagi foydalanuvchi bloki */
function topbar(left = '') {
  return `<div class="topbar">${left}
    <div class="user">
      <span class="avatar">${esc(me.initials || '?')}</span>
      <div class="user-meta"><b>${esc(me.name)}</b><span>${esc(me.title || '')}</span></div>
      <button class="icon-btn logout" id="logout" aria-label="Chiqish" title="Chiqish">${logoutIcon}</button>
    </div>
  </div>`;
}
document.addEventListener('click', (e) => {
  if (e.target.closest('#logout')) { token.clear(); renderLogin(); }
});

async function updateAgentStatus() {
  try {
    const s = await api.get('/agent/status');
    document.getElementById('agent-status-text').textContent =
      `Bugun ${s.actionsToday} ta harakat bajardi, ${s.pending + s.purchasesPending} ta ish tasdiq kutmoqda`;
    // Xodimlar menyusida yangi kirish so'rovlari soni
    const link = document.querySelector('#main-nav a[href="#/xodimlar"]');
    if (link) {
      link.querySelector('.nav-badge')?.remove();
      if (s.accessRequests) link.insertAdjacentHTML('beforeend', `<span class="nav-badge" title="Kirish so‘rovlari">${s.accessRequests}</span>`);
    }
  } catch { /* */ }
}

function startApp() {
  renderShell();
  renderRoute();
  events?.close();
  let t;
  events = api.events((ev) => {
    if (ev.scope === 'none') return;
    if (ev.message && ev.by !== me?.name) toast(ev.message);
    clearTimeout(t);
    t = setTimeout(renderRoute, 250); // bir nechta hodisani bittaga yig'amiz
  }, async (ev) => {
    // rahbar mening ruxsatlarimni o'zgartirdi yoki faolsizlantirdi
    if (ev.userId !== me?.id) return;
    try {
      me = await api.get('/auth/me');
      toast('Ruxsatlaringiz yangilandi');
      renderShell(); renderRoute();
    } catch { /* 401 -> login oynasi */ }
  });
}

window.addEventListener('hashchange', () => { if (me) { renderRoute(); window.scrollTo(0, 0); } });
window.addEventListener('airo:logout', () => renderLogin('Sessiya tugadi, qayta kiring'));

// ---------------- Start ----------------
const tg = window.Telegram?.WebApp;
const inTelegram = !!tg?.initData;

(async () => {
  // Telegram ichida ochilgan bo'lsa: login-parolsiz, Telegram ID orqali kirish
  if (inTelegram) {
    tg.ready();
    tg.expand();
    document.documentElement.classList.add('in-telegram');
    try {
      const r = await api.post('/auth/telegram', { initData: tg.initData });
      token.set(r.token);
      me = r.user;
      return startApp();
    } catch (e) {
      token.clear();
      return renderLogin(e.message);
    }
  }
  if (!token.get()) return renderLogin();
  try {
    me = await api.get('/auth/me');
    startApp();
  } catch (e) {
    renderLogin(e.status === 401 ? '' : e.message);
  }
})();
