import { api } from '../api.js';
import { esc, icons, tone, toast, openModal, act, fmtDT, mln, ic } from '../ui.js';
import { tBoard, tList, tCard, bindBoard } from '../trello.js';

export const coordMeta = { label: 'Koordinator', sub: ['Bugungi nazorat', 'Xodimlar', 'Kunlik hisobotlar', 'Kalendar'], current: () => TABS.findIndex((t) => t[0] === tab) };

const DUE = { ok: 'p-ok', today: 'p-today', late: 'p-late' };
const DAYS = ['Yakshanba', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba'];
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];

// Vazifalar ro'yxati alohida «Vazifalar» bo'limida (my-tasks.js → «Barcha xodimlar»)
const TABS = [['today', 'Bugungi nazorat'], ['team', 'Xodimlar'], ['reports', 'Kunlik hisobotlar'], ['calendar', 'Kalendar']];
let tab = 'today';
const tabsHtml = () => `<div class="seg coord-tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" class="${tab === k ? 'on' : ''}" aria-selected="${tab === k}" data-ctab="${k}">${l}</button>`).join('')}</div>`;
function bindTabs(root, ctx) { root.querySelectorAll('[data-ctab]').forEach((b) => (b.onclick = () => { tab = b.dataset.ctab; ctx.refresh(); })); }

export async function renderCoord(root, ctx) {
  const sub = sessionStorage.getItem('sub:koordinator');
  if (sub !== null) { tab = TABS[Number(sub)]?.[0] || 'today'; sessionStorage.removeItem('sub:koordinator'); }
  if (tab === 'team') return renderTeam(root, ctx);
  if (tab === 'reports') return renderReports(root, ctx);
  if (tab === 'calendar') return renderCalendar(root, ctx);
  const [d, tips] = await Promise.all([api.get('/coord/overview'), api.get('/agent/suggestions?scope=coord')]);
  const done = d.tasks.filter((t) => t.done).length;
  const now = new Date();

  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head">
    <div><h1>Bugungi nazorat</h1><p>${DAYS[now.getDay()]}, ${now.getDate()}-${MONTHS[now.getMonth()]} · ${d.activeOrders} ta faol buyurtma, ${d.staffCount} xodim</p></div>
    <button class="btn primary" id="add-task">+ Vazifa berish</button>
  </div>
  ${tabsHtml()}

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
  bindTabs(root, ctx);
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

  root.querySelector('#add-task').onclick = (e) => taskForm(e.currentTarget, ctx);
  root.querySelectorAll('[data-tv]').forEach((b) => (b.onclick = () => { tview = b.dataset.tv; localStorage.setItem('coord:tview', tview); ctx.refresh(); }));
  const byId = (id) => d.tasks.find((t) => t.id === Number(id));
  bindBoard(root, {
    onOpen: (id) => { const t = byId(id); if (t) taskForm(null, ctx, t); },
    onMove: (id, from, to) => {
      const t = byId(id);
      if (!t) return;
      const u = opt.users.find((x) => String(x.id) === to);
      act(null, async () => {
        await api.put(`/coord/tasks/${t.id}`, { assigneeId: u ? u.id : null });
        toast(u ? `«${t.title}» → ${u.name}. Telegram’ga xabar yuborildi` : `«${t.title}» — mas’ul olib tashlandi`);
        ctx.refresh();
      });
    },
  });
}

/** Yangi vazifa yoki tahrirlash oynasi */
export function taskForm(btn, ctx, task = null) {
  return act(btn, async () => {
    const opt = await api.get('/coord/options');
    const today = new Date();
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const due = task ? new Date(task.due_at) : today;
    const hhmm = task ? `${String(due.getHours()).padStart(2, '0')}:${String(due.getMinutes()).padStart(2, '0')}` : '17:00';
    openModal({
      title: task ? 'Vazifani tahrirlash' : 'Yangi vazifa',
      fields: [
        { name: 'title', label: 'Vazifa', required: true, value: task?.title || '', placeholder: 'Masalan, fasadlarni bo‘yashga berish' },
        ...(task ? [] : [{ name: 'orderId', label: 'Buyurtma', type: 'select', options: [{ value: '', label: '— Buyurtmasiz —' }].concat(opt.orders.map((o) => ({ value: o.id, label: `${o.number} · ${o.client_name}` }))) }]),
        { name: 'assigneeId', label: 'Mas’ul', type: 'select', value: task?.assignee_id || '', options: [{ value: '', label: '— belgilanmagan —' }].concat(opt.users.map((u) => ({ value: u.id, label: `${u.name} (${(u.title || '').toLowerCase()})` }))) },
        { name: 'date', label: 'Sana', type: 'date', value: iso(due), half: true },
        { name: 'time', label: 'Vaqt', type: 'time', value: hhmm, half: true },
        { name: 'hours', label: 'Taxminiy vaqt (soat)', type: 'number', value: task?.hours || 2 },
      ],
      submitText: task ? 'Saqlash' : 'Vazifa berish',
      onSubmit: async (v) => {
        const dueAt = new Date(`${v.date}T${v.time || '18:00'}`).toISOString();
        if (task) {
          await api.put(`/coord/tasks/${task.id}`, { title: v.title, assigneeId: v.assigneeId ? Number(v.assigneeId) : null, dueAt, hours: Number(v.hours) || 2 });
          toast('Vazifa yangilandi');
        } else {
          await api.post('/coord/tasks', { title: v.title, orderId: v.orderId ? Number(v.orderId) : null, assigneeId: v.assigneeId ? Number(v.assigneeId) : null, dueAt, hours: Number(v.hours) || 2 });
          const u = opt.users.find((x) => x.id === Number(v.assigneeId));
          toast(`Vazifa ${u ? u.name + 'ga' : ''} berildi`);
        }
        ctx.refresh();
      },
    });
  });
}

// =====================================================================================
// Vazifalar (filtr, tahrirlash, o'chirish)
// =====================================================================================
const tf = { status: 'open', assignee: '', q: '' };
let tview = localStorage.getItem('coord:tview') || 'board'; // board (Trello: har xodim — ro'yxat) | table
/** Barcha xodimlar vazifalari — «Vazifalar» bo'limida ko'rsatiladi (tabs — o'sha bo'lim tablari) */
export async function renderTasks(root, ctx, tabs = '') {
  const qs = new URLSearchParams({ status: tf.status, ...(tf.assignee ? { assignee: tf.assignee } : {}), ...(tf.q ? { q: tf.q } : {}) });
  const [d, opt] = await Promise.all([api.get(`/coord/tasks?${qs}`), api.get('/coord/options')]);
  root.innerHTML = `
  ${ctx.topbar(`<label class="search">${icons.search}<span class="sr-only">Qidiruv</span><input id="t-search" placeholder="Vazifa, buyurtma yoki mijoz" value="${esc(tf.q)}"></label>`)}
  <div class="page-head"><div><h1>Vazifalar</h1><p>${d.counts.open} ta ochiq · <b class="${d.counts.late ? 'text-red' : ''}">${d.counts.late} ta kechikkan</b> · 7 kunda ${d.counts.doneWeek} ta bajarildi</p></div>
    <button class="btn primary" id="add-task">+ Vazifa berish</button></div>
  ${tabs}
  <section class="card">
    <div class="toolbar">
      <div class="seg sm">${[['open', 'Ochiq'], ['late', 'Kechikkan'], ['done', 'Bajarilgan'], ['all', 'Hammasi']].map(([k, l]) => `<button type="button" class="${tf.status === k ? 'on' : ''}" data-ts="${k}">${l}</button>`).join('')}</div>
      <select id="t-who" aria-label="Mas’ul"><option value="">Barcha xodimlar</option><option value="none" ${tf.assignee === 'none' ? 'selected' : ''}>Mas’ul yo‘q</option>${opt.users.map((u) => `<option value="${u.id}" ${String(u.id) === tf.assignee ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>
      <span class="muted" style="margin-left:auto;font-size:13px">${d.tasks.length} ta</span>
      <div class="seg sm" role="tablist" aria-label="Ko‘rinish">${[['board', 'kanban', 'Doska'], ['table', 'list', 'Jadval']].map(([k, i, l]) => `<button type="button" class="${tview === k ? 'on' : ''}" data-tv="${k}">${ic(i)}<span>${l}</span></button>`).join('')}</div>
    </div>
    ${tview === 'board' ? '' : `<div class="table-wrap"><table class="tbl">
      <thead><tr><th style="width:36px"></th><th>Vazifa</th><th>Mas’ul</th><th>Muddat</th><th>Holat</th><th></th></tr></thead>
      <tbody>${d.tasks.map((t) => `<tr class="${t.done ? 'row-done' : ''}">
        <td><button class="check ${t.done ? 'on' : ''}" data-task="${t.id}" data-done="${t.done ? 1 : 0}" aria-label="Bajarildi">${t.done ? icons.check : ''}</button></td>
        <td><b>${esc(t.title)}</b><small>${t.order_number ? `${esc(t.order_number)} · ${esc(t.client_name)}` : t.lead_name ? `Lid: ${esc(t.lead_name)}` : 'Buyurtmasiz'}${t.stage ? ' · <span class="chip-sm">bosqich</span>' : ''}</small></td>
        <td>${esc(t.assignee_name || '—')}</td>
        <td class="nowrap ${t.status === 'late' && !t.done ? 'text-red' : ''}">${fmtDT(t.due_at)}</td>
        <td><span class="pill ${t.done ? 'p-ok' : DUE[t.status]}">${t.done ? 'Bajarildi' : esc(t.dueText)}</span></td>
        <td class="num nowrap"><button class="icon-btn" data-edit="${t.id}" aria-label="Tahrirlash">${ic('edit')}</button>${t.stage && !t.done ? '' : `<button class="icon-btn" data-del="${t.id}" aria-label="O‘chirish">${ic('trash')}</button>`}</td>
      </tr>`).join('') || '<tr><td colspan="6" class="muted">Vazifa topilmadi</td></tr>'}</tbody>
    </table></div>`}
  </section>
  ${tview === 'board' ? `<section class="tk-board">${teamBoard(d.tasks, opt.users)}</section>` : ''}`;
  root.querySelector('#add-task').onclick = (e) => taskForm(e.currentTarget, ctx);
  root.querySelectorAll('[data-ts]').forEach((b) => (b.onclick = () => { tf.status = b.dataset.ts; ctx.refresh(); }));
  root.querySelector('#t-who').onchange = (e) => { tf.assignee = e.target.value; ctx.refresh(); };
  let qt; const q = root.querySelector('#t-search');
  q.oninput = () => { clearTimeout(qt); qt = setTimeout(async () => { tf.q = q.value.trim(); await ctx.refresh(); const n = root.querySelector('#t-search'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 350); };
  root.querySelectorAll('[data-task]').forEach((b) => (b.onclick = () => act(b, async () => {
    await api.patch(`/coord/tasks/${b.dataset.task}`, { done: b.dataset.done !== '1' }); ctx.refresh();
  })));
  root.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => taskForm(b, ctx, d.tasks.find((t) => t.id === Number(b.dataset.edit)))));
  root.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => {
    const t = d.tasks.find((x) => x.id === Number(b.dataset.del));
    if (!confirm(`«${t.title}» vazifasini o‘chirasizmi?`)) return;
    act(b, async () => { await api.del(`/coord/tasks/${t.id}`); toast('O‘chirildi'); ctx.refresh(); });
  }));
}

