import { api } from '../api.js';
import { esc, icons, toast, act } from '../ui.js';

export const myTasksMeta = { label: 'Mening vazifalarim', sub: ['Bugun', 'Hammasi'] };

const DUE = { ok: 'p-ok', today: 'p-today', late: 'p-late' };

export async function renderMyTasks(root, ctx) {
  const { tasks } = await api.get('/coord/my-tasks');
  const open = tasks.filter((t) => !t.done);
  const late = open.filter((t) => t.status === 'late').length;

  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head">
    <div><h1>Mening vazifalarim</h1><p>${open.length ? `${open.length} ta ochiq vazifa${late ? `, ${late} tasi kechikkan` : ''}` : 'Hamma vazifalar bajarilgan'}</p></div>
  </div>

  <div class="kpis">
    <div class="kpi"><span>Ochiq</span><strong>${open.length}</strong><small>Bajarilishi kerak</small></div>
    <div class="kpi"><span>Kechikkan</span><strong>${late}</strong><small class="${late ? 'text-red' : ''}">${late ? 'Iltimos, birinchi navbatda' : 'Kechikish yo‘q'}</small></div>
    <div class="kpi"><span>Bugun bajarildi</span><strong>${tasks.length - open.length}</strong><small>Koordinator ko‘rib turibdi</small></div>
  </div>

  <section class="card" style="gap:6px">
    ${tasks.map((t) => `
      <div class="task ${t.done ? 'done' : ''}">
        <button class="check ${t.done ? 'on' : ''}" data-task="${t.id}" data-done="${t.done ? 1 : 0}" aria-pressed="${t.done}" aria-label="${esc(t.title)} — bajarildi deb belgilash">${t.done ? icons.check : ''}</button>
        <div class="task-body"><b>${esc(t.title)}</b><small>${t.order_number ? `${esc(t.order_number)} · ${esc(t.client_name)}` : 'Buyurtmasiz vazifa'} · ${t.hours} soat</small></div>
        <span class="pill ${t.done ? 'p-ok' : DUE[t.status]}">${t.done ? 'Bajarildi' : esc(t.dueText)}</span>
      </div>`).join('') || '<p class="muted" style="margin:0">Sizga hozircha vazifa berilmagan.</p>'}
  </section>`;

  root.querySelectorAll('[data-task]').forEach((b) => (b.onclick = () => act(b, async () => {
    const done = b.dataset.done !== '1';
    await api.patch(`/coord/tasks/${b.dataset.task}`, { done });
    if (done) toast('Rahmat! Koordinatorga yuborildi');
    ctx.refresh();
  })));
}
