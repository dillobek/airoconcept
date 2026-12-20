import { api } from '../api.js';
import { esc, icons, toast, act, ic, openDrawer, fmtDT } from '../ui.js';
import { renderTasks } from './koordinator.js';
import { tBoard, tList, tCard, bindBoard } from '../trello.js';


// Barcha vazifalar shu bo'limda: o'zimniki (Bugun / Hammasi) va koordinator uchun — barcha xodimlarniki
export const myTasksMeta = {
  label: 'Vazifalar',
  sub: (me) => ['Mening — bugun', 'Mening — hammasi', ...(me?.permissions.includes('coord') ? ['Barcha xodimlar'] : [])],
  current: () => ['today', 'all', 'team'].indexOf(mtab),
};

const DUE = { ok: 'p-ok', today: 'p-today', late: 'p-late' };

let mtab = 'today';
export async function renderMyTasks(root, ctx) {
  const sub = sessionStorage.getItem('sub:vazifalarim');
  if (sub !== null) { mtab = ['today', 'all', 'team'][Number(sub)] || 'today'; sessionStorage.removeItem('sub:vazifalarim'); }
  const canTeam = ctx.me.permissions.includes('coord');
  const canMine = ctx.me.permissions.includes('tasks');
  if (!canMine && canTeam) mtab = 'team';
  if (mtab === 'team' && !canTeam) mtab = 'today';
  const tabs = `<div class="seg" role="tablist">${[...(canMine ? [['today', 'Bugun'], ['all', 'Hammasi (30 kun)']] : []), ...(canTeam ? [['team', 'Barcha xodimlar']] : [])]
    .map(([k, l]) => `<button type="button" role="tab" class="${mtab === k ? 'on' : ''}" aria-selected="${mtab === k}" data-mtab="${k}">${l}</button>`).join('')}</div>`;
  if (mtab === 'team') {
    await renderTasks(root, ctx, tabs);
    root.querySelectorAll('[data-mtab]').forEach((b) => (b.onclick = () => { mtab = b.dataset.mtab; ctx.refresh(); }));
    return;
  }
  const { tasks, qcChecks } = await api.get(`/coord/my-tasks${mtab === 'all' ? '?all=1' : ''}`);
  const open = tasks.filter((t) => !t.done);
  const late = open.filter((t) => t.status === 'late');
  const today = open.filter((t) => t.status === 'today');
  const later = open.filter((t) => t.status === 'ok');
  const done = tasks.filter((t) => t.done);
  const first = (ctx.me.name || '').split(' ')[0];

  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head">
    <div><h1>${first ? `Salom, ${esc(first)}` : 'Vazifalar'}</h1><p>${open.length ? `${open.length} ta ochiq vazifa${late.length ? ` · <b class="text-red">${late.length} tasi kechikkan</b>` : ''}` : 'Hamma vazifalar bajarilgan'}</p></div>
    ${tabs}
  </div>

  <div class="tk-stats">
    <div class="${late.length ? 'bad' : ''}"><b>${late.length}</b><span>Kechikkan</span></div>
    <div><b>${today.length}</b><span>Bugun</span></div>
    <div><b>${later.length}</b><span>Keyingi</span></div>
    <div class="good"><b>${done.length}</b><span>${mtab === 'all' ? '30 kunda bajarildi' : 'Bugun bajarildi'}</span></div>
  </div>

  <section class="tk-board">${tBoard([
    tList({ id: 'late', title: 'Kechikkan', color: '#F87168', count: late.length, cards: late.map(taskCard).join(''), empty: 'Kechikkan vazifa yo‘q', drop: false }),
    tList({ id: 'today', title: 'Bugun', color: '#E2B203', count: today.length, cards: today.map(taskCard).join(''), empty: 'Bugunga vazifa yo‘q', drop: false }),
    tList({ id: 'later', title: 'Keyingi kunlar', color: '#579DFF', count: later.length, cards: later.map(taskCard).join(''), empty: 'Bo‘sh', drop: false }),
    tList({ id: 'done', title: mtab === 'all' ? 'Bajarildi (30 kun)' : 'Bajarildi', color: '#4BCE97', count: done.length, cards: done.map(taskCard).join(''),
      empty: 'Bajarilgan vazifani shu yerga sudrang' }),
  ], 'tk-tb')}</section>`;

  root.querySelectorAll('[data-mtab]').forEach((b) => (b.onclick = () => { mtab = b.dataset.mtab; ctx.refresh(); }));
  const byId = (id) => tasks.find((x) => x.id === Number(id));
  root.querySelectorAll('[data-task]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); complete(byId(b.dataset.task), b, qcChecks, ctx); }));
  bindBoard(root, {
    onOpen: (id) => openTask(byId(id), qcChecks, ctx),
    onMove: (id, from, to) => {
      const t = byId(id);
      if (to === 'done' && t && !t.done) complete(t, null, qcChecks, ctx);
    },
  });
  // bajarilgan vazifani ochiq ro'yxatga qaytarish: «Bajarildi» dan istalgan ochiq ro'yxatga
  root.querySelectorAll('.tl:not([data-drop])').forEach((col) => {
    col.addEventListener('dragover', (e) => e.preventDefault());
    col.addEventListener('drop', (e) => {
      e.preventDefault();
      const t = byId(e.dataTransfer.getData('text/plain'));
      if (t?.done) complete(t, null, qcChecks, ctx);
      else if (t) toast('Muddatni o‘zgartirish uchun vazifani oching — koordinator muddatni belgilaydi');
    });
  });
  // bot xabaridan: #/vazifalarim?task=5
  const deep = byId(ctx.params?.get('task'));
  if (deep) openTask(deep, qcChecks, ctx);
}

const tel = (p) => String(p || '').replace(/[^\d+]/g, '');
const mapUrl = (a) => `https://yandex.uz/maps/?text=${encodeURIComponent(a)}`;
/** Kontekst — oddiy matn (kartochka o'zi ekranlaydi) */
const contextText = (t) => (t.order_number ? [t.order_number, t.client_name, t.order_item].filter(Boolean).join(' · ')
  : t.lead_name ? `Lid: ${[t.lead_name, t.lead_item].filter(Boolean).join(' · ')}` : 'Umumiy vazifa');
function taskCard(t) {
  const phone = t.client_phone || t.lead_phone;
  const labels = [];
  if (t.stage && !t.done) labels.push({ c: 'purple', t: 'Ishlab chiqarish bosqichi' });
  if (t.lead_name && !t.order_number) labels.push({ c: 'sky', t: 'Sotuv' });
  const badges = [
    { i: 'clock', cls: t.done ? 'ok' : { late: 'late', today: 'warn' }[t.status] || '', t: t.done ? 'Bajarildi' : t.dueText },
    { i: 'pause', t: `${t.hours} soat`, title: 'Taxminiy vaqt' },
  ];
  const act = !t.done && (phone || t.address) ? `<div class="tc-act">
      ${phone ? `<a href="tel:${esc(tel(phone))}">${ic('phone')}Qo‘ng‘iroq</a>` : ''}
      ${t.address ? `<a href="${esc(mapUrl(t.address))}" target="_blank" rel="noopener">${ic('globe')}Xarita</a>` : ''}
    </div>` : '';
  const check = `<button type="button" class="tc-check ${t.done ? 'on' : ''}" data-task="${t.id}" aria-pressed="${t.done}" aria-label="${esc(t.title)} — ${t.done ? 'bajarilmagan deb qaytarish' : 'bajarildi'}">${ic('check')}</button>`;
  return tCard({ id: t.id, attr: 'tk', labels, title: t.title, sub: contextText(t),
    badges, extra: check + act, members: t.assignee_name ? [t.assignee_name] : [], cls: `has-check ${t.done ? 'is-done' : ''}` });
}

/** Vazifani bajarish: bosqich vazifasi bo'lsa — tasdiq oynasi, sifat nazorati bo'lsa — tekshiruv */
function complete(t, btn, qcChecks, ctx) {
  if (!t) return;
  const done = !t.done;
  if (done && t.stage === 'qc' && !t.qc_passed_at) return qcDialog(t, qcChecks, ctx);
  if (done && t.stage) return stageDone(t, ctx);
  act(btn, async () => {
    await api.patch(`/coord/tasks/${t.id}`, { done });
    toast(done ? 'Bajarildi — koordinator ko‘radi' : 'Vazifa qayta ochildi');
    ctx.refresh();
  });
}

/** Vazifa tafsiloti: buyurtma, mijoz, manzil, kim berdi */
function openTask(t, qcChecks, ctx) {
  if (!t) return;
  const phone = t.client_phone || t.lead_phone;
  const dr = openDrawer({ title: 'Vazifa', render: (el) => {
    el.innerHTML = `<div class="tk-detail">
      <h2>${esc(t.title)}</h2>
      <div class="tk-meta"><span class="pill ${t.done ? 'p-ok' : DUE[t.status]}">${t.done ? 'Bajarildi' : esc(t.dueText)}</span><span class="muted">${t.hours} soat · ${fmtDT(t.due_at)} gacha</span></div>
      ${t.stage && !t.done ? `<p class="tk-note">${ic('alert')}<span>Bu ishlab chiqarish bosqichi: «Bajarildi» bosilsa buyurtma keyingi bosqichga o‘tadi va keyingi xodimga vazifa boradi.</span></p>` : ''}
      <dl class="tk-dl">
        ${t.order_number ? `<dt>Buyurtma</dt><dd><b>${esc(t.order_number)}</b>${t.order_item ? ` · ${esc(t.order_item)}` : ''}${t.order_due ? `<small>Topshirish: ${fmtDT(t.order_due)}</small>` : ''}</dd>` : ''}
        ${t.client_name || t.lead_name ? `<dt>Mijoz</dt><dd>${esc(t.client_name || t.lead_name)}${phone ? `<small>${esc(phone)}</small>` : ''}</dd>` : ''}
        ${t.lead_measure_at ? `<dt>O‘lchov</dt><dd>${fmtDT(t.lead_measure_at)}</dd>` : ''}
        ${t.address ? `<dt>Manzil</dt><dd>${esc(t.address)}</dd>` : ''}
        ${t.created_by_name ? `<dt>Vazifa berdi</dt><dd>${esc(t.created_by_name)}</dd>` : ''}
      </dl>
      <div class="tk-dact">
        ${phone ? `<a class="btn" href="tel:${esc(tel(phone))}">${ic('phone')}<span>Qo‘ng‘iroq</span></a>` : ''}
        ${t.address ? `<a class="btn" href="${esc(mapUrl(t.address))}" target="_blank" rel="noopener">${ic('globe')}<span>Xaritada</span></a>` : ''}
      </div>
      <button class="btn ${t.done ? '' : 'primary'} block tk-done" type="button">${ic(t.done ? 'x' : 'checkCircle')}<span>${t.done ? 'Bajarilmagan deb qaytarish' : 'Bajarildi'}</span></button>
    </div>`;
    el.querySelector('.tk-done').onclick = (e) => { dr.close(); complete(t, e.currentTarget, qcChecks, ctx); };
  } });
}

/** Ishlab chiqarish bosqichi: bajarilgan ish tasdig'i (izoh bilan) */
function stageDone(t, ctx) {
  const dlg = document.getElementById('modal');
  dlg.innerHTML = `<form method="dialog"><h2>Bosqich bajarildi</h2>
    <p class="muted" style="margin:0;font-size:13px">${esc(t.title)}. Tasdiqlangach buyurtma keyingi bosqichga o‘tadi va mas’uliga vazifa boradi.</p>
    <label class="field">Bajarilgan ish (izoh)<textarea name="note" placeholder="Masalan: 46 ta detal kesildi va raqamlandi"></textarea></label>
    <div class="actions"><button class="btn" type="button" data-close>Bekor</button><button class="btn primary" type="submit">Tasdiqlash</button></div></form>`;
  const f = dlg.querySelector('form');
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('[type=submit]'), async () => {
    await api.patch(`/coord/tasks/${t.id}`, { done: true, note: f.note.value });
    dlg.close(); toast('Rahmat! Bosqich tasdiqlandi'); ctx.refresh();
  }); };
  dlg.showModal();
}