/** Trello doskasi: har bir xodim — ro'yxat; kartochkani boshqa xodimga sudrab vazifani topshirish mumkin */
function teamBoard(tasks, users) {
  const card = (t) => {
    const labels = [];
    if (t.stage && !t.done) labels.push({ c: 'purple', t: 'Bosqich' });
    if (!t.done && t.status === 'late') labels.push({ c: 'red', t: 'Kechikkan' });
    const sub = t.order_number ? `${t.order_number} · ${t.client_name || ''}` : t.lead_name ? `Lid: ${t.lead_name}` : 'Buyurtmasiz';
    const check = `<button type="button" class="tc-check ${t.done ? 'on' : ''}" data-task="${t.id}" data-done="${t.done ? 1 : 0}" aria-label="${esc(t.title)} — ${t.done ? 'qayta ochish' : 'bajarildi'}">${ic('check')}</button>`;
    return tCard({ id: t.id, attr: 'tkid', labels, title: t.title, sub, extra: check, cls: `has-check ${t.done ? 'is-done' : ''}`,
      badges: [{ i: 'clock', cls: t.done ? 'ok' : { late: 'late', today: 'warn' }[t.status] || '', t: t.done ? 'Bajarildi' : fmtDT(t.due_at) }, { i: 'pause', t: `${t.hours} soat` }] });
  };
  const byUser = new Map();
  for (const t of tasks) { const k = t.assignee_id ? String(t.assignee_id) : 'none'; if (!byUser.has(k)) byUser.set(k, []); byUser.get(k).push(t); }
  const ordered = [...users].sort((a, b) => (byUser.get(String(b.id))?.length || 0) - (byUser.get(String(a.id))?.length || 0));
  const lists = [];
  if (byUser.has('none')) lists.push(tList({ id: 'none', title: 'Mas’ul belgilanmagan', color: '#8590A2', count: byUser.get('none').length, cards: byUser.get('none').map(card).join('') }));
  for (const u of ordered) {
    const list = byUser.get(String(u.id)) || [];
    const late = list.filter((t) => !t.done && t.status === 'late').length;
    lists.push(tList({ id: String(u.id), title: u.name, color: late ? '#F87168' : list.length ? '#4BCE97' : '', count: list.length,
      meta: `${esc(u.title || '')}${late ? ` · <em>${late} kechikkan</em>` : ''}`, cards: list.map(card).join(''), empty: 'Vazifani shu yerga sudrang' }));
  }
  return tBoard(lists, 'team-tb');
}

