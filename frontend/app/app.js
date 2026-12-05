// Airoconcept — mijozlar uchun Telegram WebApp (xodimlar panelidan alohida)
const root = document.getElementById('root');
const tg = window.Telegram?.WebApp;
const API = '/api/client';
let token = null;
let data = null;
let tab = location.hash === '#orders' ? 'orders' : 'new';
let picked = null;
let sent = false;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => Math.round(n).toLocaleString('ru-RU').replace(/ /g, ' ');
const fmtDate = (iso) => new Date(iso).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
const STEP_NAMES = ['Qabul qilindi', 'Material', 'Ishlab chiqarish', 'Sifat nazorati', 'Yetkazish va montaj', 'Topshirildi'];

let toastT;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 2800);
}

async function call(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Xatolik yuz berdi');
  return d;
}

function render() {
  const openOrders = data.orders.filter((o) => o.stage !== 'closed').length + data.requests.length;
  root.innerHTML = `
    <section class="hero">
      <h1>Uyingizga mos mebel</h1>
      <p>Bepul o‘lchov, 3D loyiha va o‘rnatish. So‘rov qoldiring — menejerimiz tez orada bog‘lanadi.</p>
    </section>
    <nav class="tabs" role="tablist">
      <button role="tab" aria-selected="${tab === 'new'}" class="${tab === 'new' ? 'on' : ''}" data-tab="new">Buyurtma berish</button>
      <button role="tab" aria-selected="${tab === 'orders'}" class="${tab === 'orders' ? 'on' : ''}" data-tab="orders">Buyurtmalarim${openOrders ? `<span class="count">${openOrders}</span>` : ''}</button>
    </nav>
    ${tab === 'new' ? (sent ? doneView() : formView()) : ordersView()}`;
  bind();
}

function formView() {
  const c = data.client || {};
  return `<form class="card" id="order-form" novalidate>
    <h2 style="font-size:19px">Bepul o‘lchovga yozilish</h2>
    <label class="field">Ismingiz<input name="name" required value="${esc(c.name || '')}" autocomplete="name" placeholder="Ismingiz"></label>
    <label class="field">Telefon<input name="phone" required type="tel" inputmode="tel" value="${esc(c.phone || '')}" autocomplete="tel" placeholder="+998 90 123 45 67"></label>
    <div class="field">Qanday mebel kerak?
      <div class="chips" role="radiogroup">${data.items.map((it) => `<button type="button" class="chip ${picked === it ? 'on' : ''}" role="radio" aria-checked="${picked === it}" data-item="${esc(it)}">${esc(it)}</button>`).join('')}</div>
    </div>
    <label class="field">Izoh (o‘lcham, manzil, qulay vaqt)<textarea name="comment" placeholder="Masalan: oshxona 3,2 m, Yunusobod, shanba kuni"></textarea></label>
    <button class="btn" type="submit">So‘rov yuborish</button>
    <p class="note">So‘rovingiz menejerga darhol yetkaziladi.</p>
  </form>`;
}

function doneView() {
  return `<section class="card done">
    <div class="ic"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#0E7C72" stroke-width="2.5" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
    <h2>So‘rovingiz qabul qilindi!</h2>
    <p>Menejerimiz tez orada siz bilan bog‘lanadi. Buyurtma holatini «Buyurtmalarim» bo‘limida kuzatib borishingiz mumkin.</p>
    <button class="btn ghost" type="button" data-tab="orders" style="width:100%">Buyurtmalarimni ko‘rish</button>
    <button class="btn ghost" type="button" id="again" style="width:100%">Yana so‘rov qoldirish</button>
  </section>`;
}

