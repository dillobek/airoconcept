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

// Ikonlar: yagona SVG sprite tizimi (icons.js) — bu yerdan qayta eksport qilinadi
import { ic, icons, ICON_NAMES, iconSvg } from './icons.js';
export { ic, icons, ICON_NAMES };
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
export function openModal({ title, fields, submitText = 'Saqlash', onSubmit, danger }) {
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
      ${danger ? `<button class="btn danger" type="button" data-danger style="margin-right:auto">${esc(danger.text || 'O‘chirish')}</button>` : ''}
      <button class="btn" value="cancel" type="button" data-close>Bekor qilish</button>
      <button class="btn primary" type="submit">${esc(submitText)}</button>
    </div>
  </form>`;
  const form = dlg.querySelector('form');
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  const dz = dlg.querySelector('[data-danger]');
  if (dz) dz.onclick = async () => {
    if (danger.confirm && !confirm(danger.confirm)) return;
    dz.disabled = true;
    try { await danger.onClick(); dlg.close(); } catch (err) { toast(err.message || 'Xatolik'); } finally { dz.disabled = false; }
  };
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

export const logoutIcon = iconSvg('logout', 18);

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