// =====================================================================================
// Xodimlar: yuklama, ochiq/kechikkan ishlar, bajarilganlar
// =====================================================================================
async function renderTeam(root, ctx) {
  const team = await api.get('/coord/team');
  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head"><div><h1>Xodimlar</h1><p>${team.length} faol xodim · bugungi yuklama va natijalar</p></div></div>
  ${tabsHtml()}
  <div class="team-grid">${team.map((u) => {
    const color = u.load >= 90 ? 'var(--red)' : u.load >= 70 ? 'var(--orange)' : 'var(--brand)';
    return `<article class="card team-card">
      <div class="team-top"><span class="avatar">${esc(u.initials || u.name.slice(0, 2))}</span>
        <div><b>${esc(u.name)}</b><small>${esc(u.positionName || u.title || '')}${u.is_demo ? ' · demo' : ''}</small></div>
        ${u.tg ? '<span class="chip-sm ok" title="Telegram ulangan">TG</span>' : ''}</div>
      <div class="team-load"><span>Yuklama</span><b style="color:${color}">${u.load}%</b></div>
      <div class="bar"><i style="width:${u.load}%;background:${color}"></i></div>
      <div class="team-stats">
        <div><b>${u.open}</b><small>ochiq</small></div>
        <div><b class="${u.late ? 'text-red' : ''}">${u.late}</b><small>kechikkan</small></div>
        <div><b>${u.doneToday}</b><small>bugun</small></div>
        <div><b>${u.doneWeek}</b><small>7 kun</small></div>
      </div>
      ${u.orders ? `<small class="muted">${u.orders} ta buyurtma bosqichiga mas’ul</small>` : ''}
      <button class="btn sm" type="button" data-give="${u.id}">+ Vazifa berish</button>
    </article>`;
  }).join('')}</div>`;
  bindTabs(root, ctx);
  root.querySelectorAll('[data-give]').forEach((b) => (b.onclick = () => taskForm(b, ctx, null).then(() => {
    const sel = document.querySelector('#modal select[name=assigneeId]'); if (sel) sel.value = b.dataset.give;
  })));
}

// =====================================================================================
// Kunlik hisobotlar
// =====================================================================================
let repDate = null;
async function renderReports(root, ctx) {
  const d = await api.get(`/coord/reports?days=14${repDate ? `&date=${repDate}` : ''}`);
  repDate = d.date;
  const max = Math.max(1, ...d.days.map((x) => Math.max(x.planned, x.done)));
  const dname = (k) => { const x = new Date(`${k}T12:00`); return `${x.getDate()}-${MONTHS[x.getMonth()].slice(0, 3)}`; };
  const sel = d.days.find((x) => x.date === d.date) || d.days[d.days.length - 1];
  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head"><div><h1>Kunlik hisobotlar</h1><p>Oxirgi 14 kun: rejalashtirilgan va bajarilgan ishlar, bosqich tasdiqlari, sotuv va kassa</p></div>
    <button class="btn" id="rep-send" type="button">${ic('send')}Bugungi hisobotni Telegram’ga yuborish</button></div>
  ${tabsHtml()}
  <section class="card">
    <div class="card-head"><h2 class="sm">Vazifalar: reja va bajarilish</h2><span class="legend"><i class="lg-a"></i>Reja <i class="lg-b"></i>Bajarildi</span></div>
    <div class="rep-chart" role="list">${d.days.map((x) => `<button type="button" role="listitem" class="rep-day ${x.date === d.date ? 'on' : ''}" data-day="${x.date}" title="${x.date}: reja ${x.planned}, bajarildi ${x.done}">
      <div class="rep-bars"><i class="a" style="height:${(x.planned / max) * 100}%"></i><i class="b" style="height:${(x.done / max) * 100}%"></i></div>
      <span>${dname(x.date)}</span></button>`).join('')}</div>
  </section>
  <div class="kpis">
    <div class="kpi"><span>${dname(sel.date)}: bajarildi</span><strong>${sel.done}</strong><small>${sel.planned} ta reja · ${sel.doneLate} tasi kechikib</small></div>
    <div class="kpi"><span>Bosqich tasdiqlari</span><strong>${sel.stages}</strong><small>ishlab chiqarishda</small></div>
    <div class="kpi"><span>Yangi lid / sotuv</span><strong>${sel.leads} / ${sel.won}</strong><small>${sel.wonSum ? `${mln(sel.wonSum)} so‘mlik shartnoma` : 'sotuv yo‘q'}</small></div>
    <div class="kpi"><span>Kassa</span><strong>+${mln(sel.income)}</strong><small>chiqim ${mln(sel.expense)}</small></div>
  </div>
  <div class="split">
    <section class="card main"><h2 class="sm">Bajarilgan ishlar — ${dname(sel.date)}</h2>
      <ul class="lp-tasks">${d.detail.map((t) => `<li class="done"><span>${ic('check')}</span><div>${esc(t.title)}<small>${esc(t.assignee || '—')} · ${fmtDT(t.done_at)}${new Date(t.done_at) > new Date(t.due_at) ? ' · <b class="text-red">kechikib</b>' : ''}</small></div></li>`).join('') || '<li class="muted">Bu kunda bajarilgan ish yo‘q</li>'}</ul>
    </section>
    <aside class="side"><section class="card"><h2 class="sm">Xodimlar bo‘yicha</h2>
      ${d.people.map((p) => `<div class="hbar"><span class="hl">${esc(p.name)}</span><span class="ht"><i style="width:${(p.c / Math.max(1, d.people[0].c)) * 100}%"></i></span><span class="hv">${p.c}</span></div>`).join('') || '<p class="muted">—</p>'}
    </section></aside>
  </div>`;
  bindTabs(root, ctx);
  root.querySelectorAll('[data-day]').forEach((b) => (b.onclick = () => { repDate = b.dataset.day; ctx.refresh(); }));
  root.querySelector('#rep-send').onclick = (e) => act(e.currentTarget, async () => {
    const r = await api.post('/ai/report', { send: true }).catch((err) => { throw new Error(err.status === 403 ? 'Hisobot yuborish uchun AI bo‘limi ruxsati kerak' : err.message); });
    toast(r.sent ? `Hisobot ${r.sent} ta rahbarga yuborildi` : 'Telegram ulangan rahbar topilmadi');
  });
}

