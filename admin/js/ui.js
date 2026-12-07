import { haptic } from './tg.js';
// Umumiy yordamchilar: formatlash, ikonlar, toast, modal

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** 12400000 -> "12 400 000" */
export const money = (n) => Math.round(n).toLocaleString('ru-RU').replace(/ /g, ' ');

/** 186000000 -> "186 mln", 41300000 -> "41,3 mln" */
export const mln = (n) => {
  const v = n / 1_000_000;
  const s = Number.isInteger(Math.round(v * 10) / 10) ? Math.round(v).toString() : (Math.round(v * 10) / 10).toString().replace('.', ',');
  return `${s} mln`;
};

export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

const svg = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;

export const icons = {
  crm: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14.8c1.7.8 2.7 2.6 3 5.2"/>'),
  erp: svg('<path d="M3 7l9-4 9 4-9 4-9-4zM3 12l9 4 9-4M3 17l9 4 9-4"/>'),
  coord: svg('<rect x="3" y="4" width="18" height="17" rx="3"/><path d="M8 2.5v3M16 2.5v3M3 9.5h18M8 14l2.5 2.5L16 12"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>', 'width="18" height="18" style="color:#5B706C"'),
  bell: svg('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4"/>', 'width="18" height="18"'),
  spark: svg('<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>', 'width="18" height="18"'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 'width="14" height="14" stroke="#fff" stroke-width="3"'),
  team: svg('<circle cx="12" cy="7.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-6 7-6s6.2 2.4 7 6"/><path d="M19 8.5h4M21 6.5v4"/>'),
  list: svg('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M3.5 6l1.2 1.2L6.8 5M3.5 12l1.2 1.2 2.1-2.2M3.5 18l1.2 1.2 2.1-2.2"/>'),
  key: svg('<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>', 'width="16" height="16"'),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/>', 'width="16" height="16"'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  chart: svg('<path d="M3 3v18h18"/><rect x="7" y="11" width="3" height="6" rx="1"/><rect x="12" y="7" width="3" height="10" rx="1"/><rect x="17" y="13" width="3" height="4" rx="1"/>'),
  brain: svg('<path d="M9 4a3 3 0 0 0-3 3v.2A3 3 0 0 0 4 10a3 3 0 0 0 1 5.2V16a3 3 0 0 0 3 3h1V4z"/><path d="M15 4a3 3 0 0 1 3 3v.2A3 3 0 0 1 20 10a3 3 0 0 1-1 5.2V16a3 3 0 0 1-3 3h-1V4z"/><path d="M9 9h2M13 9h2M9 14h2M13 14h2"/>'),
  chat: svg('<path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4V6a1 1 0 0 1 1-1z"/><path d="M8 10h8M8 13h5"/>'),
  megaphone: svg('<path d="M3 10v4a1 1 0 0 0 1 1h3l6 4V5L7 9H4a1 1 0 0 0-1 1z"/><path d="M17 8.5a5 5 0 0 1 0 7M19.5 6a8.5 8.5 0 0 1 0 12"/>'),
  send: svg('<path d="M4 12l16-8-6 16-2.5-6.5z"/><path d="M11.5 13.5L20 4"/>', 'width="18" height="18"'),
  download: svg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', 'width="16" height="16"'),
};


