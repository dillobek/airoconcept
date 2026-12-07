import { api, token } from './api.js';
import { esc, icons, toast, openModal, ic } from './ui.js';
import { renderCrm, crmMeta } from './views/crm.js';
import { renderErp, erpMeta } from './views/erp.js';
import { renderCoord, coordMeta } from './views/koordinator.js';
import { renderMyTasks, myTasksMeta } from './views/my-tasks.js';
import { renderUsers, usersMeta } from './views/users.js';
import { renderSettings, settingsMeta } from './views/settings.js';
import { renderDashboard, dashboardMeta } from './views/dashboard.js';
import { renderAi, aiMeta } from './views/ai.js';
import { renderInbox, inboxMeta } from './views/inbox.js';
import { renderAds, adsMeta } from './views/ads.js';

import { tg, inTelegram, initTelegram, startRoute, setHomeRoute, haptic } from './tg.js';

const root = document.getElementById('root');

// hash -> bo'lim
const ROUTES = {
  dashboard: { section: 'dashboard', render: renderDashboard, meta: dashboardMeta, icon: icons.chart },
  crm: { section: 'crm', render: renderCrm, meta: crmMeta, icon: icons.crm },
  erp: { section: 'erp', render: renderErp, meta: erpMeta, icon: icons.erp },
  koordinator: { section: 'coord', render: renderCoord, meta: coordMeta, icon: icons.coord },
  yozishmalar: { section: 'inbox', render: renderInbox, meta: inboxMeta, icon: icons.chat },
  reklama: { section: 'ads', render: renderAds, meta: adsMeta, icon: icons.megaphone },
  ai: { section: 'ai', render: renderAi, meta: aiMeta, icon: icons.brain },
  vazifalarim: { section: ['tasks', 'coord'], render: renderMyTasks, meta: myTasksMeta, icon: icons.list },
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
  ['bobur', 'Ishchi (Bobur)', 'Vazifalar'],
];
const showDemo = ['localhost', '127.0.0.1'].includes(location.hostname);