// =====================================================================================
// Kalendar: oy ko'rinishi — vazifalar, o'lchovlar, yetkazish/montaj, topshirish muddatlari
// =====================================================================================
let calMonth = null;
let calDay = null;
async function renderCalendar(root, ctx) {
  const now = new Date();
  if (!calMonth) calMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const first = new Date(calMonth);
  const startGrid = new Date(first); startGrid.setDate(1 - ((first.getDay() + 6) % 7)); // dushanbadan
  const endGrid = new Date(startGrid); endGrid.setDate(startGrid.getDate() + 42);
  const d = await api.get(`/coord/calendar?from=${startGrid.toISOString()}&to=${endGrid.toISOString()}`);
  const key = (x) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const byDay = {};
  d.events.forEach((e) => { (byDay[key(new Date(e.at))] ||= []).push(e); });
  if (!calDay) calDay = key(now);
  const cells = [];
  for (let i = 0; i < 42; i++) { const x = new Date(startGrid); x.setDate(startGrid.getDate() + i); cells.push(x); }
  const dayEvents = byDay[calDay] || [];
  const [cy, cm, cd] = calDay.split('-').map(Number);
  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head"><div><h1>Kalendar</h1><p>Vazifalar, o‘lchovlar, yetkazish va montaj, topshirish muddatlari</p></div>
    <div class="cal-nav"><button class="round-btn" id="cal-prev" aria-label="Oldingi oy">‹</button><b>${MONTHS[first.getMonth()][0].toUpperCase()}${MONTHS[first.getMonth()].slice(1)} ${first.getFullYear()}</b><button class="round-btn" id="cal-next" aria-label="Keyingi oy">›</button><button class="btn sm" id="cal-today">Bugun</button></div></div>
  ${tabsHtml()}
  <div class="split">
    <section class="card main cal-card">
      <div class="cal-grid cal-head">${['Du', 'Se', 'Cho', 'Pa', 'Ju', 'Sha', 'Ya'].map((x) => `<span>${x}</span>`).join('')}</div>
      <div class="cal-grid">${cells.map((x) => {
        const k = key(x); const ev = byDay[k] || [];
        const types = [...new Set(ev.map((e) => e.type))];
        return `<button type="button" class="cal-cell ${x.getMonth() !== first.getMonth() ? 'out' : ''} ${k === key(now) ? 'today' : ''} ${k === calDay ? 'sel' : ''}" data-cday="${k}">
          <span class="cal-n">${x.getDate()}</span>
          ${ev.length ? `<span class="cal-dots">${types.slice(0, 4).map((t) => `<i class="ev-${t}"></i>`).join('')}</span><small>${ev.length}</small>` : ''}
        </button>`;
      }).join('')}</div>
      <div class="cal-legend"><span><i class="ev-task"></i>Vazifa</span><span><i class="ev-measure"></i>O‘lchov</span><span><i class="ev-delivery"></i>Yetkazish</span><span><i class="ev-install"></i>Montaj</span><span><i class="ev-due"></i>Topshirish muddati</span></div>
    </section>
    <aside class="side"><section class="card"><h2 class="sm">${cd}-${MONTHS[cm]} ${cy}</h2>
      <ul class="cal-list">${dayEvents.map((e) => `<li class="ev-row ev-${e.type} ${e.done ? 'done' : ''} ${e.late ? 'late' : ''}">
        <time>${new Date(e.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</time>
        <div><b>${esc(e.title)}</b><small>${[e.who, e.sub, e.type === 'measure' ? (e.confirmed ? 'tasdiqlangan' : 'tasdiqlanmagan') : ''].filter(Boolean).map(esc).join(' · ')}</small></div></li>`).join('') || '<li class="muted">Bu kunda reja yo‘q</li>'}</ul>
    </section></aside>
  </div>`;
  bindTabs(root, ctx);
  root.querySelectorAll('[data-cday]').forEach((b) => (b.onclick = () => { calDay = b.dataset.cday; ctx.refresh(); }));
  root.querySelector('#cal-prev').onclick = () => { calMonth = new Date(first.getFullYear(), first.getMonth() - 1, 1); ctx.refresh(); };
  root.querySelector('#cal-next').onclick = () => { calMonth = new Date(first.getFullYear(), first.getMonth() + 1, 1); ctx.refresh(); };
  root.querySelector('#cal-today').onclick = () => { calMonth = null; calDay = null; ctx.refresh(); };
}
