// =====================================================================================
// Ikonlar tizimi — yagona manba (single source of truth)
//
// Qoidalar (barcha glif bir xil ko'rinishi uchun):
//   • 24×24 setka, ish maydoni 2..22 (2px xavfsiz chekka), optik markaz 12,12
//   • Chiziq: stroke=currentColor, 1.75 qalinlik, yumaloq uchlar va burchaklar
//   • Chiziq atributlari tashqi <svg> da — <use> ichiga meros bo'ladi, shuning uchun
//     CSS'da `.btn.primary .ic { stroke-width: 2.2 }` kabi qoidalar ishlayveradi
//   • To'ldirilgan detallar (nuqtalar, logotiplar) glif ichida fill="currentColor"
//   • Rang faqat currentColor — tungi/kunduzgi rejimga avtomatik moslashadi
//
// Ishlash tartibi: barcha glif bitta yashirin <svg> sprite ichiga <symbol> bo'lib bir marta
// joylanadi, sahifada esa faqat <svg><use href="#i-nom"/></svg> qoladi — DOM yengil,
// ro'yxat/jadvallarda yuzlab ikon bo'lsa ham path'lar takrorlanmaydi.
//
// API:
//   ic('phone')                        → <svg class="ic">…  (o'lcham CSS'dan, standart 16px)
//   ic('phone', 'sm')                  → qo'shimcha class (eski chaqiruvlar bilan mos)
//   ic('phone', { size: 20, cls, label: 'Qo‘ng‘iroq' })
//        label berilsa — role="img" + <title> (ekran o'quvchilar uchun), aks holda aria-hidden
//   icons.search                       → eski uslub (o'lcham atributda, .ic class'siz)
// =====================================================================================

const DOT = (cx, cy, r = 0.9) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor" stroke="none"/>`;

/** Tishli g'ildirak — tishlar matematik teng taqsimlanadi (qo'lda chizilgan egri o'rniga) */
function gear(teeth = 8, R = 9.25, r = 7, tip = 0.17, base = 0.3) {
  const pt = (a, rad) => `${(12 + rad * Math.cos(a)).toFixed(2)} ${(12 + rad * Math.sin(a)).toFixed(2)}`;
  const step = (2 * Math.PI) / teeth;
  let d = '';
  for (let i = 0; i < teeth; i++) {
    const a = i * step - Math.PI / 2;
    d += `${i ? 'L' : 'M'}${pt(a - base, r)}L${pt(a - tip, R)}L${pt(a + tip, R)}L${pt(a + base, r)}`;
    d += `A${r} ${r} 0 0 1 ${pt(a + step - base, r)}`;
  }
  return `<path d="${d}Z"/><circle cx="12" cy="12" r="3"/>`;
}

const PHONE = 'M21 16.4v2.9a1.9 1.9 0 0 1-2.1 1.9 18.8 18.8 0 0 1-8.2-2.9 18.5 18.5 0 0 1-5.7-5.7A18.8 18.8 0 0 1 2.1 4.3 1.9 1.9 0 0 1 4 2.2h2.9a1.9 1.9 0 0 1 1.9 1.6c.1.9.3 1.7.6 2.5a1.9 1.9 0 0 1-.4 2L7.8 9.5a15.2 15.2 0 0 0 5.7 5.7l1.2-1.2a1.9 1.9 0 0 1 2-.4c.8.3 1.6.5 2.5.6a1.9 1.9 0 0 1 1.8 2.2z';
const SHEET = 'M14 3H6.5A2.5 2.5 0 0 0 4 5.5v13A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V9z';
const STAR4 = 'M12 3.5 13.6 8 18 9.6 13.6 11.2 12 15.7l-1.6-4.5L6 9.6 10.4 8z';

