// CRM — sotuv voronkasi (amoCRM / Bitrix24 uslubida): rangli bosqichlar, kanban va ro'yxat,
// tezkor lid, to'liq lid kartasi (bosqich strelkalari, maydonlar, lenta va kompozer).
// Jarayon qoidasi: har bir faol kartada mas'ul + keyingi harakat + aniq muddat.
import { api } from '../api.js';
import { renderFunnel } from './crm-analytics.js';
import { ic, srcIc } from '../ui.js';
import { esc, mln, money, pct, icons, tone, toast, openModal, act, openDrawer, toLocalInput, toDateInput, fromLocalInput, fmtDT } from '../ui.js';

export const crmMeta = { label: 'CRM', sub: ['Kanban', 'Ro‘yxat', 'Analitika', 'Jarayon qo‘llanmasi', 'Yo‘qotilgan lidlar'], current: () => overlaySub ?? ['board', 'list', 'funnel'].indexOf(view) };

const TEMP = { hot: ['Issiq', 't-hot'], warm: ['Iliq', 't-warm'], cold: ['Sovuq', 't-cold'] };
export const STAGE_COLORS = {
  new: '#3B82F6', contacted: '#8B5CF6', measure: '#F59E0B', measured: '#F97316', design: '#EC4899',
  offer: '#06B6D4', negotiation: '#6366F1', contract: '#10B981', won: '#12968A', lost: '#94A3B8',
};
const SRC_ICON = new Proxy({}, { get: (_, k) => srcIc(k) });
const isMobile = () => document.documentElement.classList.contains('m');
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

let view = 'board'; // board | list | funnel
let overlaySub = null; // yon menyudan ochilgan qo'llanma / yo'qotilganlar oynasi
const selected = new Set(); // ro'yxatda belgilangan lidlar (ommaviy amallar)
let query = '';
const flt = { mine: false, late: false, manager: '', source: '' };
let sort = { key: 'next_action_at', dir: 1 };
let mStage = null;
let data = null;
let tips = [];
let me = null;
let card = null; // ochiq lid kartasi { id, rerender }
let lastCtx = null;

export async function renderCrm(root, ctx) {
  me = ctx.me;
  lastCtx = ctx;
  const sub = sessionStorage.getItem('sub:crm');
  overlaySub = sub === '3' || sub === '4' ? Number(sub) : null;
  if (overlaySub !== null && view === 'funnel') view = 'board';
  if (sub !== null) {
    sessionStorage.removeItem('sub:crm');
    const v = ['board', 'list', 'funnel'][Number(sub)];
    if (v) view = v;
  }
  if (view === 'funnel') {
    const head = () => `${ctx.topbar('')}<div class="crm-head"><div class="crm-title"><h1>Sotuv voronkasi — analitika</h1>
      <span class="crm-sub">Lid qayerdan keldi, qaysi bosqichda to‘xtadi va qancha sotuv bo‘ldi</span></div>
      <div class="crm-actions">${viewTabs()}</div></div>`;
    await renderFunnel(root, ctx, head);
    root.querySelectorAll('[data-view]').forEach((b) => (b.onclick = () => { view = b.dataset.view; ctx.refresh(); }));
    return;
  }
  [data, tips] = await Promise.all([api.get('/crm/board'), api.get('/agent/suggestions?scope=crm')]);
  draw(root, ctx);
  if (sub === '3') openGuide();
  if (sub === '4') openLost();
  // bot xabaridan: #/crm?lead=12 — lid kartasi darhol ochiladi
  const deep = Number(ctx.params?.get('lead'));
  if (deep) openLead(deep, ctx);
  if (card && document.getElementById('leadcard')?.open) card.rerender();
}

const viewTabs = () => `<div class="seg" role="tablist" aria-label="Ko‘rinish">${[['board', 'kanban', 'Kanban'], ['list', 'list', 'Ro‘yxat'], ['funnel', 'chart', 'Analitika']]
  .map(([k, i, l]) => `<button type="button" role="tab" class="${view === k ? 'on' : ''}" aria-selected="${view === k}" data-view="${k}">${ic(i)}<span>${l}</span></button>`).join('')}</div>`;

const stageOf = (id) => data.stages.find((s) => s.id === id) || { id, name: id === 'lost' ? 'Yo‘qotilgan' : id };
const stageIdx = (id) => data.stages.findIndex((s) => s.id === id);
const nextStage = (id) => data.stages[stageIdx(id) + 1];

function visibleLeads() {
  const q = query.trim().toLowerCase();
  return data.leads.filter((l) => (!q || [l.name, l.phone, l.item, l.source, l.region, l.manager_name].join(' ').toLowerCase().includes(q))
    && (!flt.mine || l.manager_id === me.id)
    && (!flt.late || l.sla.state === 'late')
    && (!flt.manager || String(l.manager_id) === flt.manager)
    && (!flt.source || l.source === flt.source));
}