function ordersView() {
  if (!data.orders.length && !data.requests.length) {
    return `<section class="card"><div class="empty">Hozircha buyurtmangiz yo‘q.<br>«Buyurtma berish» bo‘limidan so‘rov qoldiring.${data.client?.phoneVerified ? '' : '<br><br>Oldingi buyurtmalaringizni ko‘rish uchun botga Telegram kontaktingizni yuboring.'}</div></section>`;
  }
  const orders = data.orders.map((o) => {
    const step = Math.max(0, o.step);
    const pc = o.total ? Math.round((o.paid / o.total) * 100) : 0;
    return `<section class="card">
      <div class="order-head">
        <div><b>${esc(o.number)} · ${esc(o.item)}</b><small>${o.due_date && o.stage !== 'closed' ? `Taxminiy muddat: ${fmtDate(o.due_date)}` : ''}</small></div>
        <span class="pill ${o.stage === 'closed' ? '' : 'wait'}">${esc(o.stage === 'closed' ? 'Topshirildi' : (o.stepName || o.stageName))}</span>
      </div>
      <div>
        <div class="steps" aria-label="Bosqich ${step + 1} / 6">${STEP_NAMES.map((_, i) => `<i class="${i <= step ? 'on' : ''}"></i>`).join('')}</div>
        <div class="step-names" aria-hidden="true"><span>${STEP_NAMES[0]}</span>${step > 0 && step < 5 ? `<span style="color:var(--primary,#12968A);font-weight:600">${esc(STEP_NAMES[step])}</span>` : ''}<span>${STEP_NAMES[5]}</span></div>
      </div>
      <div class="pay">
        <div class="row"><span>To‘langan</span><b>${money(o.paid)} / ${money(o.total)} so‘m</b></div>
        <div class="bar"><i style="width:${pc}%"></i></div>
        ${o.rest > 0 ? `<div class="row"><span>Qoldiq</span><b>${money(o.rest)} so‘m</b></div>` : '<div class="row"><span>To‘liq to‘langan</span><b>✓</b></div>'}
      </div>
    </section>`;
  }).join('');
  const reqs = data.requests.length ? `<section class="card">
    <h2 style="font-size:17px">So‘rovlarim</h2>
    ${data.requests.map((r) => `<div class="req"><div>${esc(r.item)}<small>${fmtDate(r.created_at)}</small></div><span class="pill wait">${esc(r.status)}</span></div>`).join('')}
  </section>` : '';
  return reqs + orders;
}

function bind() {
  root.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => {
    tab = b.dataset.tab; history.replaceState(null, '', tab === 'orders' ? '#orders' : '#'); render(); tg?.HapticFeedback?.selectionChanged();
  }));
  root.querySelector('#again')?.addEventListener('click', () => { sent = false; picked = null; render(); });
  // tanlov formani qayta chizmaydi — kiritilgan matnlar saqlanadi
  root.querySelectorAll('[data-item]').forEach((b) => (b.onclick = () => {
    picked = b.dataset.item;
    root.querySelectorAll('[data-item]').forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); });
    tg?.HapticFeedback?.selectionChanged();
  }));
  const form = root.querySelector('#order-form');
  if (!form) return;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const name = form.elements.namedItem('name').value;
    const phone = form.elements.namedItem('phone').value;
    const comment = form.elements.namedItem('comment').value;
    if (!name.trim()) return toast('Ismingizni kiriting');
    if (phone.replace(/\D/g, '').length < 9) return toast('Telefon raqamini to‘g‘ri kiriting');
    if (!picked) return toast('Mebel turini tanlang');
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      data = { ...data, ...(await call('POST', '/requests', { name, phone, item: picked, comment })) };
      sent = true;
      tg?.HapticFeedback?.notificationOccurred('success');
      render();
    } catch (err) {
      toast(err.message);
      tg?.HapticFeedback?.notificationOccurred('error');
    } finally { btn.disabled = false; }
  };
}

(async () => {
  if (!tg?.initData) {
    root.innerHTML = `<section class="card"><div class="empty">Bu ilova Telegram orqali ochiladi.<br>Botimizga o‘ting va <b>/start</b> bosing.</div><a class="btn" href="/" style="display:flex;align-items:center;justify-content:center;text-decoration:none">Saytga o‘tish</a></section>`;
    return;
  }
  tg.ready(); tg.expand();
  try {
    const r = await call('POST', '/auth', { initData: tg.initData });
    token = r.token;
    data = r;
    render();
  } catch (e) {
    root.innerHTML = `<section class="card"><div class="empty">${esc(e.message)}</div></section>`;
  }
})();