/** Glif registri: nom → <symbol> ichidagi SVG */
const GLYPHS = {
  // ---- Navigatsiya / bo'limlar
  dashboard: '<rect x="3.5" y="3.5" width="7" height="8.5" rx="2"/><rect x="13.5" y="3.5" width="7" height="5" rx="2"/><rect x="13.5" y="11.5" width="7" height="9" rx="2"/><rect x="3.5" y="15" width="7" height="5.5" rx="2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.75 20a6.5 6.5 0 0 1 12.5 0"/><path d="M15.5 4.6a3.5 3.5 0 0 1 0 6.8M17.6 14.4a6.5 6.5 0 0 1 3.65 5.6"/>',
  layers: '<path d="M12 3.5 3 8l9 4.5L21 8z"/><path d="m3 12 9 4.5 9-4.5M3 16l9 4.5 9-4.5"/>',
  calendarCheck: '<rect x="3.5" y="4.5" width="17" height="16" rx="2.5"/><path d="M8 2.5v4M16 2.5v4M3.5 10h17M9 15l2 2 4-4"/>',
  inbox: '<path d="M4.5 4.5h15a1.5 1.5 0 0 1 1.5 1.5v9.5a1.5 1.5 0 0 1-1.5 1.5H9.5L4.6 20.6a.4.4 0 0 1-.6-.3V6a1.5 1.5 0 0 1 1.5-1.5z"/><path d="M8 9.5h8M8 13h5"/>',
  megaphone: '<path d="M3.5 10v4a1 1 0 0 0 1 1h2.5l7 4.5v-15L7 9H4.5a1 1 0 0 0-1 1z"/><path d="M17.5 9a4 4 0 0 1 0 6M8 15l1 5"/>',
  ai: '<rect x="5" y="5" width="14" height="14" rx="3.5"/><path d="M9 2.5V5M15 2.5V5M9 19v2.5M15 19v2.5M2.5 9H5M2.5 15H5M19 9h2.5M19 15h2.5"/><path d="m12 8.6 1 2.4 2.4 1-2.4 1-1 2.4-1-2.4-2.4-1 2.4-1z"/>',
  tasks: '<path d="M10 6.5h10M10 12h10M10 17.5h10"/><path d="m3.75 6.5 1.25 1.25L7.25 5.5M3.75 12l1.25 1.25L7.25 11M3.75 17.5l1.25 1.25 2.25-2.25"/>',
  userPlus: '<circle cx="10" cy="8" r="3.8"/><path d="M3 20.5c.9-3.7 3.6-5.7 7-5.7 1.6 0 3 .4 4.2 1.2M19 14v6M16 17h6"/>',
  gear: gear(),

  // ---- Ilova qobig'i
  bell: '<path d="M6 10a6 6 0 0 1 12 0c0 4.6 1.4 6.1 2 6.5H4c.6-.4 2-1.9 2-6.5z"/><path d="M10.2 19.75a2 2 0 0 0 3.6 0"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronsLeft: '<path d="m11 17-5-5 5-5M18 17l-5-5 5-5"/>',
  moon: '<path d="M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5a6.6 6.6 0 0 0 9.7 9.7z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v1.5M12 20v1.5M5.3 5.3l1 1M17.7 17.7l1 1M2.5 12H4M20 12h1.5M5.3 18.7l1-1M17.7 6.3l1-1"/>',
  more: `${DOT(5, 12, 1.6)}${DOT(12, 12, 1.6)}${DOT(19, 12, 1.6)}`,
  logout: '<path d="M14.5 4h3A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-3M10 16.5 5.5 12 10 7.5M5.5 12H15"/>',
  refresh: '<path d="M20 11.5A8 8 0 0 0 5.6 6.6L4 8.5M4 4v4.5h4.5"/><path d="M4 12.5a8 8 0 0 0 14.4 4.9l1.6-1.9M20 20v-4.5h-4.5"/>',
  crown: '<path d="m3.5 8 4 4L12 5l4.5 7 4-4-1.75 10H5.25z"/><path d="M5.5 21h13"/>',

  // ---- Ko'rinishlar va amallar
  kanban: '<rect x="3" y="3.5" width="18" height="17" rx="3"/><path d="M8.5 8v7M12.5 8v9.5M16.5 8v4.5"/>',
  list: `<path d="M9 6h11M9 12h11M9 18h11"/>${DOT(4.5, 6)}${DOT(4.5, 12)}${DOT(4.5, 18)}`,
  chart: '<path d="M3.5 3.5v15a2 2 0 0 0 2 2h15"/><path d="M8 16v-4M12.5 16V8M17 16v-6.5"/>',
  funnel: '<path d="M3.5 4.5h17l-6.5 8v6l-4 2v-8z"/>',
  link: '<path d="M10 13.5a4.5 4.5 0 0 0 6.8.5l2.8-2.8a4.5 4.5 0 0 0-6.4-6.4l-1.4 1.4"/><path d="M14 10.5a4.5 4.5 0 0 0-6.8-.5l-2.8 2.8a4.5 4.5 0 0 0 6.4 6.4l1.4-1.4"/>',
  book: '<path d="M4 19V5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21"/><path d="M6.5 21H20M9 7.5h6"/>',
  download: '<path d="M12 3.5v11M7.5 10l4.5 4.5 4.5-4.5M4.5 19.5h15"/>',
  sheet: '<rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/><path d="M3.5 9h17M3.5 14.5h17M9.5 9v11.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  user: '<circle cx="12" cy="8" r="3.8"/><path d="M4.5 20.5c.9-3.7 3.8-5.7 7.5-5.7s6.6 2 7.5 5.7"/>',
  clock: '<circle cx="12" cy="12" r="8.75"/><path d="M12 7.5V12l3 2"/>',
  x: '<path d="m17.5 6.5-11 11M6.5 6.5l11 11"/>',
  ruler: '<path d="M3.6 15.9 15.9 3.6a1.3 1.3 0 0 1 1.8 0l2.7 2.7a1.3 1.3 0 0 1 0 1.8L8.1 20.4a1.3 1.3 0 0 1-1.8 0l-2.7-2.7a1.3 1.3 0 0 1 0-1.8z"/><path d="m7.5 12.5 1.8 1.8M10.5 9.5l1.8 1.8M13.5 6.5l1.8 1.8"/>',
  phone: `<path d="${PHONE}"/>`,
  phoneOff: `<path d="${PHONE}"/><path d="m3 3 18 18"/>`,
  check: '<path d="M5 12.5 9.5 17 19 7.5"/>',
  checkCircle: '<circle cx="12" cy="12" r="8.75"/><path d="m8.3 12.3 2.6 2.6 4.9-5.4"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 7 8.5 6 8.5-6"/>',
  pause: '<circle cx="12" cy="12" r="8.75"/><path d="M10 9v6M14 9v6"/>',
  note: `<path d="${SHEET}"/><path d="M14 3v6h6M8 13h8M8 17h5"/>`,
  task: '<rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><path d="m8.3 12.3 2.6 2.6 4.9-5.4"/>',
  message: '<path d="M20.5 11.5a8.5 8.5 0 0 1-12.6 7.5L3.5 20.5l1.5-4.4a8.5 8.5 0 1 1 15.5-4.6z"/>',
  alert: '<path d="M10.3 4 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4"/>' + DOT(12, 17, 1),
  palette: `<path d="M12 3a9 9 0 0 0 0 18c1 0 1.7-.8 1.7-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.8-1.7 1.7-1.7h2A5.6 5.6 0 0 0 21 9.6C21 5.9 17 3 12 3z"/>${DOT(7.5, 11.5, 1)}${DOT(10, 7.5, 1)}${DOT(14.5, 7.5, 1)}`,
  contract: `<path d="${SHEET}"/><path d="M14 3v6h6M8.5 15.5l2.2 2.2 4.3-4.7"/>`,
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  stage: '<circle cx="12" cy="12" r="8.75"/><path d="M9 12h6M12.5 9l3 3-3 3"/>',
  flame: '<path d="M12 21.5c3.9 0 6.8-2.6 6.8-6.5 0-3.4-2.3-5.8-4-7.8-.4 1.7-1.3 2.8-2.7 3.4.1-3.2-1.4-5.8-3.8-7.8.3 3.3-3.4 5.7-3.4 10.6 0 4.9 3 8.1 7.1 8.1z"/>',
  globe: '<circle cx="12" cy="12" r="8.75"/><path d="M3.5 12h17M12 3.3a13.5 13.5 0 0 1 0 17.4M12 3.3a13.5 13.5 0 0 0 0 17.4"/>',
  camera: `<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/>${DOT(17.3, 6.7)}`,
  thumb: '<path d="M7.5 10.5v10M15 6.4 14.2 10h5.3a2 2 0 0 1 1.9 2.6l-2.1 6.4a2 2 0 0 1-1.9 1.5H7.5v-10l3.9-7.4a2.6 2.6 0 0 1 3.6 3.3zM3.5 10.5h4v10h-4z"/>',
  plane: '<path d="M21 3.5 2.8 10.6c-.8.3-.8 1.4 0 1.7l4.7 1.6 1.7 5.5c.2.7 1.1.9 1.6.4l2.6-2.4 4.7 3.5c.6.4 1.4.1 1.6-.6L22.4 4.7c.2-.8-.6-1.5-1.4-1.2z"/><path d="m7.5 13.9 9.2-6.4-6.9 7.9"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.3-4.3"/>',
  play: '<rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="m10 9 5 3-5 3z" fill="currentColor"/>',
  music: '<path d="M9 18V5.5l11-2v12.5"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  heart: '<path d="M19.6 12.7 12 20.2l-7.6-7.5a4.9 4.9 0 0 1 7.6-6.1 4.9 4.9 0 0 1 7.6 6.1z"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 7.7-1.5"/>',
  key: '<circle cx="7.5" cy="15.5" r="4"/><path d="m10.4 12.6 9.1-9.1M16.5 6.5 19 9M14 9l2 2"/>',
  cart: '<circle cx="9.5" cy="19.5" r="1.3"/><circle cx="17.5" cy="19.5" r="1.3"/><path d="M2.5 3.5h2.6l2.3 11.2a1.8 1.8 0 0 0 1.8 1.4h8.1a1.8 1.8 0 0 0 1.8-1.4L21 7H5.9"/>',
  zap: '<path d="M13 2.5 4.5 13.5H12l-1 8 8.5-11H12z"/>',
  bot: `<rect x="4" y="8" width="16" height="12" rx="3.5"/><path d="M12 8V4.5M9 13.5v1M15 13.5v1M2 13v3M22 13v3"/>${DOT(12, 3.8)}`,
  trophy: '<path d="M8 20.5h8M12 16.5v4M7 3.5h10v5.5a5 5 0 0 1-10 0z"/><path d="M17 5h2.5a.5.5 0 0 1 .5.5v1a3.5 3.5 0 0 1-3.5 3.5M7 5H4.5a.5.5 0 0 0-.5.5v1A3.5 3.5 0 0 0 7.5 10"/>',
  up: '<path d="m3.5 16.5 6-6 4 4 7-7"/><path d="M15 7.5h5.5V13"/>',
  down: '<path d="m3.5 7.5 6 6 4-4 7 7"/><path d="M15 16.5h5.5V11"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M5.5 7l1 12a2 2 0 0 0 2 1.8h7a2 2 0 0 0 2-1.8l1-12M9 7V4.5h6V7"/>',
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2.5"/><path d="M15.5 8.5V6A2.5 2.5 0 0 0 13 3.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  sparkles: `<path d="${STAR4}"/><path d="m18.5 15.5.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>`,
  send: '<path d="M4 12 20 4l-6 16-2.5-6.5z"/><path d="M11.5 13.5 20 4"/>',

  // ---- Provayder belgilari (to'ldirilgan, chiziqsiz)
  claude: '<path fill="currentColor" stroke="none" d="m12 2.5 1.6 6.1 6.1-2.3-4.2 4.9 5.3 3.6-6.4.4.9 6.3L12 16.4l-3.3 5.1.9-6.3-6.4-.4 5.3-3.6-4.2-4.9 6.1 2.3z"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>',
};