// =====================================================================================
// Sahifa
// =====================================================================================
function draw(root, ctx) {
  const { kpis } = data;
  const leads = visibleLeads();
  const activeSum = leads.filter((l) => l.stage !== 'won').reduce((a, l) => a + l.sum, 0);
  const managers = data.staff.filter((u) => ['sales', 'head', 'project'].includes(u.position) || data.leads.some((l) => l.manager_id === u.id));
  const filtersOn = flt.mine || flt.late || flt.manager || flt.source;

  root.innerHTML = `
  ${ctx.topbar(`<label class="search">${icons.search}<span class="sr-only">Qidiruv</span><input id="crm-search" placeholder="Mijoz, telefon, hudud, mahsulot…" value="${esc(query)}"></label>`)}

  <div class="crm-head">
    <div class="crm-title">
      <h1>Sotuv voronkasi</h1>
      <span class="crm-sub">${leads.filter((l) => l.stage !== 'won').length} ta faol lid · <b>${mln(activeSum)}</b> so‘m voronkada</span>
    </div>
    <div class="crm-actions">
      ${viewTabs()}
      <button class="btn" id="crm-guide" type="button">${ic('book')}<span>Jarayon</span></button>
      <button class="btn" id="crm-export" type="button" title="Barcha lidlarni Excel (CSV) faylga yuklab olish">${ic('sheet')}<span>Excel</span></button>
      <button class="btn primary" id="add-lead" type="button">${ic('plus')}<span>Yangi lid</span></button>
    </div>
  </div>

  <div class="crm-stats">
    <div><span>Bugun yangi</span><b>${kpis.newToday}</b><small class="${kpis.newDiff > 0 ? 'up' : kpis.newDiff < 0 ? 'down' : ''}">${kpis.newDiff === 0 ? 'kechagidek' : `${ic(kpis.newDiff > 0 ? 'up' : 'down')} ${Math.abs(kpis.newDiff)}`}</small></div>
    <div><span>Lid → sotuv (90 kun)</span><b>${String(kpis.conversion).replace('.', ',')}%</b><small>70% avans</small></div>
    <div title="Shu oy kassaga tushgan to‘lovlar (avans va qoldiq)"><span>Oy tushumi</span><b>${mln(kpis.monthSales)}</b><small>rejaning ${pct(kpis.monthSales, kpis.monthPlan)}%</small><i class="mini-bar"><i style="width:${Math.min(100, pct(kpis.monthSales, kpis.monthPlan))}%"></i></i></div>
    <button type="button" class="${flt.late ? 'on' : ''}" id="kpi-late"><span>Muddati o‘tgan</span><b class="${kpis.late ? 'text-red' : ''}">${kpis.late}</b><small>${kpis.noNext ? `${kpis.noNext} tasida harakat yo‘q` : 'saralash uchun bosing'}</small></button>
    ${tips.length ? `<button type="button" class="ai-strip" id="ai-tips"><span class="ai-icon">${icons.spark}</span><span>AI agent</span><b>${tips.length}</b><small>${esc(tips[0].kind.toLowerCase())}…</small></button>` : ''}
  </div>

  <div class="crm-filters">
    <button type="button" class="fchip ${flt.mine ? 'on' : ''}" data-f="mine">${ic('user')}Meniki</button>
    <button type="button" class="fchip ${flt.late ? 'on' : ''}" data-f="late">${ic('clock')}Muddati o‘tgan</button>
    <select class="fsel" id="f-manager" aria-label="Mas’ul"><option value="">Barcha menejerlar</option>${managers.map((u) => `<option value="${u.id}" ${String(u.id) === flt.manager ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>
    <select class="fsel" id="f-source" aria-label="Manba"><option value="">Barcha manbalar</option>${data.sources.map((s) => `<option ${s === flt.source ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
    ${filtersOn ? `<button type="button" class="fchip clear" id="f-clear">${ic('x')}Tozalash</button>` : ''}
  </div>

  ${view === 'list' ? listView(leads) : isMobile() ? mobileBoard(leads) : boardView(leads)}`;

  bind(root, ctx);
}

function boardView(leads) {
  return `<div class="kb-wrap"><div class="kb">${data.stages.map((st, i) => {
    const items = leads.filter((l) => l.stage === st.id);
    const total = items.reduce((a, l) => a + l.sum, 0);
    const late = items.filter((l) => l.sla.state === 'late').length;
    const col = STAGE_COLORS[st.id];
    return `<section class="kb-col" data-stage="${st.id}" style="--sc:${col}" aria-label="${esc(st.name)}">
      <header class="kb-head" title="${esc(st.steps)}-qadam · ${esc(st.goal)} · ${esc(st.slaText)}">
        <div class="kb-ribbon"><span>${esc(st.name)}</span></div>
        <div class="kb-meta"><b>${items.length}</b> ta${total ? ` · ${mln(total)}` : ''}${late ? ` · <em>${late} kech</em>` : ''}</div>
      </header>
      ${st.id === 'new' ? `<form class="kb-quick" id="quick-lead" autocomplete="off">
        <input name="name" placeholder="+ Tezkor lid: ism" aria-label="Mijoz ismi" required>
        <div class="kb-quick-more"><input name="phone" placeholder="Telefon" aria-label="Telefon"><input name="item" placeholder="Mebel turi" aria-label="Mebel" required>
        <button class="btn primary sm" type="submit">Qo‘shish</button></div></form>` : ''}
      <div class="kb-list">${items.map((l) => leadCard(l)).join('') || `<div class="kb-empty">${st.id === 'won' ? '70% avans tushgach o‘zi tushadi' : i === 0 ? 'Yangi lid yo‘q' : 'Bu yerga sudrang'}</div>`}</div>
    </section>`;
  }).join('')}</div></div>`;
}

function mobileBoard(leads) {
  if (!mStage || !data.stages.some((s) => s.id === mStage)) mStage = (data.stages.find((s) => leads.some((l) => l.stage === s.id)) || data.stages[0]).id;
  const items = leads.filter((l) => l.stage === mStage);
  const st = stageOf(mStage);
  return `<div class="m-board">
    <div class="stage-tabs" role="tablist" aria-label="Voronka bosqichlari">
      ${data.stages.map((s) => {
        const n = leads.filter((l) => l.stage === s.id).length;
        const late = leads.some((l) => l.stage === s.id && l.sla.state === 'late');
        return `<button type="button" role="tab" class="stab ${s.id === mStage ? 'on' : ''}" style="--sc:${STAGE_COLORS[s.id]}" aria-selected="${s.id === mStage}" data-mstage="${s.id}"><span>${esc(s.name)}</span><b class="${late ? 'late' : ''}">${n}</b></button>`;
      }).join('')}
    </div>
    <div class="m-stage-info" style="--sc:${STAGE_COLORS[mStage]}"><b>${esc(st.name)}</b> · ${st.steps}-qadam · ${esc(st.slaText)}${items.length ? ` · ${mln(items.reduce((a, l) => a + l.sum, 0))}` : ''}</div>
    <div class="m-list">${items.map((l) => leadCard(l, true)).join('') || '<div class="kb-empty">Bu bosqichda lid yo‘q</div>'}</div>
  </div>`;
}

function leadCard(l, mobile = false) {
  const [tl, tc] = TEMP[l.temp] || TEMP.warm;
  let extra = '';
  if (l.stage === 'measure' && l.measure_at) extra = `<span class="lc-chip ${l.measure_confirmed ? 'ok' : 'warn'}">${ic('ruler')}${fmtDT(l.measure_at)}${l.measure_confirmed ? ic('check') : ''}</span>`;
  else if (['offer', 'negotiation'].includes(l.stage)) extra = `<span class="lc-chip">FU ${Math.min(l.followups, 4)}/4</span>`;
  else if (l.stage === 'contract' && l.order_total) { const p = pct(l.order_paid, l.order_total); extra = `<span class="lc-chip ${p >= 70 ? 'ok' : 'warn'}">Avans ${p}%</span>`; }
  else if (l.stage === 'won' && l.order_number) extra = `<span class="lc-chip ok">${esc(l.order_number)} · ishlab chiqarishda</span>`;
  else if (l.attempts) extra = `<span class="lc-chip">${ic('phoneOff')}${l.attempts}× javobsiz</span>`;
  const next = nextStage(l.stage);
  return `<article class="lc ${l.sla.state !== 'ok' ? `sla-${l.sla.state}` : ''}" ${mobile ? '' : 'draggable="true"'} data-lead="${l.id}" tabindex="0" aria-label="${esc(l.name)}, ${esc(l.item)}">
    <div class="lc-top"><b class="lc-name">${esc(l.name)}</b>${l.sum ? `<span class="lc-sum">${mln(l.sum)}</span>` : ''}</div>
    <div class="lc-item">${esc(l.item)}</div>
    <div class="lc-tags"><span class="tag ${tc}">${tl}</span><span class="lc-src" title="${esc(l.source)}">${SRC_ICON[l.source] || '•'} ${esc(l.source)}</span>${l.region ? `<span class="lc-region">${esc(l.region.split(',')[0])}</span>` : ''}</div>
    ${extra}
    <div class="lc-foot">
      ${l.stage === 'won' ? `<span class="lc-task ok">${ic('checkCircle')}Sotuv</span>` : `<span class="lc-task ${l.sla.state}" title="${esc(l.sla.text || l.next_action || '')}">
        ${ic('clock')}${l.next_action ? `${esc(l.next_action.length > 34 ? `${l.next_action.slice(0, 33)}…` : l.next_action)}` : '<em>Harakat yo‘q</em>'}${l.next_action_at ? ` · ${fmtDT(l.next_action_at)}` : ''}</span>`}
      <span class="lc-av" title="Mas’ul: ${esc(l.manager_name || 'belgilanmagan')}">${esc(l.manager_name ? initials(l.manager_name) : '?')}</span>
    </div>
    ${mobile && (l.phone || (next && next.id !== 'won')) ? `<div class="lc-mact">
      ${l.phone ? `<a class="lc-call" href="tel:${esc(l.phone.replace(/[^\d+]/g, ''))}" aria-label="${esc(l.name)} — qo‘ng‘iroq">${ic('phone')}</a>` : ''}
      ${next && next.id !== 'won' ? `<button type="button" class="lc-next" data-next="${l.id}" data-to="${next.id}">Keyingi: ${esc(next.name)} ${ic('arrowRight')}</button>` : ''}
    </div>` : ''}
  </article>`;
}

function listView(leads) {
  const val = (l, k) => (k === 'stage' ? stageIdx(l.stage) : k === 'sum' ? l.sum : k === 'next_action_at' ? (l.next_action_at || '9999') : String(l[k] ?? '').toLowerCase());
  const rows = [...leads].sort((a, b) => (val(a, sort.key) > val(b, sort.key) ? 1 : val(a, sort.key) < val(b, sort.key) ? -1 : 0) * sort.dir);
  const th = (k, l, cls = '') => `<th class="${cls} sortable ${sort.key === k ? 'sorted' : ''}" data-sort="${k}">${l}${sort.key === k ? `<span class="sort-ar">${sort.dir > 0 ? '↑' : '↓'}</span>` : ''}</th>`;
  const ids = new Set(leads.map((l) => l.id));
  for (const id of [...selected]) if (!ids.has(id)) selected.delete(id);
  const allOn = leads.length && leads.every((l) => selected.has(l.id));
  const staff = data.staff.filter((u) => ['sales', 'head', 'project'].includes(u.position) || data.leads.some((l) => l.manager_id === u.id));
  const bulk = selected.size ? `<div class="bulk-bar"><b>${selected.size} ta tanlandi</b>
    <select id="bulk-action" class="fsel" aria-label="Amal"><option value="">Amalni tanlang…</option>
      <optgroup label="Mas’ulni o‘zgartirish">${staff.map((u) => `<option value="assign:${u.id}">${esc(u.name)}</option>`).join('')}</optgroup>
      <optgroup label="Holati"><option value="temp:hot">Issiq</option><option value="temp:warm">Iliq</option><option value="temp:cold">Sovuq</option></optgroup>
      <optgroup label="Yo‘qotilgan deb belgilash">${Object.entries(data.lostReasons).map(([k, v]) => `<option value="lost:${k}">${esc(v)}</option>`).join('')}</optgroup>
    </select><button class="btn primary sm" type="button" id="bulk-go">Bajarish</button><button class="btn sm" type="button" id="bulk-clear">Bekor</button></div>` : '';
  return `${bulk}<section class="card list-card"><div class="table-wrap"><table class="tbl crm-tbl">
    <thead><tr><th class="chk"><input type="checkbox" id="sel-all" aria-label="Hammasini belgilash" ${allOn ? 'checked' : ''}></th>${th('name', 'Lid')}${th('stage', 'Bosqich')}${th('sum', 'Summa', 'num')}${th('manager_name', 'Mas’ul')}${th('next_action_at', 'Keyingi harakat')}${th('source', 'Manba')}${th('created_at', 'Yaratilgan')}</tr></thead>
    <tbody>${rows.map((l) => `<tr data-lead="${l.id}" tabindex="0" class="${l.sla.state !== 'ok' ? `sla-${l.sla.state}` : ''} ${selected.has(l.id) ? 'sel' : ''}">
      <td class="chk"><input type="checkbox" data-sel="${l.id}" aria-label="${esc(l.name)} — belgilash" ${selected.has(l.id) ? 'checked' : ''}></td>
      <td><b>${esc(l.name)}</b><small>${esc(l.item)}${l.phone ? ` · ${esc(l.phone)}` : ''}</small></td>
      <td><span class="st-pill" style="--sc:${STAGE_COLORS[l.stage]}">${esc(stageOf(l.stage).name)}</span></td>
      <td class="num nowrap">${l.sum ? money(l.sum) : '—'}</td>
      <td class="nowrap"><span class="lc-av sm">${esc(l.manager_name ? initials(l.manager_name) : '?')}</span> ${esc(l.manager_name || '—')}</td>
      <td><span class="next-cell ${l.sla.state}">${l.next_action ? esc(l.next_action) : '<em>yo‘q</em>'}</span><small class="${l.sla.state === 'late' ? 'text-red' : ''}">${l.next_action_at ? fmtDT(l.next_action_at) : ''}${l.sla.state === 'late' ? ` · ${esc(l.sla.text)}` : ''}</small></td>
      <td>${SRC_ICON[l.source] || ''} ${esc(l.source)}${l.ad_link_name ? `<small title="Reklama havolasi" class="ic-line">${ic('link')}${esc(l.ad_link_name)}</small>` : ''}</td>
      <td class="nowrap muted">${fmtDT(l.created_at)}</td>
    </tr>`).join('') || '<tr><td colspan="8" class="muted">Lid topilmadi</td></tr>'}</tbody>
  </table></div></section>`;
}

function bind(root, ctx) {
  const search = root.querySelector('#crm-search');
  search.oninput = () => {
    query = search.value;
    const pos = search.selectionStart;
    draw(root, ctx);
    const el = root.querySelector('#crm-search'); el.focus(); el.setSelectionRange(pos, pos);
  };
  root.querySelectorAll('[data-view]').forEach((b) => (b.onclick = () => { view = b.dataset.view; if (view === 'funnel') ctx.refresh(); else draw(root, ctx); }));
  root.querySelector('#crm-export').onclick = (e) => act(e.currentTarget, () => api.download('/crm/export.csv', `lidlar-${new Date().toISOString().slice(0, 10)}.csv`));
  // ommaviy amallar (ro'yxat)
  root.querySelectorAll('[data-sel]').forEach((c) => (c.onchange = () => { c.checked ? selected.add(Number(c.dataset.sel)) : selected.delete(Number(c.dataset.sel)); draw(root, ctx); }));
  root.querySelector('#sel-all')?.addEventListener('change', (e) => { visibleLeads().forEach((l) => (e.target.checked ? selected.add(l.id) : selected.delete(l.id))); draw(root, ctx); });
  root.querySelector('#bulk-clear')?.addEventListener('click', () => { selected.clear(); draw(root, ctx); });
  root.querySelector('#bulk-go')?.addEventListener('click', (e) => {
    const bar = root.querySelector('.bulk-bar');
    const [action, val] = bar.querySelector('#bulk-action').value.split(':');
    if (!action) return toast('Amalni tanlang');
    const body = { ids: [...selected], action };
    if (action === 'assign') body.managerId = val;
    if (action === 'temp') body.temp = val;
    if (action === 'lost') { body.reason = val; if (!window.confirm(`${selected.size} ta lid yo‘qotilgan deb belgilansinmi?`)) return; }
    act(e.currentTarget, async () => { const r = await api.post('/crm/leads/bulk', body); toast(`${r.changed} ta lid o‘zgardi`); selected.clear(); ctx.refresh(); });
  });
  root.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => { flt[b.dataset.f] = !flt[b.dataset.f]; draw(root, ctx); }));
  root.querySelector('#kpi-late').onclick = () => { flt.late = !flt.late; draw(root, ctx); };
  root.querySelector('#f-manager').onchange = (e) => { flt.manager = e.target.value; draw(root, ctx); };
  root.querySelector('#f-source').onchange = (e) => { flt.source = e.target.value; draw(root, ctx); };
  root.querySelector('#f-clear')?.addEventListener('click', () => { Object.assign(flt, { mine: false, late: false, manager: '', source: '' }); draw(root, ctx); });
  root.querySelector('#crm-guide').onclick = () => openGuide();
  root.querySelector('#ai-tips')?.addEventListener('click', () => openTips(ctx));
  root.querySelectorAll('[data-sort]').forEach((th) => (th.onclick = () => { sort = { key: th.dataset.sort, dir: sort.key === th.dataset.sort ? -sort.dir : 1 }; draw(root, ctx); }));

  root.querySelector('#add-lead').onclick = () => openModal({
    title: 'Yangi lid',
    fields: [
      { name: 'name', label: 'Mijoz ismi', required: true, placeholder: 'Masalan, Anvar S.', half: true },
      { name: 'phone', label: 'Telefon', placeholder: '+998 __ ___ __ __', half: true },
      { name: 'item', label: 'Nima buyurtma qilmoqchi', required: true, placeholder: 'Oshxona mebeli, 4 m' },
      { name: 'source', label: 'Manba', type: 'select', options: data.sources, half: true },
      { name: 'temp', label: 'Holati', type: 'select', value: 'warm', options: [{ value: 'hot', label: 'Issiq' }, { value: 'warm', label: 'Iliq' }, { value: 'cold', label: 'Sovuq' }], half: true },
      { name: 'region', label: 'Hudud (ixtiyoriy)', placeholder: 'Andijon sh., Asaka…' },
    ],
    submitText: 'Qo‘shish',
    onSubmit: async (v) => {
      const l = await api.post('/crm/leads', v);
      toast(`${v.name} qo‘shildi — 10 daqiqa ichida qo‘ng‘iroq qiling`);
      await ctx.refresh();
      openLead(l.id, ctx);
    },
  });
  const qf = root.querySelector('#quick-lead');
  if (qf) {
    qf.name.onfocus = () => qf.classList.add('open');
    qf.onsubmit = (e) => {
      e.preventDefault();
      act(qf.querySelector('[type=submit]'), async () => {
        await api.post('/crm/leads', { name: qf.name.value, phone: qf.phone.value, item: qf.item.value, source: 'Qo‘ng‘iroq' });
        toast(`${qf.name.value} qo‘shildi`);
        ctx.refresh();
      });
    };
  }

  root.querySelectorAll('[data-mstage]').forEach((b) => (b.onclick = () => { mStage = b.dataset.mstage; draw(root, ctx); }));
  root.querySelector('.stab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  root.querySelectorAll('[data-next]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); moveTo(Number(b.dataset.next), b.dataset.to, ctx, b); }));

  root.querySelectorAll('[data-lead]').forEach((el) => {
    el.addEventListener('click', (e) => { if (!e.target.closest('button,a,input,.chk')) openLead(Number(el.dataset.lead), ctx); });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') openLead(Number(el.dataset.lead), ctx); });
    if (el.classList.contains('lc') && el.draggable) {
      el.addEventListener('dragstart', (e) => { el.classList.add('dragging'); e.dataTransfer.setData('text/plain', el.dataset.lead); root.querySelector('.kb')?.classList.add('dragging-on'); });
      el.addEventListener('dragend', () => { el.classList.remove('dragging'); root.querySelector('.kb')?.classList.remove('dragging-on'); });
    }
  });
  root.querySelectorAll('.kb-col').forEach((col) => {
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drag-over'); });
    col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('drag-over'); });
    col.addEventListener('drop', (e) => {
      e.preventDefault(); col.classList.remove('drag-over');
      const id = Number(e.dataTransfer.getData('text/plain'));
      const lead = data.leads.find((l) => l.id === id);
      if (lead && lead.stage !== col.dataset.stage) moveTo(id, col.dataset.stage, ctx);
    });
  });
}