/** Sifat nazorati: o'lcham, komplekt, fasad, mexanizmlar */
function qcDialog(t, checks, ctx) {
  const dlg = document.getElementById('modal');
  dlg.innerHTML = `<form method="dialog"><h2>Sifat nazorati</h2>
    <p class="muted" style="margin:0;font-size:13px">${esc(t.order_number)} · ${esc(t.client_name)}. Sifat nazoratidan o‘tmagan mahsulot jo‘natilmaydi.</p>
    ${Object.entries(checks || {}).map(([k, v]) => `<label class="check-row"><input type="checkbox" name="${k}"> ${esc(v)}</label>`).join('')}
    <label class="field">Izoh (nuqson bo‘lsa)<textarea name="note"></textarea></label>
    <div class="actions"><button class="btn" type="button" data-close>Bekor</button><button class="btn primary" type="submit">Saqlash</button></div></form>`;
  const f = dlg.querySelector('form');
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('[type=submit]'), async () => {
    const body = { checks: Object.fromEntries(Object.keys(checks).map((k) => [k, f[k].checked])), note: f.note.value };
    const r = await api.post(`/coord/tasks/${t.id}/qc`, body);
    if (r.passed) { await api.patch(`/coord/tasks/${t.id}`, { done: true, note: 'Sifat nazoratidan o‘tdi' }); toast('Sifat nazoratidan o‘tdi — qadoqlashga yuborildi'); }
    else toast('Nuqson qayd qilindi — tuzatish vazifasi ochildi');
    dlg.close(); ctx.refresh();
  }); };
  dlg.showModal();
}