/** Eski nomlar → yangi glif (chaqiruvlarni buzmaslik uchun) */
const ALIAS = { crm: 'users', erp: 'layers', coord: 'calendarCheck', meet: 'calendarCheck', chat: 'inbox', brain: 'ai', team: 'userPlus', spark: 'sparkles', collapse: 'chevronsLeft', chevron: 'chevronDown' };
const resolve = (name) => (GLYPHS[name] ? name : ALIAS[name] && GLYPHS[ALIAS[name]] ? ALIAS[name] : null);

// ---- Sprite: barcha <symbol> bir marta, sahifa yuklanganda ----
const SPRITE_ID = 'airo-icon-sprite';
function mountSprite() {
  if (typeof document === 'undefined' || document.getElementById(SPRITE_ID)) return;
  const symbols = Object.entries(GLYPHS).map(([n, d]) => `<symbol id="i-${n}" viewBox="0 0 24 24">${d}</symbol>`).join('');
  const holder = document.createElement('div');
  holder.innerHTML = `<svg id="${SPRITE_ID}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden">${symbols}</svg>`;
  (document.body || document.documentElement).prepend(holder.firstChild);
}
mountSprite();

const BASE = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', focusable: 'false' };
const escAttr = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** Atributlarni birlashtirish: override bazani almashtiradi (takror atribut — yaroqsiz HTML) */
const attrs = (over) => Object.entries({ ...BASE, ...over }).filter(([, v]) => v != null).map(([k, v]) => `${k}="${escAttr(v)}"`).join(' ');
const warned = new Set();

