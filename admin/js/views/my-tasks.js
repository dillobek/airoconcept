import { api } from '../api.js';
import { esc, icons, toast, act, ic } from '../ui.js';
import { renderTasks } from './koordinator.js';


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
  const late = open.filter((t) => t.status === 'late').length;

  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head">
    <div><h1>Vazifalar</h1><p>${open.length ? `${open.length} ta ochiq vazifa${late ? `, ${late} tasi kechikkan` : ''}` : 'Hamma vazifalar bajarilgan'}</p></div>
    ${tabs}
  </div>

  <div class="kpis">
    <div class="kpi"><span>Ochiq</span><strong>${open.length}</strong><small>Bajarilishi kerak</small></div>
    <div class="kpi"><span>Kechikkan</span><strong>${late}</strong><small class="${late ? 'text-red' : ''}">${late ? 'Iltimos, birinchi navbatda' : 'Kechikish yo‘q'}</small></div>
    <div class="kpi"><span>${mtab === 'all' ? '30 kunda bajarildi' : 'Bugun bajarildi'}</span><strong>${tasks.length - open.length}</strong><small>Koordinator ko‘rib turibdi</small></div>
  </div>

  <section class="card" style="gap:6px">
    ${tasks.map((t) => `
      <div class="task ${t.done ? 'done' : ''}">
        <button class="check ${t.done ? 'on' : ''}" data-task="${t.id}" data-done="${t.done ? 1 : 0}" aria-pressed="${t.done}" aria-label="${esc(t.title)} — bajarildi deb belgilash">${t.done ? icons.check : ''}</button>
        <div class="task-body"><b>${esc(t.title)}</b><small>${t.order_number ? `${esc(t.order_number)} · ${esc(t.client_name)}` : t.lead_name ? `Lid: ${esc(t.lead_name)}${t.lead_phone ? ` · <a href="tel:${esc(t.lead_phone.replace(/\s/g, ''))}">${esc(t.lead_phone)}</a>` : ''}` : 'Buyurtmasiz vazifa'} · ${t.hours} soat${t.stage && !t.done ? ' · <b>bajarilsa — buyurtma keyingi bosqichga o‘tadi</b>' : ''}</small></div>
        <span class="pill ${t.done ? 'p-ok' : DUE[t.status]}">${t.done ? 'Bajarildi' : esc(t.dueText)}</span>
      </div>`).join('') || '<p class="muted" style="margin:0">Sizga hozircha vazifa berilmagan.</p>'}
  </section>`;

  root.querySelectorAll('[data-mtab]').forEach((b) => (b.onclick = () => { mtab = b.dataset.mtab; ctx.refresh(); }));
  root.querySelectorAll('[data-task]').forEach((b) => (b.onclick = () => {
    const done = b.dataset.done !== '1';
    const t = tasks.find((x) => x.id === Number(b.dataset.task));
    // 9-bosqich: sinov yig'uvi — avval sifat nazorati natijasi
    if (done && t?.stage === 'qc' && !t.qc_passed_at) return qcDialog(t, qcChecks, ctx);
    if (done && t?.stage) return stageDone(t, ctx);
    act(b, async () => {
      await api.patch(`/coord/tasks/${b.dataset.task}`, { done });
      if (done) toast('Rahmat! Koordinatorga yuborildi');
      ctx.refresh();
    });
  }));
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