/** Bosqichga o'tkazish; kerakli maydon yetishmasa — lid kartasi o'sha maydonlar bilan ochiladi */
async function moveTo(id, stage, ctx, btn = null) {
  const lead = data.leads.find((l) => l.id === id);
  if (btn) btn.disabled = true;
  try {
    await api.patch(`/crm/leads/${id}`, { stage });
    toast(`${lead?.name || 'Lid'} → «${stageOf(stage).name}»${stage === 'contract' ? '. Buyurtma ochildi — 70% avans kutilmoqda' : ''}`);
    await ctx.refresh();
  } catch (e) {
    toast(e.message || 'Xatolik');
    if (stage !== 'won') openLead(id, ctx, { want: stage, msg: e.message });
  } finally { if (btn) btn.disabled = false; }
}

// =====================================================================================
// Lid kartasi — Bitrix24 uslubi: tepada bosqich strelkalari, chapda maydonlar, o'ngda lenta
// =====================================================================================
function ensureCardDialog() {
  let dlg = document.getElementById('leadcard');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'leadcard'; dlg.className = 'xcard';
    document.body.appendChild(dlg);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  }
  return dlg;
}

function openLead(id, ctx, hint = null) {
  const dlg = ensureCardDialog();
  let composer = hint ? 'fields' : 'contact';
  const render = async () => {
    const r = await api.get(`/crm/leads/${id}`);
    const top = dlg.querySelector('.xc-feed')?.scrollTop || 0;
    const leftTop = dlg.querySelector('.xc-left')?.scrollTop || 0;
    dlg.innerHTML = cardHtml(r, hint, composer);
    bindCard(dlg, r, ctx, hint, { setComposer: (c) => { composer = c; render(); }, after: async (msg) => { if (msg) toast(msg); hint = null; await ctx.refresh(); if (dlg.open) await render(); } });
    if (dlg.querySelector('.xc-feed')) dlg.querySelector('.xc-feed').scrollTop = top;
    if (dlg.querySelector('.xc-left')) dlg.querySelector('.xc-left').scrollTop = leftTop;
  };
  card = { id, rerender: render };
  dlg.innerHTML = '<div class="xc-loading">Yuklanmoqda…</div>';
  if (!dlg.open) dlg.showModal();
  render().catch((e) => { dlg.innerHTML = `<div class="xc-loading text-red">${esc(e.message)}</div>`; });
}