/**
 * SVG ikon. Ikkinchi argument: class satri (eski uslub) yoki { size, cls, label, attrs: {…} }.
 * Noma'lum nom — bo'sh satr (sahifani buzmaydi) va konsolga bir martalik ogohlantirish.
 */
export function ic(name, opt = '') {
  const id = resolve(name);
  if (!id) { if (!warned.has(name)) { warned.add(name); console.warn(`[icons] noma'lum ikon: ${name}`); } return ''; }
  const o = typeof opt === 'string' ? { cls: opt } : opt || {};
  const a = { class: ['ic', `ic-${id}`, o.cls].filter(Boolean).join(' '), ...(o.attrs || {}) };
  if (o.size) Object.assign(a, { width: o.size, height: o.size, style: `width:${o.size}px;height:${o.size}px` });
  if (o.label) Object.assign(a, { role: 'img', 'aria-label': o.label });
  else a['aria-hidden'] = 'true';
  return `<svg ${attrs(a)}>${o.label ? `<title>${escAttr(o.label)}</title>` : ''}<use href="#i-${id}"/></svg>`;
}

/** Ikon nomlari ro'yxati (sozlash/test uchun) */
export const ICON_NAMES = Object.freeze(Object.keys(GLYPHS));

/**
 * Eski `icons.x` chaqiruvlari: o'lcham atributda, `.ic` class'i yo'q — shuning uchun
 * kontekstdagi CSS (`.snav-item svg`, `.ai-orb svg` …) avvalgidek ishlaydi.
 */
const legacy = (name, size, over = {}) => `<svg ${attrs({ class: `icon icon-${name}`, width: size, height: size, 'aria-hidden': 'true', ...over })}><use href="#i-${name}"/></svg>`;
/** Konteyner CSS'i o'lchamni boshqaradigan joylar uchun (ilova qobig'i): atributdagi o'lcham faqat zaxira */
export const iconSvg = (name, size = 18, over = {}) => (resolve(name) ? legacy(resolve(name), size, over) : ic(name));
export const icons = Object.freeze({
  crm: legacy('users', 24), erp: legacy('layers', 24), coord: legacy('calendarCheck', 24), chart: legacy('chart', 24),
  chat: legacy('inbox', 24), megaphone: legacy('megaphone', 24), brain: legacy('ai', 24), list: legacy('tasks', 24),
  team: legacy('userPlus', 24), gear: legacy('gear', 24),
  search: legacy('search', 18, { style: 'color:var(--muted)' }),
  bell: legacy('bell', 18), spark: legacy('sparkles', 18), send: legacy('send', 18),
  check: legacy('check', 14, { stroke: '#fff', 'stroke-width': '3' }),
  key: legacy('key', 16), edit: legacy('edit', 16), download: legacy('download', 16),
});
