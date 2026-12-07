// Telegram WebApp qatlami: xodimlar paneli bot ichida ilova kabi ishlashi uchun.
// - Telegram «Orqaga» tugmasi: ochiq oyna (lid kartasi, panel, modal, menyu) bo'lsa — uni yopadi, aks holda oldingi sahifaga
// - pastga surilganda ilova yopilib ketmasin (ro'yxatlar, kanban aylantiriladi)
// - Telegram mavzusi (tungi/kunduzgi), xavfsiz hudud (iPhone "chelak"i), tebranish (haptic)
// - bot xabaridagi tugmadan kerakli sahifa/lidga to'g'ridan-to'g'ri o'tish (start_param yoki #/manzil)
export const tg = window.Telegram?.WebApp;
export const inTelegram = !!tg?.initData;
const ver = (v) => { try { return tg?.isVersionAtLeast?.(v); } catch { return false; } };

export const haptic = {
  tap: () => { try { tg?.HapticFeedback?.selectionChanged(); } catch { /* */ } },
  ok: () => { try { tg?.HapticFeedback?.notificationOccurred('success'); } catch { /* */ } },
  err: () => { try { tg?.HapticFeedback?.notificationOccurred('error'); } catch { /* */ } },
  warn: () => { try { tg?.HapticFeedback?.notificationOccurred('warning'); } catch { /* */ } },
};

/** start_param: lead_12 | task_5 | order_7 | chat_3 | crm | vazifalarim ... → #/manzil */
export function startRoute() {
  const p = String(tg?.initDataUnsafe?.start_param || new URLSearchParams(location.search).get('tgWebAppStartParam') || '');
  if (!p) return null;
  let m;
  if ((m = /^lead_(\d+)$/.exec(p))) return `#/crm?lead=${m[1]}`;
  if ((m = /^order_(\d+)$/.exec(p))) return `#/erp?order=${m[1]}`;
  if ((m = /^task_(\d+)$/.exec(p))) return `#/vazifalarim?task=${m[1]}`;
  if ((m = /^chat_(\d+)$/.exec(p))) return `#/yozishmalar?c=${m[1]}`;
  if (/^[a-z]{2,20}$/.test(p)) return `#/${p}`;
  return null;
}

// ------------------------------------------------------------ «Orqaga» tugmasi
let homeRoute = '';
export const setHomeRoute = (r) => { homeRoute = r; updateBack(); };
const routeKey = () => (location.hash.replace(/^#\//, '').split(/[/?]/)[0]) || '';

/** Eng ustidagi ochiq qatlam: menyu (sheet/dropdown) yoki dialog */
function topLayer() {
  const pop = document.querySelector('.sheet, .dropdown');
  if (pop) return { close: () => document.querySelectorAll('.dropdown, .sheet, .sheet-backdrop').forEach((x) => x.remove()) };
  const dlgs = [...document.querySelectorAll('dialog[open]')];
  const d = dlgs[dlgs.length - 1];
  if (d) return { close: () => { const x = d.querySelector('[data-close-card], [data-dclose], [data-close]'); x ? x.click() : d.close(); } };
  return null;
}
function updateBack() {
  if (!inTelegram || !tg.BackButton) return;
  const show = !!topLayer() || (homeRoute && routeKey() !== homeRoute) || /\?/.test(location.hash);
  try { show ? tg.BackButton.show() : tg.BackButton.hide(); } catch { /* */ }
}
function onBack() {
  haptic.tap();
  const layer = topLayer();
  if (layer) { layer.close(); setTimeout(updateBack, 50); return; }
  if (/\?/.test(location.hash)) { location.hash = `#/${routeKey()}`; return; }
  if (history.length > 1 && document.referrer !== '' ) history.back();
  else location.hash = `#/${homeRoute}`;
}

/** Ishga tushirish (bir marta) */
export function initTelegram({ onTheme } = {}) {
  if (!inTelegram) return;
  try { tg.ready(); tg.expand(); } catch { /* */ }
  // pastga surish ilovani yopmasin (Bot API 7.7+)
  if (ver('7.7')) { try { tg.disableVerticalSwipes(); } catch { /* */ } }
  document.documentElement.classList.add('in-telegram');

  // xavfsiz hudud: to'liq ekran / iPhone
  const inset = () => {
    const s = tg.safeAreaInset || {}; const c = tg.contentSafeAreaInset || {};
    const r = document.documentElement.style;
    r.setProperty('--tg-top', `${(s.top || 0) + (c.top || 0)}px`);
    r.setProperty('--tg-bottom', `${(s.bottom || 0) + (c.bottom || 0)}px`);
  };
  inset();
  try { tg.onEvent('safeAreaChanged', inset); tg.onEvent('contentSafeAreaChanged', inset); } catch { /* */ }
  // Telegram mavzusi o'zgarsa (foydalanuvchi o'zi tanlamagan bo'lsa) — ergashamiz
  try { tg.onEvent('themeChanged', () => onTheme?.(tg.colorScheme === 'dark' ? 'dark' : 'light')); } catch { /* */ }

  // tashqi havolalar (xarita, sayt) Telegram ichida brauzerda ochilsin — ilova yopilib ketmasin
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="http"][target="_blank"]');
    if (!a || !tg.openLink) return;
    e.preventDefault();
    try { tg.openLink(a.href); } catch { window.open(a.href, '_blank'); }
  });

  if (tg.BackButton) {
    try { tg.BackButton.onClick(onBack); } catch { /* */ }
    window.addEventListener('hashchange', updateBack);
    new MutationObserver(() => requestAnimationFrame(updateBack))
      .observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
  }
}
