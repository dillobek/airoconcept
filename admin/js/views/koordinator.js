import { api } from '../api.js';
import { esc, icons, tone, toast, openModal, act } from '../ui.js';

export const coordMeta = { label: 'Koordinator', sub: ['Bugungi nazorat', 'Vazifalar', 'Xodimlar', 'Kunlik hisobotlar', 'Kalendar'] };

const DUE = { ok: 'p-ok', today: 'p-today', late: 'p-late' };
const DAYS = ['Yakshanba', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba'];
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];

export async function renderCoord(root, ctx) {
  const [d, tips] = await Promise.all([api.get('/coord/overview'), api.get('/agent/suggestions?scope=coord')]);
  const done = d.tasks.filter((t) => t.done).length;
  const now = new Date();

  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head">
    <div><h1>Bugungi nazorat</h1><p>${DAYS[now.getDay()]}, ${now.getDate()}-${MONTHS[now.getMonth()]} · ${d.activeOrders} ta faol buyurtma, ${d.staffCount} xodim</p></div>
    <button class="btn primary" id="add-task">+ Vazifa berish</button>
  </div>

  <section class="card" aria-label="Buyurtma bosqichlari">
    <h2 style="font-size:18px">Buyurtmalar qaysi bosqichda</h2>
    <div class="stages">
      ${d.stages.map((st, i) => `
        <div class="stage ${st.tone === 'red' ? 'alert' : ''}">
          <span>${i + 1}-bosqich</span><b>${esc(st.name)}</b>
          <strong>${st.count}</strong>
          <small style="color:${tone(st.tone)}">${esc(st.note)}</small>
        </div>`).join('')}
    </div>
  </section>

  <div class="split">
    <section class="card main" style="gap:6px">
      <div class="card-head" style="padding-bottom:8px"><h2>Bugungi vazifalar</h2><span class="muted" style="font-size:13px">${done} / ${d.tasks.length} bajarildi</span></div>
      <div class="bar" style="margin-bottom:6px"><i style="width:${d.tasks.length ? (done / d.tasks.length) * 100 : 0}%"></i></div>
      ${d.tasks.map((t) => `
        <div class="task ${t.done ? 'done' : ''}">
          <button class="check ${t.done ? 'on' : ''}" data-task="${t.id}" data-done="${t.done ? 1 : 0}" aria-pressed="${t.done}" aria-label="${esc(t.title)} — bajarildi deb belgilash">${t.done ? icons.check : ''}</button>
          <div class="task-body"><b>${esc(t.title)}</b><small>${t.order_number ? `${esc(t.order_number)} · ${esc(t.client_name)}` : 'Buyurtmasiz vazifa'}</small></div>
          <span class="task-who">${esc(t.assignee_name || 'Mas’ul yo‘q')}${t.assignee_title ? ` <span class="muted">(${esc(t.assignee_title.toLowerCase())})</span>` : ''}</span>
          <span class="pill ${t.done ? 'p-ok' : DUE[t.status]}">${t.done ? 'Bajarildi' : esc(t.dueText)}</span>
        </div>`).join('') || '<p class="muted">Bugun uchun vazifa yo‘q</p>'}
    </section>

    <div class="side">
      <section class="card dark">
        <div style="display:flex;align-items:center;gap:10px;color:#7EE0CF">${icons.spark}<h2 class="sm" style="color:#fff">Agent xulosasi</h2></div>
        <p>${esc(d.summary.text)}</p>
        ${tips.map((t) => `
          <div style="border-top:1px solid #2E5A55;padding-top:12px;display:flex;flex-direction:column;gap:10px">
            <span class="eyebrow" style="color:#FDA29B">${esc(t.kind)}</span>
            <p>${esc(t.text)}</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn brand sm" data-tip="${t.id}">${esc(t.action_label)}</button><button class="btn ghost-dark sm" data-later="${t.id}">Keyinroq</button></div>
          </div>`).join('')}
        ${d.summary.purchasesPending && ctx.me.permissions.includes('erp') ? '<a class="btn ghost-dark sm" href="#/erp" style="align-self:flex-start">ERP’ga o‘tish</a>' : ''}
      </section>

      <section class="card">
        <h2 class="sm">Xodimlar yuklamasi (bugun)</h2>
        ${d.team.map((m) => {
          const color = m.load >= 90 ? '#D9480F' : m.load >= 70 ? '#E8A33D' : 'var(--brand)';
          return `<div class="member">
            <span class="avatar sm">${esc(m.initials)}</span>
            <div class="member-body">
              <div><span>${esc(m.name)} <span class="muted">· ${esc(m.title)}</span></span><b>${m.load}%</b></div>
              <div class="bar"><i style="width:${m.load}%;background:${color}"></i></div>
            </div></div>`;
        }).join('')}
      </section>
    </div>
  </div>`;

  bind(root, ctx);
}

function bind(root, ctx) {
  root.querySelectorAll('[data-task]').forEach((b) => (b.onclick = () => act(b, async () => {
    const done = b.dataset.done !== '1';
    await api.patch(`/coord/tasks/${b.dataset.task}`, { done });
    if (done) toast('Bajarildi. Agent kunlik hisobotga qo‘shdi');
    ctx.refresh();
  })));

  root.querySelectorAll('[data-tip]').forEach((b) => (b.onclick = () => act(b, async () => {
    const r = await api.post(`/agent/suggestions/${b.dataset.tip}/execute`);
    toast(r.message); ctx.refresh();
  })));
  root.querySelectorAll('[data-later]').forEach((b) => (b.onclick = () => act(b, async () => {
    await api.post(`/agent/suggestions/${b.dataset.later}/dismiss`);
    ctx.refresh();
  })));

  root.querySelector('#add-task').onclick = (e) => act(e.currentTarget, async () => {
    const opt = await api.get('/coord/options');
    const today = new Date();
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    openModal({
      title: 'Yangi vazifa',
      fields: [
        { name: 'title', label: 'Vazifa', required: true, placeholder: 'Masalan, fasadlarni bo‘yashga berish' },
        { name: 'orderId', label: 'Buyurtma', type: 'select', options: [{ value: '', label: '— Buyurtmasiz —' }].concat(opt.orders.map((o) => ({ value: o.id, label: `${o.number} · ${o.client_name}` }))) },
        { name: 'assigneeId', label: 'Mas’ul', type: 'select', options: opt.users.map((u) => ({ value: u.id, label: `${u.name} (${(u.title || '').toLowerCase()})` })) },
        { name: 'date', label: 'Sana', type: 'date', value: iso(today), half: true },
        { name: 'time', label: 'Vaqt', type: 'time', value: '17:00', half: true },
        { name: 'hours', label: 'Taxminiy vaqt (soat)', type: 'number', value: 2 },
      ],
      submitText: 'Vazifa berish',
      onSubmit: async (v) => {
        const dueAt = new Date(`${v.date}T${v.time || '18:00'}`).toISOString();
        await api.post('/coord/tasks', { title: v.title, orderId: v.orderId ? Number(v.orderId) : null, assigneeId: Number(v.assigneeId), dueAt, hours: Number(v.hours) || 2 });
        const u = opt.users.find((x) => x.id === Number(v.assigneeId));
        toast(`Vazifa ${u ? u.name + 'ga' : ''} berildi`);
        ctx.refresh();
      },
    });
  });
}