function cardHtml(r, hint, composer) {
  const l = r.lead;
  const st = stageOf(l.stage);
  const idx = stageIdx(l.stage);
  const o = r.order;
  const lost = l.stage === 'lost';
  const won = l.stage === 'won';
  const staffOpt = (sel, pos) => `<option value="">— belgilanmagan —</option>${data.staff.filter((u) => !pos || pos.includes(u.position) || u.id === sel)
    .map((u) => `<option value="${u.id}" ${u.id === sel ? 'selected' : ''}>${esc(u.name)}${u.positionName ? ` · ${esc(u.positionName)}` : ''}</option>`).join('')}`;
  const need70 = o ? Math.max(0, Math.round(o.total * data.advanceShare) - o.paid) : 0;
  const tipsFor = data.playbook.filter((p) => p.stages.includes(l.stage));
  const [tl, tc] = TEMP[l.temp] || TEMP.warm;

  return `<div class="xc">
  <header class="xc-head">
    <div class="xc-title">
      <h2>${esc(l.name)}</h2>
      <div class="xc-meta"><span class="tag ${tc}">${tl}</span><span>${SRC_ICON[l.source] || ''} ${esc(l.source)}</span>${l.ad_link_name ? `<span title="Reklama havolasi">${ic('link')}${esc(l.ad_link_name)}</span>` : l.campaign_name ? `<span title="Kampaniya">${ic('megaphone')}${esc(l.campaign_name)}</span>` : ''}
        ${l.phone ? `<a href="tel:${esc(l.phone.replace(/\s/g, ''))}">${ic('phone')}${esc(l.phone)}</a>` : ''}
        ${r.conversation ? `<a href="#/yozishmalar?c=${r.conversation.id}" data-close-card>${ic('message')}Yozishma</a>` : ''}
        <span class="muted">#${l.id} · ${fmtDT(l.created_at)}</span></div>
    </div>
    <div class="xc-sum"><small>Summa</small><b>${l.sum ? `${money(l.sum)} so‘m` : '—'}</b></div>
    <button type="button" class="round-btn" data-close-card aria-label="Yopish">${ic('x')}</button>
  </header>

  ${lost ? `<div class="xc-lost">Yo‘qotilgan: <b>${esc(data.lostReasons[l.lost_reason] || 'sabab yo‘q')}</b>${l.lost_note ? ` — ${esc(l.lost_note)}` : ''}<button class="btn sm" type="button" id="xc-reopen">Qayta ochish</button></div>`
    : `<nav class="chevrons" aria-label="Bosqichlar">${data.stages.map((s, i) => `<button type="button" class="chv ${i < idx ? 'done' : i === idx ? 'cur' : ''}" style="--sc:${STAGE_COLORS[s.id]}" ${won || s.id === 'won' ? 'disabled' : ''} data-chv="${s.id}" title="${esc(s.steps)}-qadam · ${esc(s.slaText)}"><span>${esc(s.name)}</span></button>`).join('')}</nav>`}
  ${!lost && !won ? `<div class="xc-quick">
    ${l.phone ? `<a class="btn primary" href="tel:${esc(l.phone.replace(/[^\d+]/g, ''))}">${ic('phone')}<span>Qo‘ng‘iroq</span></a>` : ''}
    ${r.conversation ? `<a class="btn" href="#/yozishmalar?c=${r.conversation.id}" data-close-card>${ic('message')}<span>Yozishma</span></a>` : ''}
    ${nextStage(l.stage) && nextStage(l.stage).id !== 'won' ? `<button class="btn" type="button" data-quick-adv>${ic('arrowRight')}<span>${esc(nextStage(l.stage).name)}</span></button>` : ''}
  </div>` : ''}
  ${hint?.msg ? `<div class="xc-alert">${ic('alert')}<span>${esc(hint.msg)} — chapdagi maydonlarni to‘ldirib «Saqlash»ni bosing.</span></div>` : ''}

  <div class="xc-body">
    <aside class="xc-left">
      ${!lost && !won ? `<section class="xc-sec next-box ${l.sla.state}">
        <div class="xc-sec-h"><b>Keyingi harakat</b>${l.sla.text && l.sla.state !== 'ok' ? `<span class="wait-pill ${l.sla.state}">${ic('clock')}${esc(l.sla.text)}</span>` : ''}</div>
        <form id="xc-next" class="xc-form">
          <label class="field">Harakat<input name="next_action" value="${esc(l.next_action || '')}" placeholder="Masalan: o‘lchov sanasini kelishish" required></label>
          <div class="grid-2"><label class="field">Muddat<input type="datetime-local" name="next_action_at" value="${toLocalInput(l.next_action_at)}" required></label>
          <label class="field">Mas’ul<select name="manager_id">${staffOpt(l.manager_id, ['sales', 'head', 'project'])}</select></label></div>
          <div class="xc-actions"><button class="btn primary sm" type="submit">Saqlash</button></div>
        </form>
      </section>` : ''}

      <form id="xc-info" class="xc-form">
        <div class="xc-info-h"><b>Lid ma’lumotlari</b><small class="muted">mijoz, o‘lchov, dizayn, izoh</small></div>
        <section class="xc-sec"><div class="xc-sec-h"><b>Mijoz va ehtiyoj</b></div>
          <div class="grid-2"><label class="field">Ism<input name="name" value="${esc(l.name)}" required></label>
          <label class="field">Telefon<input name="phone" value="${esc(l.phone || '')}" placeholder="+998"></label></div>
          <label class="field">Buyurtma (mebel turi)<input name="item" value="${esc(l.item)}" required></label>
          <div class="grid-2"><label class="field">Hudud / manzil<input name="region" value="${esc(l.region || '')}" placeholder="Andijon sh., Asaka…"></label>
          <label class="field">Byudjet (so‘m)<input name="budget" type="number" min="0" value="${l.budget || ''}"></label></div>
          <div class="grid-2"><label class="field">Mebel kerak muddat<input name="wanted_by" type="date" value="${toDateInput(l.wanted_by)}"></label>
          <label class="field">Tayyorlik<select name="readiness"><option value="">—</option>${Object.entries(data.readiness).map(([k, v]) => `<option value="${k}" ${l.readiness === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label></div>
          <div class="grid-2"><label class="field">Holati<select name="temp">${Object.entries(TEMP).map(([k, [v]]) => `<option value="${k}" ${l.temp === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
          <label class="field">Manba<select name="source">${data.sources.map((s) => `<option ${l.source === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label></div>
        </section>
        <section class="xc-sec ${idx < 1 && !lost ? 'dim' : ''}"><div class="xc-sec-h"><b>${ic('ruler')}O‘lchov</b>${l.measure_confirmed ? '<span class="chip-sm ok">tasdiqlangan</span>' : ''}</div>
          <div class="grid-2"><label class="field">Sana va vaqt<input type="datetime-local" name="measure_at" value="${toLocalInput(l.measure_at)}"></label>
          <label class="field">O‘lchovchi<select name="measurer_id">${staffOpt(l.measurer_id, ['measurer', 'project'])}</select></label></div>
          <label class="field">Manzil<input name="measure_address" value="${esc(l.measure_address || '')}" placeholder="Ko‘cha, uy, mo‘ljal"></label>
          <label class="check-row"><input type="checkbox" name="measure_confirmed" ${l.measure_confirmed ? 'checked' : ''}> Mijoz vaqtni tasdiqladi (1 kun oldin)</label>
          <label class="field">Natija va fayllar<textarea name="measure_files" rows="2" placeholder="O‘lchamlar, foto/video havolasi, xona holati">${esc(l.measure_files || '')}</textarea></label>
        </section>
        <section class="xc-sec ${idx < 3 && !lost ? 'dim' : ''}"><div class="xc-sec-h"><b>${ic('palette')}Dizayn va taklif</b></div>
          <div class="grid-2"><label class="field">Dizayner<select name="designer_id">${staffOpt(l.designer_id, ['designer', 'constructor'])}</select></label>
          <label class="field">Taklif / shartnoma summasi<input name="sum" type="number" min="0" value="${l.sum || ''}"></label></div>
        </section>
        <section class="xc-sec"><label class="field">Izoh<textarea name="note" rows="2">${esc(l.note || '')}</textarea></label></section>
        <div class="xc-save"><button class="btn primary" type="submit">Saqlash${hint?.want ? ` va «${esc(stageOf(hint.want).name)}»ga o‘tkazish` : ''}</button></div>
      </form>

      ${o ? `<section class="xc-sec xc-pay-sec"><div class="xc-sec-h"><b>${ic('contract')}Shartnoma ${esc(o.number)}</b><span class="muted">${esc(o.stageName)}</span></div>
        <div class="pay-box">
          <div class="row"><span>Summa</span><b>${money(o.total)} so‘m</b></div>
          <div class="row"><span>To‘langan</span><b>${money(o.paid)} (${pct(o.paid, o.total)}%)</b></div>
          <div class="bar70"><i style="width:${Math.min(100, pct(o.paid, o.total))}%"></i><span class="m70"></span></div>
          <small class="muted">${o.advanceOk ? '70% avans tushgan — ishlab chiqarishda' : `70% gacha ${money(need70)} so‘m yetishmaydi`}</small>
        </div>
        ${o.rest > 0 ? `<form id="xc-pay" class="xc-form"><div class="grid-2"><label class="field">Summa<input name="amount" type="number" min="1" value="${need70 || o.rest}" required></label>
          <label class="field">Turi<select name="method"><option value="karta">Karta</option><option value="naqd">Naqd</option></select></label></div>
          <div class="xc-actions"><button class="btn primary sm" type="submit">${o.advanceOk ? 'To‘lov qabul qilish' : 'Avans qabul qilish'}</button></div></form>` : ''}
      </section>` : ''}

      ${!lost && !won ? `<section class="xc-sec xc-danger"><button class="btn sm danger" type="button" id="xc-lost">Lid yo‘qotildi…</button></section>` : ''}
    </aside>

    <main class="xc-right">
      ${!lost ? `<section class="xc-stagecard" style="--sc:${STAGE_COLORS[l.stage]}">
        <div><b>${st.steps}-qadam · ${esc(st.name)}</b><span>Mas’ul: ${esc((st.owners || []).join(' + '))} · ${esc(st.slaText || '')}</span></div>
        <p>${esc(st.todo || '')}</p>
        ${tipsFor.length ? `<details><summary>Real holatlar (${tipsFor.length})</summary><ul class="playbook">${tipsFor.map((p) => `<li><b>${esc(p.when)}</b> → ${esc(p.then)}</li>`).join('')}</ul></details>` : ''}
        ${!won && nextStage(l.stage) && nextStage(l.stage).id !== 'won' ? `<button class="btn primary sm" type="button" id="xc-advance">Keyingi bosqich: ${esc(nextStage(l.stage).name)} ${ic('arrowRight')}</button>` : ''}
        ${l.stage === 'contract' ? '<small class="muted">70% avans kiritilganda lid o‘zi «Sotuv» bo‘ladi.</small>' : ''}
      </section>` : ''}

      ${!lost && !won ? `<section class="composer">
        <div class="comp-tabs" role="tablist">${[['contact', 'phone', 'Aloqa natijasi'], ['note', 'note', 'Izoh'], ['task', 'task', 'Vazifa'], ...(r.conversation ? [['chat', 'message', 'Yozish']] : [])]
          .map(([k, i, lbl]) => `<button type="button" role="tab" class="${composer === k ? 'on' : ''}" data-comp="${k}">${ic(i)}${lbl}</button>`).join('')}</div>
        ${composer === 'contact' ? `<div class="comp-body">
          <div class="outcomes">
            <button type="button" class="oc" data-oc="talked">${ic('checkCircle')}Gaplashildi</button>
            <button type="button" class="oc" data-oc="no_answer">${ic('phoneOff')}Ko‘tarmadi${l.attempts ? ` (${l.attempts})` : ''}</button>
            <button type="button" class="oc" data-oc="message">${ic('mail')}Xabar yuborildi</button>
            <button type="button" class="oc" data-oc="meeting">${ic('meet')}Uchrashuv</button>
            <button type="button" class="oc" data-oc="postponed">${ic('pause')}Keyinga qoldirildi</button>
          </div>
          <form id="xc-oc" class="xc-form" hidden>
            <input type="hidden" name="outcome">
            <div class="postpone-row" hidden>Remont tayyor emas — qachon qayta bog‘lanamiz? ${data.postponeDays.map((d, i) => `<label class="chip-radio"><input type="radio" name="postponeDays" value="${d}" ${i === 0 ? 'checked' : ''}> ${d} kun</label>`).join('')}</div>
            <label class="field">Nima kelishildi?<textarea name="text" rows="2" placeholder="E’tiroz bo‘lsa — qanday javob berildi?"></textarea></label>
            <div class="grid-2 oc-next"><label class="field">Keyingi harakat<input name="nextAction" placeholder="bo‘sh — jarayon bo‘yicha avtomatik"></label>
            <label class="field">Muddat<input type="datetime-local" name="nextActionAt"></label></div>
            <div class="xc-actions"><button class="btn" type="button" id="xc-oc-cancel">Bekor</button><button class="btn primary sm" type="submit">Qayd qilish</button></div>
          </form></div>` : ''}
        ${composer === 'note' ? `<form id="xc-note" class="comp-body xc-form"><textarea name="text" rows="3" placeholder="Izoh yozing… (mijoz bilan nima gaplashildi, muhim tafsilotlar)" required></textarea>
          <div class="xc-actions"><button class="btn primary sm" type="submit">Izohni saqlash</button></div></form>` : ''}
        ${composer === 'task' ? `<form id="xc-task" class="comp-body xc-form">
          <label class="field">Vazifa<input name="title" required placeholder="Masalan: katalogni yuborish"></label>
          <div class="grid-2"><label class="field">Mas’ul<select name="assigneeId">${staffOpt(l.manager_id || me.id)}</select></label>
          <label class="field">Muddat<input type="datetime-local" name="dueAt" value="${toLocalInput(new Date(Date.now() + 3 * 3600_000).toISOString())}" required></label></div>
          <div class="xc-actions"><button class="btn primary sm" type="submit">Vazifa berish</button></div></form>` : ''}
        ${composer === 'chat' ? `<form id="xc-chat" class="comp-body xc-form"><textarea name="text" rows="3" placeholder="${esc(r.conversation.channel)} orqali mijozga yozing…" required></textarea>
          <div class="xc-actions"><a class="btn sm" href="#/yozishmalar" data-close-card>Butun yozishma ${ic('arrowRight')}</a><button class="btn primary sm" type="submit">Yuborish</button></div></form>` : ''}
      </section>` : ''}

      <section class="xc-feed" aria-label="Lenta">
        ${r.tasks.filter((t) => !t.done).length ? `<div class="feed-group"><div class="feed-h">Rejalashtirilgan</div>${r.tasks.filter((t) => !t.done).map((t) => `
          <div class="feed-item task ${new Date(t.due_at) < new Date() ? 'late' : ''}"><span class="fi-ic">${ic('task')}</span><div><b>${esc(t.title)}</b><small>${esc(t.assignee_name || 'mas’ul yo‘q')} · ${fmtDT(t.due_at)}</small></div></div>`).join('')}</div>` : ''}
        <div class="feed-group"><div class="feed-h">Tarix</div>
        ${r.activities.map((a) => `<div class="feed-item k-${esc(a.kind)} ${a.outcome ? `o-${esc(a.outcome)}` : ''}">
          <span class="fi-ic">${ic(a.kind === 'stage' ? 'stage' : a.kind === 'note' ? 'note' : { no_answer: 'phoneOff', talked: 'phone', message: 'mail', meeting: 'meet', postponed: 'pause' }[a.outcome] || (a.kind === 'payment' ? 'contract' : 'sparkles'))}</span>
          <div><b>${esc(a.user_name || (a.kind === 'system' ? 'Tizim' : 'AI agent'))}</b>${a.outcome && data.outcomes[a.outcome] ? ` <span class="tl-oc">${esc(data.outcomes[a.outcome])}</span>` : ''}<time>${fmtDT(a.created_at)}</time>
          ${a.text ? `<p>${esc(a.text)}</p>` : ''}</div></div>`).join('') || '<p class="muted">Hali yozuv yo‘q</p>'}
        ${r.tasks.filter((t) => t.done).map((t) => `<div class="feed-item done"><span class="fi-ic">${ic('check')}</span><div><b>${esc(t.title)}</b><small>${esc(t.assignee_name || '')} · bajarildi</small></div></div>`).join('')}
        </div>
      </section>
    </main>
  </div></div>`;
}

function bindCard(dlg, r, ctx, hint, { setComposer, after }) {
  const l = r.lead;
  dlg.querySelectorAll('[data-close-card]').forEach((b) => b.addEventListener('click', () => dlg.close()));
  dlg.querySelectorAll('[data-comp]').forEach((b) => (b.onclick = () => setComposer(b.dataset.comp)));
  dlg.querySelector('#xc-reopen')?.addEventListener('click', (e) => act(e.currentTarget, async () => { await api.patch(`/crm/leads/${l.id}`, { stage: 'contacted' }); await after('Lid qayta ochildi'); }));

  const info = dlg.querySelector('#xc-info');
  const collect = () => {
    const f = info.elements;
    return {
      name: f.name.value, phone: f.phone.value, item: f.item.value, region: f.region.value, budget: f.budget.value || null,
      wanted_by: f.wanted_by.value || null, readiness: f.readiness.value || undefined, temp: f.temp.value, source: f.source.value, note: f.note.value,
      measure_at: fromLocalInput(f.measure_at.value), measurer_id: f.measurer_id.value || null, measure_address: f.measure_address.value,
      measure_confirmed: f.measure_confirmed.checked, measure_files: f.measure_files.value, designer_id: f.designer_id.value || null, sum: f.sum.value || 0,
    };
  };
  // bosqich strelkalari (Bitrix24): bosilgan bosqichga o'tish, kerakli maydonlar tekshiriladi
  dlg.querySelectorAll('[data-chv]').forEach((b) => (b.onclick = () => act(b, async () => {
    const s = b.dataset.chv;
    if (s === l.stage) return;
    try { await api.patch(`/crm/leads/${l.id}`, { ...collect(), stage: s }); await after(`«${stageOf(s).name}» bosqichiga o‘tkazildi`); }
    catch (err) { toast(err.message); hint = { want: s, msg: err.message }; openLead(l.id, ctx, hint); }
  })));
  dlg.querySelector('[data-quick-adv]')?.addEventListener('click', () => dlg.querySelector('#xc-advance')?.click());
  dlg.querySelector('#xc-advance')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    const n = nextStage(l.stage);
    try { await api.patch(`/crm/leads/${l.id}`, { ...collect(), stage: n.id }); await after(`«${n.name}» bosqichiga o‘tkazildi`); }
    catch (err) { toast(err.message); openLead(l.id, ctx, { want: n.id, msg: err.message }); }
  }));
  info.onsubmit = (e) => {
    e.preventDefault();
    act(info.querySelector('[type=submit]'), async () => {
      const body = collect();
      if (hint?.want) body.stage = hint.want;
      try { await api.patch(`/crm/leads/${l.id}`, body); await after(body.stage ? `Saqlandi va «${stageOf(body.stage).name}»ga o‘tkazildi` : 'Saqlandi'); }
      catch (err) { if (!body.stage) throw err; delete body.stage; await api.patch(`/crm/leads/${l.id}`, body); toast(`Saqlandi. ${err.message}`); await ctx.refresh(); }
    });
  };
  const nf = dlg.querySelector('#xc-next');
  if (nf) nf.onsubmit = (e) => { e.preventDefault(); act(nf.querySelector('[type=submit]'), async () => {
    await api.patch(`/crm/leads/${l.id}`, { manager_id: nf.manager_id.value || null, next_action: nf.next_action.value, next_action_at: fromLocalInput(nf.next_action_at.value) });
    await after('Keyingi harakat saqlandi');
  }); };

  const of = dlg.querySelector('#xc-oc');
  dlg.querySelectorAll('[data-oc]').forEach((b) => (b.onclick = () => {
    const oc = b.dataset.oc;
    if (oc === 'no_answer') return act(b, async () => { const x = await api.post(`/crm/leads/${l.id}/contact`, { outcome: 'no_answer' }); await after(`Qayd qilindi. Keyingi: ${x.next_action} (${fmtDT(x.next_action_at)})`); });
    dlg.querySelectorAll('[data-oc]').forEach((x) => x.classList.toggle('on', x === b));
    of.hidden = false; of.outcome.value = oc;
    of.querySelector('.postpone-row').hidden = oc !== 'postponed';
    of.querySelector('.oc-next').hidden = oc === 'postponed';
    of.text.focus();
  }));
  if (of) {
    dlg.querySelector('#xc-oc-cancel').onclick = () => { of.hidden = true; dlg.querySelectorAll('[data-oc]').forEach((x) => x.classList.remove('on')); };
    of.onsubmit = (e) => { e.preventDefault(); act(of.querySelector('[type=submit]'), async () => {
      const body = { outcome: of.outcome.value, text: of.text.value };
      if (body.outcome === 'postponed') body.postponeDays = Number(of.querySelector('[name=postponeDays]:checked')?.value || 30);
      if (of.nextAction.value.trim() && of.nextActionAt.value) { body.nextAction = of.nextAction.value; body.nextActionAt = fromLocalInput(of.nextActionAt.value); }
      const x = await api.post(`/crm/leads/${l.id}/contact`, body);
      await after(`Qayd qilindi. Keyingi: ${x.next_action || '—'}`);
    }); };
  }
  const note = dlg.querySelector('#xc-note');
  if (note) note.onsubmit = (e) => { e.preventDefault(); act(note.querySelector('[type=submit]'), async () => {
    await api.post(`/crm/leads/${l.id}/contact`, { outcome: 'note', text: note.text.value }); await after('Izoh saqlandi');
  }); };
  const tf = dlg.querySelector('#xc-task');
  if (tf) tf.onsubmit = (e) => { e.preventDefault(); act(tf.querySelector('[type=submit]'), async () => {
    await api.post('/coord/tasks', { title: `${tf.title.value} — ${l.name}`, leadId: l.id, assigneeId: tf.assigneeId.value ? Number(tf.assigneeId.value) : null, dueAt: fromLocalInput(tf.dueAt.value), hours: 1 });
    await after('Vazifa berildi');
  }); };
  const cf = dlg.querySelector('#xc-chat');
  if (cf) cf.onsubmit = (e) => { e.preventDefault(); act(cf.querySelector('[type=submit]'), async () => {
    await api.post(`/inbox/${r.conversation.id}/messages`, { text: cf.text.value }); await after('Xabar yuborildi');
  }); };
  const pf = dlg.querySelector('#xc-pay');
  if (pf) pf.onsubmit = (e) => { e.preventDefault(); act(pf.querySelector('[type=submit]'), async () => {
    const x = await api.post(`/crm/leads/${l.id}/payment`, { amount: Number(pf.amount.value), method: pf.method.value });
    await after(x.stage === 'won' ? '70% avans tushdi — sotuv amalga oshdi, buyurtma ishlab chiqarishga topshirildi' : 'To‘lov qabul qilindi');
  }); };
  dlg.querySelector('#xc-lost')?.addEventListener('click', () => openModal({
    title: `${l.name} — yo‘qotildi`,
    fields: [
      { name: 'lostReason', label: 'Sabab', type: 'select', options: Object.entries(data.lostReasons).map(([value, label]) => ({ value, label })) },
      { name: 'lostNote', label: 'Izoh (nima bo‘ldi, keyin nima qilish mumkin)', type: 'textarea' },
    ],
    submitText: 'Yopish',
    onSubmit: async (v) => { await api.patch(`/crm/leads/${l.id}`, { stage: 'lost', ...v }); await after('Lid yo‘qotilganlar ro‘yxatiga o‘tdi'); },
  }));
}

// =====================================================================================
// AI tavsiyalari, jarayon qo'llanmasi, yo'qotilgan lidlar
// =====================================================================================
function openTips(ctx) {
  openDrawer({
    title: `AI agent tavsiyalari (${tips.length})`,
    render: (el, dr) => {
      el.innerHTML = `<div class="tips">${tips.map((t) => `<div class="tip">
        <span class="eyebrow" style="color:${tone(t.tone)}">${esc(t.kind)}</span><p>${esc(t.text)}</p>
        <div class="row"><button class="btn primary sm" data-tip="${t.id}">${esc(t.action_label)}</button><button class="btn sm" data-later="${t.id}">Keyinroq</button></div>
      </div>`).join('') || '<p class="muted">Tavsiya qolmadi</p>'}</div>`;
      el.querySelectorAll('[data-tip]').forEach((b) => (b.onclick = () => act(b, async () => {
        const x = await api.post(`/agent/suggestions/${b.dataset.tip}/execute`); toast(x.message);
        tips = tips.filter((t) => t.id !== Number(b.dataset.tip)); await ctx.refresh(); dr.rerender();
      })));
      el.querySelectorAll('[data-later]').forEach((b) => (b.onclick = () => act(b, async () => {
        await api.post(`/agent/suggestions/${b.dataset.later}/dismiss`);
        tips = tips.filter((t) => t.id !== Number(b.dataset.later)); await ctx.refresh(); dr.rerender();
      })));
    },
  });
}

function openGuide() {
  openDrawer({
    title: 'Sotuv jarayoni — lid dan 70% avansgacha',
    render: (el) => {
      const byPhase = {};
      data.stages.forEach((s) => (byPhase[s.phase] ||= []).push(s));
      el.innerHTML = `
      <p class="muted" style="margin-top:0">Har bir lid nazoratda: kartada <b>mas’ul + keyingi harakat + aniq muddat</b> bo‘lishi shart. AI agent muddati o‘tganlarni kuzatadi.</p>
      ${Object.entries(byPhase).map(([ph, list]) => `
        <section class="lp-sec"><h3>${ph}. ${esc(data.phases[ph])}</h3>
          <ol class="guide-list">${list.map((s) => `<li style="--sc:${STAGE_COLORS[s.id]}"><div><span class="st-pill" style="--sc:${STAGE_COLORS[s.id]}">${esc(s.name)}</span> <span class="muted">· ${s.steps}-qadam · ${esc(s.slaText)}</span></div>
            <p>${esc(s.todo)}</p><small>Mas’ul: ${esc(s.owners.join(' + '))}</small></li>`).join('')}</ol>
        </section>`).join('')}
      <section class="lp-sec"><h3>Real holatlar va muqobil yo‘llar</h3>
        <ul class="playbook">${data.playbook.map((p) => `<li><b>${esc(p.when)}</b> → ${esc(p.then)}</li>`).join('')}</ul></section>
      <section class="lp-sec"><h3>Yo‘qotilgan lid sabablari</h3>
        <ol class="guide-reasons">${Object.values(data.lostReasons).map((x) => `<li>${esc(x)}</li>`).join('')}</ol></section>
      <section class="lp-sec"><h3>Muddatlar</h3>
        <ul class="playbook"><li><b>Yangi lid</b> → 10 daqiqa ichida qo‘ng‘iroq</li><li><b>O‘lchov</b> → 1 kun oldin mijozga tasdiqlash</li>
        <li><b>Taklifdan keyin</b> → follow-up ${data.followupDays.join('/')} kun</li><li><b>Shartnoma</b> → 70% avans 1–2 kunda</li>
        <li><b>Ko‘tarmasa</b> → 3–4 urinish + xabar</li><li><b>Remont tayyor emas</b> → ${data.postponeDays.join('/')} kundan keyin aloqa</li></ul></section>`;
    },
  });
}

function openLost() {
  openDrawer({
    title: 'Yo‘qotilgan lidlar (90 kun)',
    render: async (el) => {
      const x = await api.get('/crm/lost');
      const max = Math.max(1, ...x.reasons.map((y) => y.count));
      el.innerHTML = `
      <section class="lp-sec"><h3>Sabablar</h3>
        <div class="hbars">${x.reasons.map((y) => `<div class="hbar"><span class="hl">${esc(y.name)}</span><span class="ht"><i style="width:${(y.count / max) * 100}%;background:var(--c-expense)"></i></span><span class="hv">${y.count}</span></div>`).join('') || '<p class="muted">Yo‘q</p>'}</div>
      </section>
      <section class="lp-sec"><h3>So‘nggi yo‘qotilganlar</h3>
        <ul class="lp-tasks">${x.leads.map((y) => `<li><span>${ic('x')}</span><div><a href="#" data-open-lost="${y.id}">${esc(y.name)}</a> — ${esc(y.item)}<small>${esc(data.lostReasons[y.lost_reason] || 'sabab yo‘q')}${y.lost_note ? ` · ${esc(y.lost_note)}` : ''} · ${fmtDT(y.updated_at)}</small></div></li>`).join('')}</ul>
      </section>`;
      el.querySelectorAll('[data-open-lost]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); document.querySelector('dialog.drawer')?.close(); openLead(Number(a.dataset.openLost), lastCtx); }));
    },
  });
}