function renderLogin(error = '') {
  events?.close(); events = null; me = null;
  document.documentElement.dataset.theme = (() => { try { return localStorage.getItem('airo-theme'); } catch { return null; } })()
    || (tg?.colorScheme === 'dark' || (!tg?.colorScheme && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light');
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
// Kompyuter: yon menyu + yuqori panel.  Telefon va Telegram WebApp: pastki navigatsiya (ilova kabi).
const store = {
  get(k, d = null) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* */ } },
};
const SHORT = { dashboard: 'Asosiy', yozishmalar: 'Chat', reklama: 'Reklama', ai: 'AI agent', crm: 'CRM', erp: 'ERP', koordinator: 'Nazorat', vazifalarim: 'Vazifalar', xodimlar: 'Xodimlar', sozlamalar: 'Sozlamalar' };
const svgI = (d, w = 18) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  chevron: svgI('<path d="M6 9l6 6 6-6"/>', 16),
  collapse: svgI('<path d="M11 17l-5-5 5-5M18 17l-5-5 5-5"/>'),
  moon: svgI('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
  sun: svgI('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  more: svgI('<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>', 22),
  logout: svgI('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/>'),
  key: svgI('<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>'),
};

let collapsed = store.get('airo-collapsed') === '1';
let openGroup = null;
let statusCache = { actionsToday: 0, pending: 0, purchasesPending: 0, accessRequests: 0, inboxUnread: 0 };
const mq = window.matchMedia('(max-width: 1023px)');

// ---- Tungi / kunduzgi rejim ----
function currentTheme() {
  const saved = store.get('airo-theme');
  if (saved) return saved;
  if (tg?.colorScheme) return tg.colorScheme === 'dark' ? 'dark' : 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
function applyTheme(theme = currentTheme()) {
  document.documentElement.dataset.theme = theme;
  if (inTelegram) {
    const bg = theme === 'dark' ? '#152120' : '#FFFFFF';
    try { tg.setHeaderColor(bg); tg.setBackgroundColor(theme === 'dark' ? '#0D1615' : '#F4F6F5'); tg.setBottomBarColor?.(bg); } catch { /* eski versiya */ }
  }
  const btn = document.getElementById('theme-btn');
  if (btn) btn.innerHTML = theme === 'dark' ? `${I.sun}<span class="txt">Kunduzgi</span>` : `${I.moon}<span class="txt">Tungi</span>`;
}
function toggleTheme() {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  store.set('airo-theme', next);
  applyTheme(next);
  haptic.tap();
}

// ---- Telefon ko'rinishi: kenglik < 1024 yoki Telegram ichida ----
const isMobile = () => inTelegram || mq.matches;
function applyMode() { document.documentElement.classList.toggle('m', isMobile()); }
mq.addEventListener?.('change', () => { applyMode(); closePopups(); if (me) renderRoute(); }); // telefon/kompyuter ko'rinishi almashsa, sahifa qayta chiziladi

function allowedRoutes() {
  // section — bitta ruxsat yoki ulardan biri yetarli bo'lgan ro'yxat
  return Object.entries(ROUTES).filter(([, r]) => [].concat(r.section).some((s) => me.permissions.includes(s)));
}
const subsOf = (v) => (typeof v.meta.sub === 'function' ? v.meta.sub(me) : v.meta.sub);

// Manzil: #/bo'lim yoki #/bo'lim?lead=12 (bot xabaridan kerakli lid/vazifaga o'tish)
const hashKey = () => location.hash.replace(/^#\/?/, '').split('?')[0];
const hashParams = () => new URLSearchParams(location.hash.split('?')[1] || '');
function currentKey() {
  const key = hashKey();
  const allowed = allowedRoutes().map(([k]) => k);
  return allowed.includes(key) ? key : allowed[0];
}

function renderShell() {
  applyMode();
  root.innerHTML = `
  <div class="app ${collapsed ? 'collapsed' : 'expanded'}" id="shell">
    <aside class="snav" aria-label="Asosiy menyu">
      <div class="snav-head">
        <a href="#/" class="snav-brand" title="Airoconcept"><img src="assets/logo.png" alt=""><b>Airoconcept</b><small>Mebel · Boshqaruv</small></a>
        <button class="collapse-btn" id="collapse-btn" type="button" aria-label="Menyuni yig‘ish" title="Menyuni yig‘ish">${I.collapse}</button>
      </div>
      <nav class="snav-list" id="snav-list"></nav>
      <div class="snav-foot">
        <div class="agent-mini" title="AI agent"><span class="dot"></span><span id="agent-status-text">AI agent faol</span></div>
        <button class="snav-item danger" type="button" data-logout>${I.logout}<span class="label">Chiqish</span></button>
      </div>
    </aside>
    <div class="shell-main">
      <header class="appbar">
        <img class="appbar-logo" src="assets/logo.png" alt="Airoconcept">
        <div class="crumbs"><span class="root">Boshqaruv paneli</span><span class="sep">/</span><b id="crumb"></b></div>
        <div class="appbar-actions">
          <button class="pill-btn" id="theme-btn" type="button" aria-label="Rejimni almashtirish"></button>
          <button class="round-btn" id="bell-btn" type="button" aria-label="Bildirishnomalar">${icons.bell}</button>
          <button class="avatar-btn" id="me-btn" type="button" aria-label="Profil menyusi"><span class="avatar">${esc(me.initials || '?')}</span></button>
        </div>
      </header>
      <main class="content" id="app"></main>
    </div>
    <nav class="tabbar" id="tabbar" aria-label="Pastki menyu"></nav>
  </div>`;
  applyTheme();
  document.getElementById('collapse-btn').onclick = () => {
    collapsed = !collapsed; store.set('airo-collapsed', collapsed ? '1' : '0');
    const sh = document.getElementById('shell');
    sh.classList.toggle('collapsed', collapsed); sh.classList.toggle('expanded', !collapsed);
  };
  document.getElementById('theme-btn').onclick = toggleTheme;
  document.getElementById('bell-btn').onclick = (e) => { e.stopPropagation(); togglePopup('bell'); };
  document.getElementById('me-btn').onclick = (e) => { e.stopPropagation(); togglePopup('me'); };
}

function badgeFor(key) {
  if (key === 'xodimlar' && statusCache.accessRequests) return `<span class="nav-badge" title="Kirish so‘rovlari">${statusCache.accessRequests}</span>`;
  if (key === 'yozishmalar' && statusCache.inboxUnread) return `<span class="nav-badge" title="O‘qilmagan yozishmalar">${statusCache.inboxUnread}</span>`;
  return '';
}

// Yon menyuda qaysi kichik bo'lim tanlanganini ko'rsatish: bo'lim o'zi aytadi (meta.current()),
// aks holda oxirgi bosilgan kichik bo'lim yoki birinchisi
const lastSub = {};
function currentSub(k) {
  const m = ROUTES[k]?.meta;
  let i;
  try { i = m?.current?.(); } catch { i = undefined; }
  if (!Number.isInteger(i) || i < 0) i = lastSub[k] ?? 0;
  return i;
}
let subRaf = 0;
function syncSub() {
  cancelAnimationFrame(subRaf);
  subRaf = requestAnimationFrame(() => {
    const k = (location.hash.replace(/^#\//, '').split(/[/?]/)[0]) || 'dashboard';
    const i = currentSub(k);
    document.querySelectorAll(`.snav-sub [data-route="${k}"]`).forEach((b) => b.classList.toggle('on', Number(b.dataset.idx) === i));
  });
}
new MutationObserver(syncSub).observe(document.getElementById('app') || document.body, { childList: true, subtree: true });

function renderNav(key) {
  const routes = allowedRoutes();
  // yon menyu: bo'limlar va ochiladigan kichik bo'limlar
  document.getElementById('snav-list').innerHTML = routes.map(([k, v]) => {
    const active = k === key;
    const open = openGroup === k || (openGroup === null && active);
    const subs = subsOf(v);
    const hasSub = subs.length > 1;
    return `<div class="snav-group ${open && hasSub ? 'open' : ''}">
      <button type="button" class="snav-item ${active ? 'active' : ''}" data-go="${k}" ${active ? 'aria-current="page"' : ''} title="${esc(v.meta.label)}">
        ${v.icon}<span class="label">${esc(v.meta.label)}</span>${badgeFor(k)}${hasSub ? `<span class="chev" data-toggle="${k}">${I.chevron}</span>` : ''}
      </button>
      ${hasSub ? `<div class="snav-sub">${subs.map((s, i) => `<button type="button" class="${active && i === currentSub(k) ? 'on' : ''}" data-sub="${esc(s)}" data-route="${k}" data-idx="${i}" data-first="${i === 0 ? 1 : 0}">${esc(s)}</button>`).join('')}</div>` : ''}
    </div>`;
  }).join('');

  // pastki menyu: 5 tagacha, ko'p bo'lsa "Yana"
  const max = 5;
  const PRIORITY = ['dashboard', 'crm', 'yozishmalar', 'ai', 'vazifalarim', 'reklama', 'erp', 'koordinator', 'xodimlar', 'sozlamalar'];
  const ordered = [...routes].sort((a, b) => PRIORITY.indexOf(a[0]) - PRIORITY.indexOf(b[0]));
  const tabs = ordered.length > max ? ordered.slice(0, max - 1) : ordered;
  const rest = ordered.length > max ? ordered.slice(max - 1) : [];
  const restActive = rest.some(([k]) => k === key);
  document.getElementById('tabbar').innerHTML = tabs.map(([k, v]) =>
    `<button type="button" class="tab ${k === key ? 'active' : ''}" data-go="${k}" ${k === key ? 'aria-current="page"' : ''}>${v.icon}<span class="lbl">${esc(SHORT[k] || v.meta.label)}</span>${badgeFor(k)}</button>`).join('')
    + (rest.length ? `<button type="button" class="tab ${restActive ? 'active' : ''}" id="more-btn">${I.more}<span class="lbl">Yana</span>${rest.some(([k]) => badgeFor(k)) ? '<span class="nav-badge">!</span>' : ''}</button>` : '');

  document.querySelectorAll('[data-go]').forEach((b) => (b.onclick = (e) => {
    const k = b.dataset.go;
    if (e.target.closest('[data-toggle]') || (k === key && !isMobile())) {
      openGroup = (openGroup === k || (openGroup === null && k === key)) ? '' : k;
      return renderNav(key);
    }
    haptic.tap();
    openGroup = null;
    location.hash = `#/${k}`;
  }));
  document.querySelectorAll('.snav-sub [data-sub]').forEach((b) => (b.onclick = () => {
    // har bir bo'lim o'z ichki tabini sessionStorage'dagi "sub:<bo'lim>" dan o'qiydi
    sessionStorage.setItem(`sub:${b.dataset.route}`, b.dataset.idx);
    lastSub[b.dataset.route] = Number(b.dataset.idx);
    haptic.tap();
    if (location.hash === `#/${b.dataset.route}`) renderRoute(); else location.hash = `#/${b.dataset.route}`;
  }));
  document.getElementById('more-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openSheet(rest, key); });
}

// ---- Ochiladigan oynalar: bildirishnomalar, profil, "Yana" ----
function closePopups() { document.querySelectorAll('.dropdown, .sheet, .sheet-backdrop').forEach((x) => x.remove()); }
document.addEventListener('click', (e) => { if (!e.target.closest('.dropdown, .sheet')) closePopups(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePopups(); });

function togglePopup(kind) {
  const was = document.querySelector(`.dropdown[data-kind="${kind}"]`);
  closePopups();
  if (was) return;
  const s = statusCache;
  const perms = me.permissions;
  let html;
  if (kind === 'bell') {
    const items = [
      perms.includes('users') && s.accessRequests ? ['xodimlar', 'Kirish so‘rovlari', 'Telegram orqali ruxsat kutmoqda', s.accessRequests] : null,
      perms.includes('erp') && s.purchasesPending ? ['erp', 'Xarid so‘rovlari', 'Tasdig‘ingizni kutmoqda', s.purchasesPending] : null,
      s.pending && ['crm', 'erp', 'coord'].some((x) => perms.includes(x)) ? [perms.includes('crm') ? 'crm' : (perms.includes('coord') ? 'koordinator' : null), 'Agent tavsiyalari', 'Bajarish yoki rad etish kerak', s.pending] : null,
    ].filter((x) => x && x[0]);
    html = `<h3>Bildirishnomalar</h3>${items.map(([k, t, d, n]) => `<button class="dd-item" data-go-dd="${k}"><span>${t}<small>${d}</small></span><span class="num">${n}</span></button>`).join('') || '<div class="dd-empty">Yangi bildirishnoma yo‘q</div>'}
      <div class="dd-empty" style="padding-top:4px">AI agent bugun ${s.actionsToday} ta ishni bajardi.</div>`;
  } else {
    html = `<div class="dd-me"><span class="avatar">${esc(me.initials || '?')}</span><div><b>${esc(me.name)}</b><small>${esc(me.title || me.roleName || '')}${me.login ? ` · ${esc(me.login)}` : ''}</small></div></div>
      <button class="dd-item" id="dd-theme">${currentTheme() === 'dark' ? I.sun : I.moon}<span>${currentTheme() === 'dark' ? 'Kunduzgi rejim' : 'Tungi rejim'}</span></button>
      ${me.login || me.email ? `<button class="dd-item" id="dd-pass">${I.key}<span>Parolni o‘zgartirish</span></button>` : ''}
      <button class="dd-item danger" data-logout>${I.logout}<span>Chiqish</span></button>`;
  }
  document.querySelector('.appbar').insertAdjacentHTML('beforeend', `<div class="dropdown" data-kind="${kind}" role="menu">${html}</div>`);
  const dd = document.querySelector('.dropdown');
  dd.querySelectorAll('[data-go-dd]').forEach((b) => (b.onclick = () => { closePopups(); location.hash = `#/${b.dataset.goDd}`; }));
  dd.querySelector('#dd-theme')?.addEventListener('click', () => { toggleTheme(); closePopups(); });
  dd.querySelector('#dd-pass')?.addEventListener('click', () => {
    closePopups();
    openModal({
      title: 'Parolni o‘zgartirish',
      fields: [
        { name: 'current', label: 'Joriy parol', type: 'password', required: true },
        { name: 'next', label: 'Yangi parol (kamida 8 belgi)', type: 'password', required: true },
        { name: 'again', label: 'Yangi parolni takrorlang', type: 'password', required: true },
      ],
      submitText: 'O‘zgartirish',
      onSubmit: async (v) => {
        if (v.next !== v.again) throw new Error('Yangi parollar mos emas');
        const r = await api.post('/auth/password', { current: v.current, next: v.next });
        token.set(r.token);
        toast('Parol o‘zgartirildi. Boshqa qurilmalardagi sessiyalar yopildi');
      },
    });
  });
}

function openSheet(rest, key) {
  closePopups();
  document.body.insertAdjacentHTML('beforeend', `<div class="sheet-backdrop"></div><div class="sheet" role="dialog" aria-label="Boshqa bo‘limlar">
    ${rest.map(([k, v]) => `<button class="dd-item ${k === key ? 'active' : ''}" data-go-dd="${k}">${v.icon}<span>${esc(v.meta.label)}</span>${badgeFor(k)}</button>`).join('')}
    <button class="dd-item" id="sh-theme">${currentTheme() === 'dark' ? I.sun : I.moon}<span>${currentTheme() === 'dark' ? 'Kunduzgi rejim' : 'Tungi rejim'}</span></button>
    <button class="dd-item danger" data-logout>${I.logout}<span>Chiqish</span></button>
  </div>`);
  const sh = document.querySelector('.sheet');
  sh.querySelectorAll('[data-go-dd]').forEach((b) => (b.onclick = () => { closePopups(); location.hash = `#/${b.dataset.goDd}`; }));
  sh.querySelector('#sh-theme').onclick = () => { toggleTheme(); closePopups(); };
}

async function renderRoute() {
  if (rendering) { pending = true; return; }
  rendering = true;
  try {
    const key = currentKey();
    if (!key) { root.innerHTML = '<div class="login"><div class="login-card"><h1>Panel yo‘q</h1><p>Sizga hali hech qaysi bo‘limga ruxsat berilmagan. Rahbarga murojaat qiling.</p><button class="btn" data-logout>Chiqish</button></div></div>'; return; }
    if (hashKey() !== key) history.replaceState(null, '', `#/${key}`);
    setHomeRoute(allowedRoutes()[0]?.[0] || key);
    const r = ROUTES[key];
    renderNav(key);
    document.getElementById('crumb').textContent = r.meta.label;
    document.title = `${r.meta.label} — Airoconcept`;

    const app = document.getElementById('app');
    if (!app.dataset.key || app.dataset.key !== key) { app.innerHTML = '<div class="loading">Yuklanmoqda…</div>'; app.dataset.key = key; }
    const params = hashParams();
    // parametr (lead=, task=...) bir marta ishlatiladi — sahifa yangilanganda qayta ochilmasin
    if ([...params.keys()].length) history.replaceState(null, '', `#/${key}`);
    await r.render(app, { me, refresh: renderRoute, topbar, params });
    updateAgentStatus(key);
  } catch (e) {
    if (e.status !== 401) toast(e.message);
  } finally {
    rendering = false;
    if (pending) { pending = false; renderRoute(); }
  }
}

/** Sahifa tepasidagi qo'shimcha qator (masalan, qidiruv). Foydalanuvchi bloki endi yuqori panelda. */
function topbar(left = '') {
  return left ? `<div class="topbar">${left}</div>` : '';
}
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-logout], #logout')) { closePopups(); token.clear(); renderLogin(); }
});

async function updateAgentStatus(key) {
  try {
    statusCache = await api.get('/agent/status');
    const s = statusCache;
    const el = document.getElementById('agent-status-text');
    if (el) el.textContent = `AI agent: bugun ${s.actionsToday} ta ish, ${s.pending + s.purchasesPending} ta tasdiq kutmoqda`;
    const seesAgent = ['crm', 'erp', 'coord'].some((x) => me.permissions.includes(x));
    const total = (me.permissions.includes('users') ? s.accessRequests : 0) + (me.permissions.includes('erp') ? s.purchasesPending : 0) + (seesAgent ? s.pending : 0);
    const bell = document.getElementById('bell-btn');
    if (bell) { bell.querySelector('.badge-dot')?.remove(); if (total) bell.insertAdjacentHTML('beforeend', '<span class="badge-dot"></span>'); }
    if (key) renderNav(key);
    demoBanner(key, s.demo);
  } catch { /* */ }
}

// Demo (sinov) ma'lumotlari haqiqiy hisobotlarga aralashmasin: statistikali bo'limlarda ogohlantirish
function demoBanner(key, demo) {
  const app = document.getElementById('app');
  app?.querySelector('.demo-banner')?.remove();
  if (!app || !demo?.any || !['dashboard', 'crm', 'erp', 'reklama', 'koordinator'].includes(key)) return;
  const canClear = me.permissions.includes('settings');
  app.insertAdjacentHTML('afterbegin', `<div class="demo-banner" role="status">${ic('alert')}
    <div><b>Hisobotlarda demo (sinov) ma’lumotlar bor</b><span>${demo.leads} ta lid, ${demo.orders} ta buyurtma, ${demo.transactions} ta kassa yozuvi — raqamlar haqiqiy holatni ko‘rsatmaydi.${demo.realLeads ? ` Haqiqiy lidlar: ${demo.realLeads} ta.` : ''}</span></div>
    ${canClear ? '<button class="btn sm" type="button" id="demo-clear">Demo ma’lumotlarni o‘chirish</button>' : ''}</div>`);
  app.querySelector('#demo-clear')?.addEventListener('click', async (e) => {
    if (!window.confirm('Faqat demo (sinov) belgili yozuvlar o‘chiriladi: lidlar, buyurtmalar, kassa, vazifalar, demo xodimlar. Haqiqiy ma’lumotlarga tegilmaydi. Davom etamizmi?')) return;
    e.currentTarget.disabled = true;
    try { await api.del('/settings/demo'); toast('Demo ma’lumotlar o‘chirildi — hisobotlar endi faqat haqiqiy ma’lumotdan'); renderRoute(); } catch (err) { toast(err.message); e.currentTarget.disabled = false; }
  });
}

// Boshqa xodimning o'zgarishi kelganda: foydalanuvchi yozayotgan yoki oyna (lid kartasi va h.k.) ochiq bo'lsa,
// sahifani darhol qayta chizmaymiz (yozgani o'chib ketmasin) — oyna yopilgach/yozib bo'lgach yangilanadi
let stale = false;
const busy = () => !!document.querySelector('dialog[open], .sheet') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
function softRefresh() { if (busy()) { stale = true; return; } stale = false; renderRoute(); }
document.addEventListener('close', () => { if (stale) setTimeout(softRefresh, 60); }, true);
document.addEventListener('focusout', () => { if (stale) setTimeout(softRefresh, 300); });

function startApp() {
  renderShell();
  renderRoute();
  events?.close();
  let t;
  events = api.events((ev) => {
    if (ev.scope === 'none') return;
    // Yangi xabar: Yozishmalar ochiq bo'lsa — o'sha sahifa yangilanadi, aks holda faqat menyudagi hisoblagich
    if (ev.type === 'inbox') {
      clearTimeout(t);
      t = setTimeout(() => (currentKey() === 'yozishmalar' ? renderRoute() : updateAgentStatus(currentKey())), 250);
      return;
    }
    if (ev.message && ev.by !== me?.name) toast(ev.message);
    clearTimeout(t);
    t = setTimeout(softRefresh, 250); // bir nechta hodisani bittaga yig'amiz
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

(async () => {
  // Telegram ichida ochilgan bo'lsa: login-parolsiz, Telegram ID orqali kirish
  if (inTelegram) {
    initTelegram({ onTheme: (t) => { if (!store.get('airo-theme')) applyTheme(t); } });
    const sr = startRoute();
    if (sr && !location.hash.includes('?')) history.replaceState(null, '', sr);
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
