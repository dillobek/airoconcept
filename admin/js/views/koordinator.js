import { api } from '../api.js';
import { esc, icons, toast, openModal, act, fmtDT, mln, ic, pct } from '../ui.js';
import { tBoard, tList, tCard, bindBoard } from '../trello.js';

export const coordMeta = { label: 'Koordinator', sub: ['Bugungi nazorat', 'Xodimlar', 'Kunlik hisobotlar', 'Kalendar'], current: () => TABS.findIndex((t) => t[0] === tab) };

const DUE = { ok: 'p-ok', today: 'p-today', late: 'p-late' };
const DAYS = ['Yakshanba', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba'];
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const pad = (n) => String(n).padStart(2, '0');
const hm = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const loadTone = (l) => (l >= 90 ? 'hi' : l >= 70 ? 'mid' : 'ok');

// Vazifalar ro'yxati alohida «Vazifalar» bo'limida (my-tasks.js → «Barcha xodimlar»)
const TABS = [['today', 'Bugungi nazorat', 'dashboard'], ['team', 'Xodimlar', 'users'], ['reports', 'Kunlik hisobotlar', 'chart'], ['calendar', 'Kalendar', 'calendarCheck']];
let tab = 'today';
const tabsHtml = () => `<div class="crm-tabs" role="tablist" aria-label="Koordinator bo‘limlari">${TABS.map(([k, l, i]) => `<button type="button" role="tab" class="${tab === k ? 'on' : ''}" aria-selected="${tab === k}" data-ctab="${k}">${ic(i)}<span>${l}</span></button>`).join('')}</div>`;
function bindTabs(root, ctx) { root.querySelectorAll('[data-ctab]').forEach((b) => (b.onclick = () => { tab = b.dataset.ctab; ctx.refresh(); })); }
const head = (ctx, title, sub, actions = '') => `${ctx.topbar()}
  <div class="crm-head"><div class="crm-title"><h1>${title}</h1><span class="crm-sub">${sub}</span></div>${actions ? `<div class="crm-actions">${actions}</div>` : ''}</div>
  ${tabsHtml()}`;

export async function renderCoord(root, ctx) {
  const sub = sessionStorage.getItem('sub:koordinator');
  if (sub !== null) { tab = TABS[Number(sub)]?.[0] || 'today'; sessionStorage.removeItem('sub:koordinator'); }
  if (tab === 'team') return renderTeam(root, ctx);
  if (tab === 'reports') return renderReports(root, ctx);
  if (tab === 'calendar') return renderCalendar(root, ctx);
  const [d, tips] = await Promise.all([api.get('/coord/overview'), api.get('/agent/suggestions?scope=coord')]);
  const now = new Date();
  const late = d.tasks.filter((t) => !t.done && t.status === 'late');
  const todo = d.tasks.filter((t) => !t.done && t.status !== 'late');
  const done = d.tasks.filter((t) => t.done);
  const avgLoad = d.team.length ? Math.round(d.team.reduce((a, m) => a + m.load, 0) / d.team.length) : 0;
  const busy = d.team.filter((m) => m.load >= 90).length;
  const lateStages = d.stages.filter((s) => s.tone === 'red').length;

  const taskRow = (t) => `<div class="co-task ${t.done ? 'done' : ''} ${!t.done && t.status === 'late' ? 'late' : ''}">
    <button class="co-check ${t.done ? 'on' : ''}" data-task="${t.id}" data-done="${t.done ? 1 : 0}" aria-pressed="${t.done}" aria-label="${esc(t.title)} — ${t.done ? 'qayta ochish' : 'bajarildi deb belgilash'}">${ic('check')}</button>
    <div class="co-task-b"><b>${esc(t.title)}</b><small>${t.order_number ? `${esc(t.order_number)} · ${esc(t.client_name || '')}` : t.lead_name ? `Lid: ${esc(t.lead_name)}` : 'Buyurtmasiz vazifa'}${t.hours ? ` · ${t.hours} soat` : ''}</small></div>
    <span class="co-who" title="${esc(t.assignee_title || '')}">${t.assignee_name ? `<span class="avatar xs">${esc(initials(t.assignee_name))}</span>${esc(t.assignee_name)}` : '<span class="muted">Mas’ul yo‘q</span>'}</span>
    <span class="pill ${t.done ? 'p-ok' : DUE[t.status]}">${t.done ? 'Bajarildi' : esc(t.dueText)}</span>
    <button class="icon-btn co-edit" data-edit="${t.id}" aria-label="Tahrirlash">${ic('edit')}</button>
  </div>`;
  const group = (title, list, cls = '') => (list.length ? `<div class="co-group ${cls}"><h3>${title}<span>${list.length}</span></h3>${list.map(taskRow).join('')}</div>` : '');

  root.innerHTML = `
  ${head(ctx, 'Bugungi nazorat', `${DAYS[now.getDay()]}, ${now.getDate()}-${MONTHS[now.getMonth()]} · ${d.activeOrders} ta faol buyurtma · ${d.staffCount} xodim`,
    `<button class="btn primary" id="add-task" type="button">${ic('plus')}<span>Vazifa berish</span></button>`)}

  <div class="ws-kpis">
    <div class="ws-kpi"><span>Faol buyurtmalar</span><b>${d.activeOrders}</b><small>${lateStages ? `<span class="text-red">${lateStages} bosqichda kechikish</span>` : 'hammasi o‘z vaqtida'}</small></div>
    <div class="ws-kpi"><span>Bugungi vazifalar</span><b>${done.length}<em> / ${d.tasks.length}</em></b><div class="pl-bar"><i style="width:${pct(done.length, d.tasks.length)}%"></i></div></div>
    <div class="ws-kpi ${late.length ? 'warn' : ''}"><span>Kechikkan ishlar</span><b>${late.length}</b><small>${late.length ? 'birinchi navbatda hal qiling' : 'kechikish yo‘q'}</small></div>
    <div class="ws-kpi"><span>Jamoa yuklamasi</span><b>${avgLoad}%</b><small>${busy ? `<span class="text-red">${busy} kishi to‘lib ketgan</span>` : 'o‘rtacha, bugun uchun'}</small></div>
  </div>

  <section class="card co-flow-card" aria-label="Buyurtma bosqichlari">
    <div class="card-head"><h2>Ishlab chiqarish oqimi</h2><span class="muted" style="font-size:13px">Buyurtmalar qaysi bosqichda turibdi</span></div>
    <div class="co-flow">${d.stages.map((st, i) => `
      <a class="co-stage t-${st.tone}" href="#/erp" title="${esc(st.name)}: ${st.count} ta buyurtma">
        <span class="co-stage-n">${i + 1}</span>
        <span class="co-stage-name">${esc(st.name)}</span>
        <strong>${st.count}</strong>
        <small><i></i>${esc(st.note)}</small>
      </a>`).join('')}</div>
  </section>

  <div class="co-split">
    <section class="card co-tasks">
      <div class="card-head"><h2>Bugungi vazifalar</h2><span class="muted" style="font-size:13px">${done.length} / ${d.tasks.length} bajarildi</span></div>
      ${d.tasks.length ? `${group('Kechikkan', late, 'g-late')}${group('Bugun', todo)}${group('Bajarildi', done, 'g-done')}`
        : `<div class="ws-empty">${ic('checkCircle')}<b>Bugun uchun vazifa yo‘q</b><p>Xodimlarga vazifa bering — ular Telegram orqali xabar oladi.</p></div>`}
    </section>

    <div class="co-side">
      <section class="co-ai">
        <span class="li-k">${ic('sparkles')}Agent xulosasi</span>
        <p class="co-ai-sum">${esc(d.summary.text)}</p>
        ${tips.map((t) => `<div class="co-tip"><span class="co-tip-k">${esc(t.kind)}</span><p>${esc(t.text)}</p>
          <div class="co-tip-a"><button class="btn sm co-tip-go" data-tip="${t.id}">${esc(t.action_label)}</button><button class="btn sm co-tip-later" data-later="${t.id}">Keyinroq</button></div></div>`).join('')}
        ${d.summary.purchasesPending && ctx.me.permissions.includes('erp') ? `<a class="btn sm co-tip-later" href="#/erp">${ic('arrowRight')}ERP’ga o‘tish</a>` : ''}
      </section>
      <section class="card">
        <div class="card-head"><h2>Xodimlar yuklamasi</h2><button type="button" class="card-link" data-ctab="team">Hammasi</button></div>
        <div class="co-load">${d.team.map((m) => `<div class="co-load-row l-${loadTone(m.load)}">
          <span class="avatar sm">${esc(m.initials || initials(m.name))}</span>
          <div class="co-load-b"><div><b>${esc(m.name)}</b><span>${m.load}%</span></div><small>${esc(m.title || '')}</small><div class="pl-bar"><i style="width:${m.load}%"></i></div></div>
        </div>`).join('') || '<p class="muted">Ishchi xodim yo‘q</p>'}</div>
      </section>
    </div>
  </div>`;

  bindTabs(root, ctx);
  root.querySelectorAll('[data-task]').forEach((b) => (b.onclick = () => act(b, async () => {
    const isDone = b.dataset.done !== '1';
    await api.patch(`/coord/tasks/${b.dataset.task}`, { done: isDone });
    if (isDone) toast('Bajarildi. Agent kunlik hisobotga qo‘shdi');
    ctx.refresh();
  })));
  root.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => taskForm(b, ctx, d.tasks.find((t) => t.id === Number(b.dataset.edit)))));
  root.querySelectorAll('[data-tip]').forEach((b) => (b.onclick = () => act(b, async () => {
    const r = await api.post(`/agent/suggestions/${b.dataset.tip}/execute`);
    toast(r.message); ctx.refresh();
  })));
  root.querySelectorAll('[data-later]').forEach((b) => (b.onclick = () => act(b, async () => {
    await api.post(`/agent/suggestions/${b.dataset.later}/dismiss`);
    ctx.refresh();
  })));
  root.querySelector('#add-task').onclick = (e) => taskForm(e.currentTarget, ctx);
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
  const team = (await api.get('/coord/team')).sort((a, b) => b.late - a.late || b.load - a.load);
  const sum = (k) => team.reduce((a, u) => a + (u[k] || 0), 0);
  const ring = (l) => `<span class="co-ring l-${loadTone(l)}" style="--p:${l}"><b>${l}%</b></span>`;
  root.innerHTML = `
  ${head(ctx, 'Xodimlar', `${team.length} faol xodim · bugungi yuklama va natijalar`)}
  <div class="ws-kpis">
    <div class="ws-kpi"><span>Ochiq vazifalar</span><b>${sum('open')}</b><small>barcha xodimlarda</small></div>
    <div class="ws-kpi ${sum('late') ? 'warn' : ''}"><span>Kechikkan</span><b>${sum('late')}</b><small>${team.filter((u) => u.late).length} xodimda</small></div>
    <div class="ws-kpi"><span>Bugun bajarildi</span><b class="text-green">${sum('doneToday')}</b><small>7 kunda ${sum('doneWeek')} ta</small></div>
    <div class="ws-kpi"><span>Telegram ulangan</span><b>${team.filter((u) => u.tg).length}<em> / ${team.length}</em></b><small>vazifa xabarini oladi</small></div>
  </div>
  <div class="co-team">${team.map((u) => `<article class="co-member ${u.late ? 'has-late' : ''}">
    <div class="co-member-h">
      <span class="avatar">${esc(u.initials || initials(u.name))}</span>
      <div class="co-member-n"><b>${esc(u.name)}</b><small>${esc(u.positionName || u.title || '')}${u.is_demo ? ' · demo' : ''}</small></div>
      ${ring(u.load)}
    </div>
    <div class="co-member-s">
      <div><b>${u.open}</b><small>ochiq</small></div>
      <div class="${u.late ? 'bad' : ''}"><b>${u.late}</b><small>kechikkan</small></div>
      <div><b>${u.doneToday}</b><small>bugun</small></div>
      <div><b>${u.doneWeek}</b><small>7 kun</small></div>
    </div>
    <div class="co-member-f">
      <span class="co-tg ${u.tg ? 'on' : ''}">${ic('send')}${u.tg ? 'Telegram ulangan' : 'Telegram yo‘q'}</span>
      ${u.orders ? `<span class="muted">${u.orders} ta bosqichga mas’ul</span>` : ''}
      <button class="btn sm" type="button" data-give="${u.id}">${ic('plus')}Vazifa</button>
    </div>
  </article>`).join('') || '<p class="muted">Xodim yo‘q</p>'}</div>`;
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
  const wd = (k) => ['Ya', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh'][new Date(`${k}T12:00`).getDay()];
  const sel = d.days.find((x) => x.date === d.date) || d.days[d.days.length - 1];
  const tot = d.days.reduce((a, x) => ({ planned: a.planned + x.planned, done: a.done + x.done }), { planned: 0, done: 0 });
  const topP = Math.max(1, d.people[0]?.c || 1);
  root.innerHTML = `
  ${head(ctx, 'Kunlik hisobotlar', `Oxirgi 14 kun: ${tot.done} ta ish bajarildi (${pct(tot.done, tot.planned)}% reja) · kunni tanlang`,
    `<button class="btn" id="rep-send" type="button">${ic('send')}<span>Hisobotni Telegram’ga yuborish</span></button>`)}
  <section class="card co-rep">
    <div class="card-head"><h2>Reja va bajarilish</h2><span class="co-legend"><i class="a"></i>Reja <i class="b"></i>Bajarildi</span></div>
    <div class="co-chart" role="list">${d.days.map((x) => `<button type="button" role="listitem" class="co-day ${x.date === d.date ? 'on' : ''}" data-day="${x.date}" title="${x.date}: reja ${x.planned}, bajarildi ${x.done}">
      <span class="co-day-v">${x.done || ''}</span>
      <div class="co-bars"><i class="a" style="height:${(x.planned / max) * 100}%"></i><i class="b" style="height:${(x.done / max) * 100}%"></i></div>
      <span class="co-day-l"><b>${new Date(`${x.date}T12:00`).getDate()}</b>${wd(x.date)}</span></button>`).join('')}</div>
  </section>
  <div class="ws-kpis">
    <div class="ws-kpi"><span>${dname(sel.date)}: bajarildi</span><b>${sel.done}<em> / ${sel.planned}</em></b><small>${sel.doneLate ? `<span class="text-red">${sel.doneLate} tasi kechikib</span>` : 'hammasi o‘z vaqtida'}</small></div>
    <div class="ws-kpi"><span>Bosqich tasdiqlari</span><b>${sel.stages}</b><small>ishlab chiqarishda</small></div>
    <div class="ws-kpi"><span>Yangi lid / sotuv</span><b>${sel.leads}<em> / ${sel.won}</em></b><small>${sel.wonSum ? `${mln(sel.wonSum)} so‘mlik shartnoma` : 'sotuv yo‘q'}</small></div>
    <div class="ws-kpi"><span>Kassa</span><b class="text-green">+${mln(sel.income)}</b><small>chiqim ${mln(sel.expense)}</small></div>
  </div>
  <div class="co-split">
    <section class="card"><div class="card-head"><h2>Bajarilgan ishlar — ${dname(sel.date)}</h2><span class="muted" style="font-size:13px">${d.detail.length} ta</span></div>
      <ul class="co-timeline">${d.detail.map((t) => { const isLate = new Date(t.done_at) > new Date(t.due_at); return `<li class="${isLate ? 'late' : ''}">
        <time>${hm(t.done_at)}</time><div><b>${esc(t.title)}</b><small>${esc(t.assignee || '—')}${isLate ? ' · <span class="text-red">kechikib</span>' : ''}</small></div></li>`; }).join('') || `<li class="empty muted">Bu kunda bajarilgan ish yo‘q</li>`}</ul>
    </section>
    <section class="card"><div class="card-head"><h2>Xodimlar bo‘yicha</h2></div>
      <div class="co-people">${d.people.map((p, i) => `<div class="co-person"><span class="pl-rank ${i < 3 ? `r${i + 1}` : ''}">${i + 1}</span><div><div><b>${esc(p.name)}</b><span>${p.c}</span></div><small>${esc(p.positionName || '')}</small><div class="pl-bar"><i style="width:${(p.c / topP) * 100}%"></i></div></div></div>`).join('') || '<p class="muted">Bu kunda bajarilgan ish yo‘q</p>'}</div>
    </section>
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
const CTYPE = { task: ['Vazifa', 'ev-task'], measure: ['O‘lchov', 'ev-measure'], delivery: ['Yetkazish', 'ev-action'], install: ['Montaj', 'ev-install'], due: ['Topshirish muddati', 'ev-due'] };
const cleanTitle = (s) => String(s || '').replace(/^[^\p{L}\p{N}]+/u, '');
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
  const lateN = d.events.filter((e) => e.late && !e.done).length;
  const ct = (e) => CTYPE[e.type] || CTYPE.task;
  root.innerHTML = `
  ${head(ctx, 'Kalendar', `Vazifalar, o‘lchovlar, yetkazish va montaj, topshirish muddatlari${lateN ? ` · <b class="text-red">${lateN} ta muddati o‘tgan</b>` : ''}`)}
  <div class="co-split co-cal-split">
    <section class="card ws-card crm-cal">
      <div class="ws-toolbar">
        <div class="cal-nav"><button class="icon-btn" id="cal-prev" aria-label="Oldingi oy">‹</button><button class="btn sm" id="cal-today">Bugun</button><button class="icon-btn" id="cal-next" aria-label="Keyingi oy">›</button>
          <b class="cal-label">${MONTHS[first.getMonth()][0].toUpperCase()}${MONTHS[first.getMonth()].slice(1)} ${first.getFullYear()}</b></div>
        <div class="cal-legend">${Object.values(CTYPE).map(([l, c]) => `<span class="lg ${c}">${l}</span>`).join('')}</div>
      </div>
      <div class="cal-month"><div class="cal-mh">${['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'].map((x) => `<span>${x}</span>`).join('')}</div>
        <div class="cal-grid">${cells.map((x) => {
          const k = key(x); const ev = byDay[k] || [];
          return `<div class="cal-cell co-cell ${x.getMonth() !== first.getMonth() ? 'other' : ''} ${k === key(now) ? 'today' : ''} ${k === calDay ? 'sel' : ''}" data-cday="${k}" role="button" tabindex="0">
            <span class="cal-dn">${x.getDate()}</span>${ev.length ? `<i class="co-cnt">${ev.length}</i>` : ''}
            ${ev.slice(0, 3).map((e) => `<span class="ev ${ct(e)[1]} ${e.late && !e.done ? 'late' : ''} ${e.done ? 'done' : ''}"><span class="ev-t">${hm(e.at)}</span><span class="ev-n">${esc(cleanTitle(e.title))}</span></span>`).join('')}
            ${ev.length > 3 ? `<span class="cal-more">+${ev.length - 3} ta</span>` : ''}
          </div>`;
        }).join('')}</div></div>
    </section>
    <aside class="card co-agenda">
      <div class="card-head"><h2>${cd}-${MONTHS[cm]}, ${DAYS[new Date(cy, cm, cd).getDay()].toLowerCase()}</h2><span class="muted" style="font-size:13px">${dayEvents.length} ta</span></div>
      <ul class="co-ag">${dayEvents.map((e) => `<li class="crm-cal"><span class="ev ${ct(e)[1]} ${e.done ? 'done' : ''} ${e.late && !e.done ? 'late' : ''}">
        <span class="ev-t">${hm(e.at)} · ${ct(e)[0]}</span><span class="ev-n">${esc(cleanTitle(e.title))}</span>
        <span class="ev-s">${[e.who, e.sub, e.type === 'measure' ? (e.confirmed ? 'tasdiqlangan' : 'tasdiqlanmagan') : ''].filter(Boolean).map(esc).join(' · ')}</span></span></li>`).join('')
        || `<li class="ws-empty">${ic('calendarCheck')}<b>Bu kunda reja yo‘q</b></li>`}</ul>
    </aside>
  </div>`;
  bindTabs(root, ctx);
  root.querySelectorAll('[data-cday]').forEach((b) => {
    b.onclick = () => { calDay = b.dataset.cday; ctx.refresh(); };
    b.onkeydown = (e) => { if (e.key === 'Enter') b.onclick(); };
  });
  root.querySelector('#cal-prev').onclick = () => { calMonth = new Date(first.getFullYear(), first.getMonth() - 1, 1); ctx.refresh(); };
  root.querySelector('#cal-next').onclick = () => { calMonth = new Date(first.getFullYear(), first.getMonth() + 1, 1); ctx.refresh(); };
  root.querySelector('#cal-today').onclick = () => { calMonth = null; calDay = null; ctx.refresh(); };
}