// ---- Interfeys ikonkalari (bir xil uslub: 24×24, 1.75 chiziq, yumaloq uchlar) ----
const g = (d) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
const PHONE = '<path d="M21 16.4v2.9a1.9 1.9 0 0 1-2.1 1.9 18.8 18.8 0 0 1-8.2-2.9 18.5 18.5 0 0 1-5.7-5.7A18.8 18.8 0 0 1 2.1 4.3 1.9 1.9 0 0 1 4 2.2h2.9a1.9 1.9 0 0 1 1.9 1.6c.1.9.3 1.7.6 2.5a1.9 1.9 0 0 1-.4 2L7.8 9.5a15.2 15.2 0 0 0 5.7 5.7l1.2-1.2a1.9 1.9 0 0 1 2-.4c.8.3 1.6.5 2.5.6a1.9 1.9 0 0 1 1.8 2.2z"/>';
export const IC = {
  kanban: g('<rect x="3" y="3.5" width="18" height="17" rx="3"/><path d="M8.5 8v7M12.5 8v9.5M16.5 8v4.5"/>'),
  list: g('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r=".9" fill="currentColor"/><circle cx="4.5" cy="12" r=".9" fill="currentColor"/><circle cx="4.5" cy="18" r=".9" fill="currentColor"/>'),
  chart: g('<path d="M3.5 3.5v15a2 2 0 0 0 2 2h15"/><path d="M8 16v-4M12.5 16V8M17 16v-6.5"/>'),
  funnel: g('<path d="M3.5 4.5h17l-6.5 8v6l-4 2v-8z"/>'),
  link: g('<path d="M10 13.5a4.5 4.5 0 0 0 6.8.5l2.8-2.8a4.5 4.5 0 0 0-6.4-6.4l-1.4 1.4"/><path d="M14 10.5a4.5 4.5 0 0 0-6.8-.5l-2.8 2.8a4.5 4.5 0 0 0 6.4 6.4l1.4-1.4"/>'),
  book: g('<path d="M4 19V5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21a2.5 2.5 0 0 0 2.5 0"/><path d="M6.5 21H20M9 7.5h6"/>'),
  download: g('<path d="M12 3.5v11M7.5 10l4.5 4.5 4.5-4.5M4.5 19.5h15"/>'),
  sheet: g('<rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/><path d="M3.5 9h17M3.5 14.5h17M9.5 9v11.5"/>'),
  plus: g('<path d="M12 5v14M5 12h14"/>'),
  user: g('<circle cx="12" cy="8" r="3.8"/><path d="M4.5 20.5c.9-3.7 3.8-5.7 7.5-5.7s6.6 2 7.5 5.7"/>'),
  clock: g('<circle cx="12" cy="12" r="8.75"/><path d="M12 7.5V12l3 2"/>'),
  x: g('<path d="M17.5 6.5l-11 11M6.5 6.5l11 11"/>'),
  ruler: g('<path d="M3.6 15.9 15.9 3.6a1.3 1.3 0 0 1 1.8 0l2.7 2.7a1.3 1.3 0 0 1 0 1.8L8.1 20.4a1.3 1.3 0 0 1-1.8 0l-2.7-2.7a1.3 1.3 0 0 1 0-1.8z"/><path d="m7.5 12.5 1.8 1.8M10.5 9.5l1.8 1.8M13.5 6.5l1.8 1.8"/>'),
  phone: g(PHONE),
  phoneOff: g(`${PHONE}<path d="M3 3l18 18"/>`),
  check: g('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  checkCircle: g('<circle cx="12" cy="12" r="8.75"/><path d="m8.3 12.3 2.6 2.6 4.9-5.4"/>'),
  mail: g('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 7 8.5 6 8.5-6"/>'),
  meet: g('<rect x="3.5" y="4.5" width="17" height="16" rx="2.5"/><path d="M8 2.5v4M16 2.5v4M3.5 10h17M9 15l2 2 4-4"/>'),
  pause: g('<circle cx="12" cy="12" r="8.75"/><path d="M10 9v6M14 9v6"/>'),
  note: g('<path d="M14 3H6.5A2.5 2.5 0 0 0 4 5.5v13A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>'),
  task: g('<rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><path d="m8.3 12.3 2.6 2.6 4.9-5.4"/>'),
  message: g('<path d="M20.5 11.5a8.5 8.5 0 0 1-12.6 7.5L3.5 20.5l1.5-4.4a8.5 8.5 0 1 1 15.5-4.6z"/>'),
  alert: g('<path d="M10.3 4 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4M12 17h.01"/>'),
  palette: g('<path d="M12 3a9 9 0 0 0 0 18c1 0 1.7-.8 1.7-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.8-1.7 1.7-1.7h2A5.6 5.6 0 0 0 21 9.6C21 5.9 17 3 12 3z"/><circle cx="7.5" cy="11.5" r="1" fill="currentColor"/><circle cx="10" cy="7.5" r="1" fill="currentColor"/><circle cx="14.5" cy="7.5" r="1" fill="currentColor"/>'),
  contract: g('<path d="M14 3H6.5A2.5 2.5 0 0 0 4 5.5v13A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V9z"/><path d="M14 3v6h6M8.5 15.5l2.2 2.2 4.3-4.7"/>'),
  arrowRight: g('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  stage: g('<circle cx="12" cy="12" r="8.75"/><path d="M9 12h6M12.5 9l3 3-3 3"/>'),
  flame: g('<path d="M12 21.5c3.9 0 6.8-2.6 6.8-6.5 0-3.4-2.3-5.8-4-7.8-.4 1.7-1.3 2.8-2.7 3.4.1-3.2-1.4-5.8-3.8-7.8.3 3.3-3.4 5.7-3.4 10.6 0 4.9 3 8.1 7.1 8.1z"/>'),
  globe: g('<circle cx="12" cy="12" r="8.75"/><path d="M3.5 12h17M12 3.3a13.5 13.5 0 0 1 0 17.4M12 3.3a13.5 13.5 0 0 0 0 17.4"/>'),
  camera: g('<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.3" cy="6.7" r=".9" fill="currentColor"/>'),
  thumb: g('<path d="M7.5 10.5v10M15 6.4 14.2 10h5.3a2 2 0 0 1 1.9 2.6l-2.1 6.4a2 2 0 0 1-1.9 1.5H7.5v-10l3.9-7.4a2.6 2.6 0 0 1 3.6 3.3zM3.5 10.5h4v10h-4z"/>'),
  plane: g('<path d="M21 3.5 2.8 10.6c-.8.3-.8 1.4 0 1.7l4.7 1.6 1.7 5.5c.2.7 1.1.9 1.6.4l2.6-2.4 4.7 3.5c.6.4 1.4.1 1.6-.6L22.4 4.7c.2-.8-.6-1.5-1.4-1.2z"/><path d="m7.5 13.9 9.2-6.4-6.9 7.9"/>'),
  search: g('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.3-4.3"/>'),
  play: g('<rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="m10 9 5 3-5 3z" fill="currentColor"/>'),
  music: g('<path d="M9 18V5.5l11-2v12.5"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>'),
  heart: g('<path d="M19.6 12.7 12 20.2l-7.6-7.5a4.9 4.9 0 0 1 7.6-6.1 4.9 4.9 0 0 1 7.6 6.1z"/>'),
  lock: g('<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>'),
  cart: g('<circle cx="9.5" cy="19.5" r="1.3"/><circle cx="17.5" cy="19.5" r="1.3"/><path d="M2.5 3.5h2.6l2.3 11.2a1.8 1.8 0 0 0 1.8 1.4h8.1a1.8 1.8 0 0 0 1.8-1.4L21 7H5.9"/>'),
  zap: g('<path d="M13 2.5 4.5 13.5H12l-1 8 8.5-11H12z"/>'),
  bot: g('<rect x="4" y="8" width="16" height="12" rx="3.5"/><path d="M12 8V4.5M9 13.5v1M15 13.5v1M2 13v3M22 13v3"/><circle cx="12" cy="3.8" r=".9" fill="currentColor"/>'),
  trophy: g('<path d="M8 20.5h8M12 16.5v4M7 3.5h10v5.5a5 5 0 0 1-10 0z"/><path d="M17 5h2.5a.5.5 0 0 1 .5.5v1a3.5 3.5 0 0 1-3.5 3.5M7 5H4.5a.5.5 0 0 0-.5.5v1A3.5 3.5 0 0 0 7.5 10"/>'),
  up: g('<path d="m3.5 16.5 6-6 4 4 7-7"/><path d="M15 7.5h5.5V13"/>'),
  down: g('<path d="m3.5 7.5 6 6 4-4 7 7"/><path d="M15 16.5h5.5V11"/>'),
  edit: g('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'),
  trash: g('<path d="M4 7h16M10 11v6M14 11v6M5.5 7l1 12a2 2 0 0 0 2 1.8h7a2 2 0 0 0 2-1.8l1-12M9 7V4.5h6V7"/>'),
  copy: g('<rect x="8.5" y="8.5" width="12" height="12" rx="2.5"/><path d="M15.5 8.5V6A2.5 2.5 0 0 0 13 3.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5"/>'),
  external: g('<path d="M14 4h6v6M20 4l-9 9M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>'),
  megaphone: g('<path d="M3.5 10v4a1 1 0 0 0 1 1h2.5l7 4.5v-15L7 9H4.5a1 1 0 0 0-1 1z"/><path d="M17.5 9a4 4 0 0 1 0 6M8 15l1 5"/>'),
  sparkles: g('<path d="M12 3.5 13.6 8 18 9.6 13.6 11.2 12 15.7l-1.6-4.5L6 9.6 10.4 8z"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>'),
  send: g('<path d="M4 12 20 4l-6 16-2.5-6.5z"/><path d="M11.5 13.5 20 4"/>'),
};
/** Ikonka: ic('phone') yoki ic('phone', 'sm') */
export const ic = (name, cls = '') => (IC[name] ? (cls ? IC[name].replace('class="ic"', `class="ic ${cls}"`) : IC[name]) : '');
/** Lid manbasi ikonkasi */
export const SRC_IC = { Instagram: 'camera', Facebook: 'thumb', Telegram: 'plane', Sayt: 'globe', Tavsiya: 'heart', 'Qo‘ng‘iroq': 'phone', Google: 'search', YouTube: 'play', TikTok: 'music' };
export const srcIc = (s) => ic(SRC_IC[s] || 'globe', 'src');

const toneColor = { red: 'var(--red)', orange: 'var(--orange)', green: 'var(--primary)' };
export const tone = (t) => toneColor[t] || 'var(--muted)';

let toastTimer;
export function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

/**
 * Modal oyna. fields: [{name,label,type,options,required,value,half}]
 * onSubmit(values) qaytaradi.
 */
export function openModal({ title, fields, submitText = 'Saqlash', onSubmit }) {
  const dlg = document.getElementById('modal');
  const fieldHtml = (f) => {
    const id = `f-${f.name}`;
    let input;
    if (f.type === 'select') {
      input = `<select id="${id}" name="${f.name}">${f.options.map((o) => { const v = String(o.value ?? o); return `<option value="${esc(v)}" ${String(f.value ?? '') === v ? 'selected' : ''}>${esc(o.label ?? o)}</option>`; }).join('')}</select>`;
    } else if (f.type === 'textarea') {
      input = `<textarea id="${id}" name="${f.name}">${esc(f.value || '')}</textarea>`;
    } else {
      input = `<input id="${id}" name="${f.name}" type="${f.type || 'text'}" ${f.required ? 'required' : ''} value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}" ${f.type === 'number' ? 'min="0" step="1"' : ''}>`;
    }
    return `<label class="field" for="${id}">${esc(f.label)}${input}</label>`;
  };
  // ikki ustunli qatorlar
  const rows = [];
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (f.half && fields[i + 1]?.half) { rows.push(`<div class="grid-2">${fieldHtml(f)}${fieldHtml(fields[i + 1])}</div>`); i++; }
    else rows.push(fieldHtml(f));
  }
  dlg.innerHTML = `<form method="dialog">
    <h2>${esc(title)}</h2>
    ${rows.join('')}
    <div class="actions">
      <button class="btn" value="cancel" type="button" data-close>Bekor qilish</button>
      <button class="btn primary" type="submit">${esc(submitText)}</button>
    </div>
  </form>`;
  const form = dlg.querySelector('form');
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      await onSubmit(Object.fromEntries(new FormData(form).entries()));
      dlg.close();
    } catch (err) {
      toast(err.message || 'Xatolik');
    } finally { btn.disabled = false; }
  };
  dlg.showModal();
  form.querySelector('input,select,textarea')?.focus();
}

