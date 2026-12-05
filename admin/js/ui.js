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
  try { return await fn(); } catch (e) { toast(e.message || 'Xatolik'); } finally { if (btn) btn.disabled = false; }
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
    <button type="button" class="round-btn" data-dclose aria-label="Yopish">✕</button></header><div class="drawer-body"></div></div>`;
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