/** Tugmani bosganda API chaqirish: kutish holati + xato toast */
export async function act(btn, fn) {
  if (btn) btn.disabled = true;
  try { const r = await fn(); haptic.ok(); return r; } catch (e) { haptic.err(); toast(e.message || 'Xatolik'); } finally { if (btn) btn.disabled = false; }
}

export const logoutIcon = svg('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/>', 'width="18" height="18"');

// ---------------------------------------------------------------- Yon panel (lid / buyurtma kartasi)
let drawerDlg = null;
/** O'ng tomondan ochiladigan panel (telefonda — to'liq ekran). render(body) har safar chaqiriladi. */
export function openDrawer({ title = '', render, onClose } = {}) {
  if (!drawerDlg) {
    drawerDlg = document.createElement('dialog');
    drawerDlg.className = 'drawer';
    document.body.appendChild(drawerDlg);
    drawerDlg.addEventListener('click', (e) => { if (e.target === drawerDlg) drawerDlg.close(); });
  }
  drawerDlg.innerHTML = `<div class="drawer-in"><header class="drawer-head"><h2 class="drawer-title">${esc(title)}</h2>
    <button type="button" class="round-btn" data-dclose aria-label="Yopish">${ic('x')}</button></header><div class="drawer-body"></div></div>`;
  const body = drawerDlg.querySelector('.drawer-body');
  drawerDlg.querySelector('[data-dclose]').onclick = () => drawerDlg.close();
  drawerDlg.onclose = () => { onClose?.(); };
  const api = {
    el: body,
    setTitle: (t) => { drawerDlg.querySelector('.drawer-title').textContent = t; },
    close: () => drawerDlg.close(),
    isOpen: () => drawerDlg.open,
    rerender: async () => { const top = body.scrollTop; await render(body, api); body.scrollTop = top; },
  };
  if (!drawerDlg.open) drawerDlg.showModal();
  body.innerHTML = '<p class="muted" style="padding:20px">Yuklanmoqda…</p>';
  Promise.resolve(render(body, api)).catch((e) => { body.innerHTML = `<p class="text-red" style="padding:20px">${esc(e.message || 'Xatolik')}</p>`; });
  return api;
}

const pad2 = (n) => String(n).padStart(2, '0');
/** ISO → <input type="datetime-local"> qiymati (mahalliy vaqt) */
export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
export const toDateInput = (iso) => (iso ? toLocalInput(iso).slice(0, 10) : '');
/** datetime-local → ISO (UTC) */
export const fromLocalInput = (v) => (v ? new Date(v).toISOString() : null);
/** Qisqa sana-vaqt: "06.12 14:00" */
export function fmtDT(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
