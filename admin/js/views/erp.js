import { api } from '../api.js';
import { esc, money, mln, pct, icons, tone, toast, openModal, act, openDrawer, toLocalInput, fromLocalInput, fmtDT, ic } from '../ui.js';
import { tBoard, tList, tCard, bindBoard } from '../trello.js';

let ordFilter = 'prod';
let drawer = null;
let drawerOrder = null;

export const erpMeta = { label: 'ERP', sub: ['Ishlab chiqarish', 'Avans kutilmoqda', 'Barcha buyurtmalar', 'Kassa harakatlari', 'Ombor va xaridlar'], current: () => (erpView === 'cash' ? 3 : erpView === 'stock' ? 4 : ['prod', 'advance', 'all'].indexOf(ordFilter)) };
let erpView = 'main';
let ordView = localStorage.getItem('erp:ordView') || 'board'; // board (Trello) | table

const fmtDate = (iso) => new Date(iso).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });

export async function renderErp(root, ctx) {
  const sub = sessionStorage.getItem('sub:erp');
  if (sub !== null) {
    sessionStorage.removeItem('sub:erp');
    const i = Number(sub);
    if (i <= 2) { erpView = 'main'; ordFilter = ['prod', 'advance', 'all'][i]; } else erpView = i === 3 ? 'cash' : 'stock';
  }
  if (erpView === 'cash') return renderCash(root, ctx);
  if (erpView === 'stock') return renderStock(root, ctx);
  const [d, tips] = await Promise.all([api.get('/erp/overview'), api.get('/agent/suggestions?scope=erp')]);
  const inProd = d.orders.filter((o) => o.stage !== 'closed' && o.advanceOk);
  const waitingAdv = d.orders.filter((o) => o.stage === 'accepted' && !o.advanceOk);
  const shown = ordFilter === 'prod' ? inProd : ordFilter === 'advance' ? waitingAdv : d.orders;
  const lateN = inProd.filter((o) => o.stageLate).length;
  const { cash, month, debt } = d;
  const isOwner = ctx.me.permissions.includes('purchases.approve');
  const topCats = month.byCat.slice(0, 2).map((c) => `${d.categories[c.category] || c.category} ${pct(c.s, month.expense)}%`).join(' · ');
  const pending = d.purchases.filter((p) => p.status === 'pending');
  const recent = d.purchases.filter((p) => p.status !== 'pending').slice(0, 1);

  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head">
    <div><h1>Moliya va ombor</h1><p>${new Date().toLocaleDateString('ru-RU', { month: '2-digit', year: 'numeric' })} · hisob-kitob, buyurtmalar va material qoldig‘i</p></div>
    <div class="actions">
      ${erpTabs()}
      <button class="btn" id="export">${icons.download} Excel’ga eksport</button>
      <button class="btn" id="expense">− Chiqim</button>
      <button class="btn primary" id="income">+ Kirim</button>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi dark"><span>Kassa qoldig‘i</span><strong>${money(cash.naqd + cash.karta)}</strong><small>Naqd ${mln(cash.naqd)} · Karta ${mln(cash.karta)}</small></div>
    <div class="kpi"><span>Mijozlar qarzi</span><strong>${mln(debt.total)}</strong><small class="${debt.overdueCount ? 'text-red' : ''}">${debt.overdueCount ? `${debt.overdueCount} ta to‘lov muddati o‘tgan` : 'Muddati o‘tgan qarz yo‘q'}</small></div>
    <div class="kpi"><span>Bu oy natija (kirim − chiqim)</span><strong>${mln(month.profit)}</strong><small class="${month.profit < 0 ? 'text-red' : ''}">Kirim ${mln(month.income)}</small></div>
    <div class="kpi"><span>Xarajatlar (oy)</span><strong>${mln(month.expense)}</strong><small class="muted">${esc(topCats || '—')}</small></div>
  </div>

  ${ordView === 'board' ? orderBoard(d, inProd, waitingAdv, lateN) : ''}

  <div class="split">
    <div class="main" style="display:flex;flex-direction:column;gap:20px">
      ${ordView === 'board' ? '' : `<section class="card">
        <div class="card-head"><h2>Ishlab chiqarish — 13 bosqich</h2><button class="btn sm" type="button" data-ov="board">${ic('kanban')}<span>Doska ko‘rinishi</span></button><span class="muted" style="font-size:13px">${inProd.length} ta buyurtma${lateN ? ` · <b class="text-red">${lateN} ta kechikmoqda</b>` : ''}</span></div>
        <div class="pipe" role="list">${d.orderStages.filter((s) => s.id !== 'closed').map((s) => {
          const list = inProd.filter((o) => o.stage === s.id);
          const late = list.filter((o) => o.stageLate).length;
          return `<div class="pipe-st ${list.length ? 'has' : ''} ${late ? 'late' : ''} ${s.gate ? 'gate' : ''}" role="listitem" title="${esc(s.n + '. ' + s.name + ' — ' + s.todo)}">
            <b>${list.length}</b><span>${s.n}. ${esc(s.name)}</span>${s.gate ? `<i title="Darvoza: shart bajarilmasa keyingisiga o‘tilmaydi">${ic('lock')}</i>` : ''}</div>`;
        }).join('')}</div>
        <div class="ord-filters">
          <button type="button" class="ib-chip ${ordFilter === 'prod' ? 'on' : ''}" data-of="prod">Ishlab chiqarishda <small>${inProd.length}</small></button>
          <button type="button" class="ib-chip ${ordFilter === 'advance' ? 'on' : ''}" data-of="advance">70% avans kutilmoqda <small>${waitingAdv.length}</small></button>
          <button type="button" class="ib-chip ${ordFilter === 'all' ? 'on' : ''}" data-of="all">Hammasi <small>${d.orders.length}</small></button>
        </div>
        <div class="table-wrap"><table class="ord-table">
          <thead><tr><th>Buyurtma</th><th>Bosqich</th><th>Mas’ul · muddat</th><th>To‘lov</th><th class="num">Qoldiq</th><th></th></tr></thead>
          <tbody>
          ${shown.map((o) => {
            const pc = pct(o.paid, o.total);
            return `<tr class="ord-row" data-open="${o.id}" tabindex="0">
              <td><b>${esc(o.number)}</b> ${esc(o.client_name)}<small>${esc(o.item)}</small></td>
              <td>${o.stage === 'closed' ? '<span class="pill p-ok">Yopildi</span>' : !o.advanceOk ? '<span class="pill p-today">Avans kutilmoqda</span>'
                : `<div class="stage-mini"><span>${o.stageN}/13 · ${esc(o.stageName)}</span><div class="bar"><i style="width:${Math.round((o.stageN - 1) / 13 * 100)}%"></i></div></div>`}</td>
              <td>${o.stage === 'closed' || !o.advanceOk ? '<span class="muted">—</span>' : `${esc(o.owner_name || 'mas’ul yo‘q')}<small class="${o.stageLate ? 'text-red' : ''}">${o.stage_due_at ? `${o.stageLate ? 'Kechikdi · ' : ''}${fmtDT(o.stage_due_at)}` : ''}</small>`}</td>
              <td class="pct-cell"><div class="bar bar-70"><i style="width:${pc}%"></i><span class="m70"></span></div><small>${pc}% · ${mln(o.paid)} / ${mln(o.total)}</small></td>
              <td class="num ${o.rest === 0 ? 'text-green' : o.overdue ? 'text-red' : ''}">${money(o.rest)}${o.overdue ? '<small class="text-red">muddati o‘tgan</small>' : ''}</td>
              <td class="num"><button class="btn sm" type="button" data-open="${o.id}">Ochish</button></td>
            </tr>`;
          }).join('') || `<tr><td colspan="6" class="muted">${ordFilter === 'advance' ? 'Avans kutayotgan shartnoma yo‘q' : 'Buyurtma yo‘q'}</td></tr>`}
          </tbody>
        </table></div>
      </section>`}

      <section class="card">
        <div class="card-head"><h2>So‘nggi kassa harakatlari</h2><button class="card-link" type="button" data-ev="cash">Hammasi →</button></div>
        <div>${d.transactions.map((t) => `
          <div class="tx"><div>${esc(t.title)}<small>${fmtDate(t.date)} · ${t.method === 'naqd' ? 'Naqd' : 'Karta'} · ${esc(d.categories[t.category] || t.category)}${t.created_by_name ? ` · ${esc(t.created_by_name)}` : ''}</small></div>
          <b class="${t.amount > 0 ? 'text-green' : 'text-red'}">${t.amount > 0 ? '+' : '−'}${money(Math.abs(t.amount))}</b></div>`).join('') || '<p class="muted">Harakat yo‘q</p>'}
        </div>
      </section>
    </div>

    <div class="side">
      <section class="card" aria-label="AI agent so‘rovlari">
        <span class="eyebrow text-orange">AI AGENT · ${pending.length ? 'TASDIQ KUTMOQDA' : 'SO‘ROV YO‘Q'}</span>
        ${pending.map((p) => `
          <div class="purchase" style="display:flex;flex-direction:column;gap:10px">
            <h2 class="sm">${esc(p.title)}</h2>
            <p style="margin:0;font-size:13px;line-height:1.55;color:var(--text-2)">${esc(p.text)}</p>
            <div class="sum-row"><span>Summa</span><b>${money(p.sum)} so‘m</b></div>
            ${isOwner
              ? `<div style="display:flex;gap:8px"><button class="btn primary block" data-approve="${p.id}">Tasdiqlash</button><button class="btn block" data-reject="${p.id}">Rad etish</button></div>`
              : '<div class="result no">Pul chiqimini tasdiqlash huquqi rahbarda.</div>'}
          </div>`).join('')}
        ${!pending.length && recent.length ? `<div class="result ${recent[0].status === 'approved' ? 'ok' : 'no'}">${esc(recent[0].title)}: ${recent[0].status === 'approved' ? 'tasdiqlangan' : 'rad etilgan'}${recent[0].decided_by_name ? ` (${esc(recent[0].decided_by_name)})` : ''}.</div>` : ''}
        ${!pending.length && !recent.length ? '<p class="muted" style="margin:0;font-size:13px">Agent omborni kuzatmoqda.</p>' : ''}
        ${tips.map((t) => `
          <div class="tip">
            <span class="eyebrow" style="color:${tone(t.tone)}">${esc(t.kind)}</span>
            <p>${esc(t.text)}</p>
            <div class="row"><button class="btn primary sm" data-tip="${t.id}">${esc(t.action_label)}</button><button class="btn sm" data-later="${t.id}">Keyinroq</button></div>
          </div>`).join('')}
      </section>

      <section class="card">
        <div class="card-head"><h2 class="sm">Ombor qoldig‘i</h2><button class="card-link" type="button" data-ev="stock">Boshqarish →</button></div>
        ${d.stock.map((m) => {
          const pc = pct(m.qty, m.max_qty);
          const low = m.qty < m.min_qty;
          const color = low ? '#D9480F' : pc < 50 ? '#E8A33D' : 'var(--brand)';
          return `<div style="display:flex;flex-direction:column;gap:6px">
            <div style="display:flex;justify-content:space-between;font-size:13px"><span>${esc(m.name)}</span><span class="${low ? 'text-red' : 'muted'}">${money(m.qty)} ${esc(m.unit)}</span></div>
            <div class="bar"><i style="width:${Math.min(100, pc)}%;background:${color}"></i></div></div>`;
        }).join('')}
      </section>
    </div>
  </div>`;

  bind(root, ctx, d);
}

// =====================================================================================
// Ishlab chiqarish doskasi (Trello): har bosqich — ro'yxat, buyurtma — kartochka; keyingi bosqichga sudrab o'tkaziladi
// =====================================================================================
function orderBoard(d, inProd, waitingAdv, lateN) {
  const stages = d.orderStages.filter((s) => s.id !== 'closed');
  const closed = d.orders.filter((o) => o.stage === 'closed').slice(0, 12);
  const lists = [
    tList({ id: 'advance', title: '70% avans kutilmoqda', color: '#8590A2', count: waitingAdv.length, drop: false,
      hint: 'Avans tushgach buyurtma o‘zi «1. Qabul qilish» ga o‘tadi',
      cards: waitingAdv.map(orderCard).join(''), empty: 'Avans kutayotgan shartnoma yo‘q' }),
    ...stages.map((s) => {
      const list = inProd.filter((o) => o.stage === s.id);
      const late = list.filter((o) => o.stageLate).length;
      return tList({ id: s.id, title: `${s.n}. ${s.name}`, color: s.gate ? '#9F8FEF' : '#4BCE97', count: list.length,
        hint: `${s.todo}${s.gate ? ' · Darvoza: shart bajarilmasa keyingisiga o‘tilmaydi' : ''}`,
        meta: late ? `<em>${late} ta kechikmoqda</em>` : s.gate ? `${ic('lock')} darvoza` : '',
        cards: list.map(orderCard).join(''), empty: 'Bo‘sh' });
    }),
    tList({ id: 'closed', title: 'Yopildi', color: '#1F845A', count: closed.length, cards: closed.map(orderCard).join(''), empty: 'Hali yopilgan buyurtma yo‘q' }),
  ];
  return `<section class="erp-board">
    <div class="tb-wrap-head">
      <h2>Ishlab chiqarish doskasi</h2>
      <span class="muted">${inProd.length} ta buyurtma ishda${lateN ? ` · <b class="text-red">${lateN} ta kechikmoqda</b>` : ''} · kartochkani keyingi bosqichga sudrang</span>
      <span style="flex:1"></span>
      <div class="seg sm" role="tablist" aria-label="Ko‘rinish"><button type="button" class="on" data-ov="board">${ic('kanban')}<span>Doska</span></button><button type="button" data-ov="table">${ic('list')}<span>Jadval</span></button></div>
    </div>
    ${tBoard(lists, 'erp-tb')}
  </section>`;
}

function orderCard(o) {
  const labels = [];
  if (o.stage !== 'closed' && o.advanceOk && o.stageLate) labels.push({ c: 'red', t: 'Kechikdi' });
  if (o.overdue) labels.push({ c: 'orange', t: 'Qarz muddati o‘tgan' });
  else if (o.rest === 0) labels.push({ c: 'green', t: 'To‘liq to‘langan' });
  const pc = pct(o.paid, o.total);
  const badges = [];
  if (o.stage === 'closed') badges.push({ i: 'checkCircle', cls: 'ok', t: 'Yopildi' });
  else if (o.advanceOk) {
    badges.push({ i: 'stage', t: `${o.stageN}/13`, title: o.stageName });
    if (o.stage_due_at) badges.push({ i: 'clock', cls: o.stageLate ? 'late' : '', t: fmtDT(o.stage_due_at), title: 'Bosqich muddati' });
  }
  badges.push({ cls: pc >= 70 ? 'soft-ok' : 'soft-warn', t: `${pc}%`, title: `To‘langan: ${money(o.paid)} / ${money(o.total)} so‘m` });
  badges.push({ cls: 'sum', t: mln(o.total) });
  const progress = o.advanceOk && o.stage !== 'closed' ? `<div class="tc-progress" title="${o.stageN}/13"><i style="width:${Math.round((o.stageN - 1) / 13 * 100)}%"></i></div>` : '';
  return tCard({ id: o.id, attr: 'order', labels, title: `${o.number} · ${o.client_name}`, sub: o.item, badges, extra: progress,
    members: o.owner_name && o.stage !== 'closed' ? [o.owner_name] : [], drag: o.stage !== 'closed' && o.advanceOk });
}

/** Sudrab o'tkazish: faqat keyingi bosqichga (bosqichlar ketma-ket va darvozali), bajarilgan ish izohi bilan */
function moveOrder(id, from, to, d, ctx) {
  const o = d.orders.find((x) => x.id === Number(id));
  if (!o) return;
  const ids = d.orderStages.map((s) => s.id);
  const next = ids[ids.indexOf(o.stage) + 1];
  if (to !== next) {
    toast(next ? `Bosqichlar ketma-ket: ${o.number} faqat «${d.orderStages.find((s) => s.id === next).name}» ga o‘tadi` : 'Bu buyurtma yopilgan');
    return;
  }
  const cur = d.orderStages.find((s) => s.id === o.stage);
  if (cur.gate === 'qc' || cur.gate === 'final') { toast(`«${cur.name}» — darvoza: avval buyurtma kartasida tekshiruvni bajaring`); openOrder(o.id, ctx); return; }
  openModal({
    title: `«${cur.name}» bajarildi`,
    fields: [{ name: 'note', label: `${o.number} · ${o.client_name} → ${to === 'closed' ? 'Yopish' : d.orderStages.find((s) => s.id === to).name}. Bajarilgan ish (izoh)`, type: 'textarea', placeholder: 'Masalan: 46 ta detal kesildi, raqamlandi' }],
    submitText: 'Tasdiqlash',
    onSubmit: async (v) => {
      try {
        const n = await api.post(`/erp/orders/${o.id}/advance`, { note: v.note });
        toast(n.stage === 'closed' ? 'Buyurtma yopildi' : `Keyingi bosqich: ${n.stageName} — ${n.owner_name || 'mas’ul belgilanmagan'}`);
        ctx.refresh();
      } catch (e) { openOrder(o.id, ctx); throw e; }
    },
  });
}

function txModal(sign, d, ctx) {
  const cats = Object.entries(d.categories).filter(([k]) => k !== 'boshlangich' && (sign > 0 ? ['sotuv', 'boshqa'].includes(k) : k !== 'sotuv'));
  openModal({
    title: sign > 0 ? 'Kassaga kirim' : 'Kassadan chiqim',
    fields: [
      { name: 'title', label: 'Izoh', required: true, placeholder: sign > 0 ? 'Masalan, avans №217' : 'Masalan, transport xarajati' },
      { name: 'amount', label: 'Summa (so‘m)', type: 'number', required: true, half: true },
      { name: 'method', label: 'Turi', type: 'select', options: [{ value: 'karta', label: 'Karta' }, { value: 'naqd', label: 'Naqd' }], half: true },
      { name: 'category', label: 'Toifa', type: 'select', options: cats.map(([value, label]) => ({ value, label })) },
    ],
    onSubmit: async (v) => {
      await api.post('/erp/transactions', { ...v, amount: Math.abs(Number(v.amount)) * sign });
      toast(`${sign > 0 ? 'Kirim' : 'Chiqim'} yozildi: ${money(Math.abs(v.amount))} so‘m`);
      ctx.refresh();
    },
  });
}

function txEdit(t, categories, ctx) {
  const cats = Object.entries(categories).filter(([k]) => k !== 'boshlangich');
  openModal({
    title: `Kassa yozuvi — ${t.amount > 0 ? 'kirim' : 'chiqim'}`,
    fields: [
      { name: 'title', label: 'Izoh', required: true, value: t.title },
      ...(t.order_id ? [] : [{ name: 'sign', label: 'Turi', type: 'select', value: t.amount > 0 ? '1' : '-1', options: [{ value: '1', label: 'Kirim (+)' }, { value: '-1', label: 'Chiqim (−)' }] }]),
      { name: 'amount', label: 'Summa (so‘m)', type: 'number', required: true, value: Math.abs(t.amount), half: true },
      { name: 'method', label: 'Kassa', type: 'select', value: t.method, options: [{ value: 'karta', label: 'Karta' }, { value: 'naqd', label: 'Naqd' }], half: true },
      { name: 'category', label: 'Toifa', type: 'select', value: t.category, options: cats.map(([value, label]) => ({ value, label })), half: true },
      { name: 'date', label: 'Sana', type: 'datetime-local', value: toLocalInput(t.date), half: true },
    ],
    onSubmit: async (v) => {
      const sign = t.order_id ? 1 : Number(v.sign);
      await api.patch(`/erp/transactions/${t.id}`, { title: v.title, amount: Math.abs(Number(v.amount)) * sign, method: v.method, category: v.category, date: fromLocalInput(v.date) });
      toast(t.order_id ? 'Saqlandi — buyurtma to‘lovi ham yangilandi' : 'Saqlandi');
      ctx.refresh();
    },
    danger: ctx.me.permissions.includes('records.delete') ? {
      text: 'O‘chirish',
      confirm: `«${t.title}» yozuvi kassadan o‘chiriladi${t.order_id ? ' va buyurtmaning to‘langan summasidan ayriladi' : ''}. Davom etasizmi?`,
      onClick: async () => { await api.del(`/erp/transactions/${t.id}`); toast('Yozuv o‘chirildi'); ctx.refresh(); },
    } : null,
  });
}

function erpTabs() {
  return `<div class="seg sm" role="tablist">${[['main', 'Buyurtmalar'], ['cash', 'Kassa'], ['stock', 'Ombor']].map(([k, l]) => `<button type="button" role="tab" class="${erpView === k ? 'on' : ''}" aria-selected="${erpView === k}" data-ev="${k}">${l}</button>`).join('')}</div>`;
}
const bindEv = (root, ctx) => root.querySelectorAll('[data-ev]').forEach((b) => (b.onclick = () => { erpView = b.dataset.ev; ctx.refresh(); }));

function bind(root, ctx, d) {
  bindEv(root, ctx);
  if (Number(ctx.params?.get('order'))) openOrder(Number(ctx.params.get('order')), ctx); // bot xabaridan: #/erp?order=7
  root.querySelector('#income').onclick = () => txModal(1, d, ctx);
  root.querySelector('#expense').onclick = () => txModal(-1, d, ctx);
  root.querySelector('#export').onclick = (e) => act(e.currentTarget, async () => {
    await api.download('/erp/export/orders.csv', 'airoconcept-buyurtmalar.csv');
    toast('Fayl yuklab olindi');
  });

  root.querySelectorAll('[data-of]').forEach((b) => (b.onclick = () => { ordFilter = b.dataset.of; ctx.refresh(); }));
  root.querySelectorAll('[data-ov]').forEach((b) => (b.onclick = () => { ordView = b.dataset.ov; localStorage.setItem('erp:ordView', ordView); ctx.refresh(); }));
  bindBoard(root, { onOpen: (id) => openOrder(Number(id), ctx), onMove: (id, from, to) => moveOrder(id, from, to, d, ctx) });
  root.querySelectorAll('[data-open]').forEach((el) => {
    const open = (e) => { e.stopPropagation(); openOrder(Number(el.dataset.open), ctx); };
    el.addEventListener('click', open);
    if (el.tagName === 'TR') el.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(e); });
  });
  if (drawer?.isOpen() && drawerOrder) drawer.rerender();

  root.querySelectorAll('[data-approve]').forEach((b) => (b.onclick = () => act(b, async () => {
    await api.post(`/erp/purchases/${b.dataset.approve}/approve`);
    toast('Xarid tasdiqlandi: kassadan chiqim yozildi, ombor to‘ldirildi');
    ctx.refresh();
  })));
  root.querySelectorAll('[data-reject]').forEach((b) => (b.onclick = () => act(b, async () => {
    await api.post(`/erp/purchases/${b.dataset.reject}/reject`);
    toast('Xarid rad etildi');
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
}

// =====================================================================================
// Buyurtma kartasi: 13 bosqich, mas'ul + muddat + bajarilgan ish tasdig'i, darvozalar
// =====================================================================================
const POS = {
  head: 'Rahbar', sales: 'Sotuv menejeri', project: 'Loyiha menejeri', measurer: 'O‘lchovchi', designer: 'Dizayner', constructor: 'Konstruktor',
  calculator: 'Hisobchi', finance: 'Moliya', production_head: 'Ishlab chiqarish rahbari', supply: 'Ta’minot', cutter: 'Kesish ustasi', edger: 'Kromka ustasi',
  driller: 'CNC operatori', facade: 'Fasad ustasi', assembler: 'Yig‘uvchi usta', packer: 'Qadoqlovchi', transport: 'Transport', installer: 'Montaj ustasi',
};

function openOrder(id, ctx) {
  drawerOrder = id;
  drawer = openDrawer({ title: 'Buyurtma', onClose: () => { drawerOrder = null; }, render: (el, dr) => renderOrder(el, dr, id, ctx) });
}

async function renderOrder(el, dr, id, ctx) {
  const r = await api.get(`/erp/orders/${id}`);
  const o = r.order;
  dr.setTitle(`${o.number} · ${o.client_name}`);
  const cur = r.timeline.find((t) => t.id === o.stage);
  const idx = r.timeline.findIndex((t) => t.id === o.stage);
  const next = o.stage === 'closed' ? null : r.timeline[idx + 1] || { name: 'Yopish' };
  const pc = pct(o.paid, o.total);
  const started = o.advanceOk || o.stage !== 'accepted';

  el.innerHTML = `
  <div class="lead-hero">
    <div>
      <div class="lead-hero-top"><span class="pill ${o.stage === 'closed' ? 'p-ok' : o.stageLate ? 'p-late' : 'p-today'}">${o.stage === 'closed' ? 'Yopildi' : `${o.stageN}/13 · ${esc(o.stageName)}`}</span>
        ${o.client_phone ? `<a class="lead-phone" href="tel:${esc(o.client_phone.replace(/\s/g, ''))}">${ic('phone')}${esc(o.client_phone)}</a>` : ''}</div>
      <p class="lead-hero-item">${esc(o.item)}</p>
      <span class="muted" style="font-size:13px">Topshirish muddati: ${o.due_date ? fmtDT(o.due_date).slice(0, 5) : '—'} · mijozga ko‘rinadi: «${esc(o.clientStepName)}»</span>
    </div>
    <button class="btn sm" type="button" id="op-edit" style="align-self:flex-start">${ic('edit')}Tahrirlash</button>
  </div>

  <section class="lp-sec">
    <div class="pay-box">
      <div class="row"><span>Shartnoma</span><b>${money(o.total)} so‘m</b></div>
      <div class="row"><span>To‘langan</span><b>${money(o.paid)} so‘m (${pc}%)</b></div>
      <div class="bar70"><i style="width:${Math.min(100, pc)}%"></i><span class="m70"></span></div>
      <p class="muted" style="margin:4px 0 0;font-size:12px">${o.advanceOk ? `70% avans tushgan${o.rest ? ` · yakuniy to‘lov: ${money(o.rest)} so‘m (topshirishda)` : ' · to‘liq to‘langan'}` : `70% avansgacha ${money(o.advanceNeed)} so‘m yetishmaydi — ishlab chiqarish boshlanmaydi`}</p>
    </div>
    ${o.rest > 0 ? `<form id="op-pay" class="lp-grid">
      <label class="field">Summa (so‘m)<input name="amount" type="number" min="1" value="${o.advanceOk ? o.rest : o.advanceNeed}" required></label>
      <label class="field">To‘lov turi<select name="method"><option value="karta">Karta / o‘tkazma</option><option value="naqd">Naqd</option></select></label>
      <div class="span2 lp-actions"><button class="btn sm" type="submit">To‘lovni qabul qilish</button></div>
    </form>` : ''}
  </section>

  ${o.stage !== 'closed' && started ? `
  <section class="lp-sec">
    <div class="stage-card">
      <div class="stage-card-head"><b>${cur.n}. ${esc(cur.name)}</b><span class="muted">Mas’ul lavozim: ${esc(cur.owners.map((p) => POS[p] || p).join(' + '))}</span></div>
      <p>${esc(cur.todo)}</p>
      ${o.gateError ? `<div class="gate-warn">${ic('lock')}${esc(o.gateError)}</div>` : ''}
    </div>
    <form id="op-owner" class="lp-grid">
      <label class="field">Bosqich mas’uli<select name="ownerId"><option value="">— belgilanmagan —</option>${r.staff.map((u) => `<option value="${u.id}" ${u.id === o.stage_owner_id ? 'selected' : ''}>${esc(u.name)}${u.position ? ` · ${esc(POS[u.position] || '')}` : ''}</option>`).join('')}</select></label>
      <label class="field">Muddat${o.stageLate ? ' <b class="text-red">(kechikdi)</b>' : ''}<input type="datetime-local" name="dueAt" value="${toLocalInput(o.stage_due_at)}"></label>
      <div class="span2 lp-actions"><button class="btn sm" type="submit">Mas’ul / muddatni saqlash</button></div>
    </form>
    ${o.stage === 'qc' ? `
    <form id="op-qc" class="qc-box">
      <b>Sifat nazorati ${o.qc_passed_at ? '<span class="pill p-ok">o‘tdi</span>' : o.qc_notes ? '<span class="pill p-late">nuqson bor</span>' : ''}</b>
      ${Object.entries(r.qcChecks).map(([k, v]) => `<label class="check-row"><input type="checkbox" name="${k}" ${o.qc_passed_at ? 'checked' : ''}> ${esc(v)}</label>`).join('')}
      <label class="field">Izoh (nuqson bo‘lsa — nima tuzatiladi)<textarea name="note" rows="2">${esc(o.qc_notes && !o.qc_passed_at ? o.qc_notes : '')}</textarea></label>
      <div class="lp-actions"><button class="btn sm" type="submit">Natijani saqlash</button></div>
    </form>` : ''}
    ${['install', 'handover'].includes(o.stage) ? `<div class="qc-box"><b>Qabul hujjati (dalolatnoma), kafolat va yo‘riqnoma</b>
      ${o.act_signed_at ? `<span class="text-green">${ic('checkCircle')}Imzolangan: ${fmtDT(o.act_signed_at)}</span>` : '<button class="btn sm" type="button" id="op-act">Mijoz qabul hujjatini imzoladi</button>'}</div>` : ''}
    <form id="op-done" class="lp-grid">
      <label class="field span2">Bajarilgan ish (tasdiq izohi)<textarea name="note" rows="2" placeholder="Masalan: 46 ta detal kesildi, raqamlandi"></textarea></label>
      <div class="span2"><button class="btn primary block" type="submit" ${o.gateError ? 'disabled' : ''}>${ic('checkCircle')}«${esc(cur.name)}» bajarildi ${ic('arrowRight')} ${esc(next.name)}</button></div>
    </form>
  </section>` : ''}

  <section class="lp-sec">
    <h3>Bosqichlar</h3>
    <ol class="prod-tl">${r.timeline.map((t, i) => {
      const done = o.stage === 'closed' || i < idx;
      const isCur = i === idx && o.stage !== 'closed' && started;
      const lg = t.log;
      return `<li class="${done ? 'done' : isCur ? 'cur' : ''}">
        <span class="pt-n">${done ? ic('check') : t.n}</span>
        <div><b>${esc(t.name)}</b>${t.gate ? ` <span title="Darvoza" class="gate-ic">${ic('lock')}</span>` : ''}
          <small>${done && lg ? `${esc(lg.done_by_name || lg.owner_name || '')} · ${fmtDT(lg.done_at)}${lg.note ? ` — ${esc(lg.note)}` : ''}`
            : isCur ? `${esc(o.owner_name || 'mas’ul yo‘q')} · muddat ${fmtDT(o.stage_due_at)}` : esc(t.owners.map((p) => POS[p] || p).join(' + '))}</small></div>
      </li>`;
    }).join('')}</ol>
  </section>

  ${r.payments.length ? `<section class="lp-sec"><h3>To‘lovlar</h3><ul class="lp-tasks">${r.payments.map((p) => `<li class="done"><span>${ic('check')}</span><div>${money(p.amount)} so‘m · ${p.method === 'naqd' ? 'naqd' : 'karta'}<small>${esc(p.title)} · ${fmtDT(p.date)}</small></div></li>`).join('')}</ul></section>` : ''}`;

  const after = async (msg) => { if (msg) toast(msg); await ctx.refresh(); if (dr.isOpen()) await dr.rerender(); };
  el.querySelector('#op-edit').onclick = () => openModal({
    title: `${o.number} — tahrirlash`,
    fields: [
      { name: 'client_name', label: 'Mijoz', required: true, value: o.client_name },
      { name: 'client_phone', label: 'Telefon', value: o.client_phone || '', placeholder: '+998' },
      { name: 'item', label: 'Mahsulot', required: true, value: o.item },
      { name: 'total', label: 'Shartnoma summasi (so‘m)', type: 'number', required: true, value: o.total, half: true },
      { name: 'due_date', label: 'Topshirish muddati', type: 'date', value: o.due_date ? toLocalInput(o.due_date).slice(0, 10) : '', half: true },
    ],
    onSubmit: async (v) => { await api.put(`/erp/orders/${o.id}/info`, { ...v, total: Number(v.total), due_date: v.due_date || null }); await after('Buyurtma saqlandi'); },
    danger: ctx.me.permissions.includes('records.delete') ? {
      text: 'Buyurtmani o‘chirish',
      confirm: `${o.number} buyurtmasi, bosqichlar tarixi va vazifalari o‘chiriladi. Qaytarib bo‘lmaydi. Davom etasizmi?`,
      onClick: async () => { await api.del(`/erp/orders/${o.id}`); dr.close(); toast('Buyurtma o‘chirildi'); await ctx.refresh(); },
    } : null,
  });
  const pf = el.querySelector('#op-pay');
  if (pf) pf.onsubmit = (e) => { e.preventDefault(); act(pf.querySelector('[type=submit]'), async () => {
    const was = o.advanceOk;
    const n = await api.post(`/erp/orders/${o.id}/payments`, { amount: Number(pf.amount.value), method: pf.method.value });
    await after(!was && n.advanceOk ? '70% avans tushdi — buyurtma ishlab chiqarishga topshirildi' : 'To‘lov qabul qilindi');
  }); };
  const of = el.querySelector('#op-owner');
  if (of) of.onsubmit = (e) => { e.preventDefault(); act(of.querySelector('[type=submit]'), async () => {
    await api.patch(`/erp/orders/${o.id}`, { ownerId: of.ownerId.value || null, dueAt: fromLocalInput(of.dueAt.value) });
    await after('Saqlandi');
  }); };
  const qf = el.querySelector('#op-qc');
  if (qf) qf.onsubmit = (e) => { e.preventDefault(); act(qf.querySelector('[type=submit]'), async () => {
    const checks = Object.fromEntries(Object.keys(r.qcChecks).map((k) => [k, qf[k].checked]));
    const res = await api.post(`/erp/orders/${o.id}/qc`, { checks, note: qf.note.value });
    await after(res.passed ? 'Sifat nazoratidan o‘tdi' : 'Nuqson qayd qilindi — tuzatish vazifasi ochildi');
  }); };
  el.querySelector('#op-act')?.addEventListener('click', (e) => act(e.currentTarget, async () => { await api.post(`/erp/orders/${o.id}/act`); await after('Qabul hujjati imzolandi'); }));
  const df = el.querySelector('#op-done');
  if (df) df.onsubmit = (e) => { e.preventDefault(); act(df.querySelector('[type=submit]'), async () => {
    const n = await api.post(`/erp/orders/${o.id}/advance`, { note: df.note.value });
    await after(n.stage === 'closed' ? 'Buyurtma yopildi' : `Keyingi bosqich: ${n.stageName} — ${n.owner_name || 'mas’ul belgilanmagan'}`);
  }); };
}


// =====================================================================================
// Kassa harakatlari
// =====================================================================================
const cf = { days: 30, type: 'all', method: '', q: '' };
async function renderCash(root, ctx) {
  const d = await api.get(`/erp/transactions?days=${cf.days}&type=${cf.type}${cf.method ? `&method=${cf.method}` : ''}${cf.q ? `&q=${encodeURIComponent(cf.q)}` : ''}`);
  root.innerHTML = `
  ${ctx.topbar(`<label class="search">${icons.search}<span class="sr-only">Qidiruv</span><input id="c-search" placeholder="Izoh bo‘yicha qidirish" value="${esc(cf.q)}"></label>`)}
  <div class="page-head"><div><h1>Kassa harakatlari</h1><p>Kirim va chiqimlar — kim, qachon, qaysi kassadan</p></div>
    <div class="actions">${erpTabs()}<button class="btn" id="expense">− Chiqim</button><button class="btn primary" id="income">+ Kirim</button></div></div>
  <div class="kpis">
    <div class="kpi dark"><span>Kassa qoldig‘i</span><strong>${money(d.cash.naqd + d.cash.karta)}</strong><small>Naqd ${mln(d.cash.naqd)} · Karta ${mln(d.cash.karta)}</small></div>
    <div class="kpi"><span>Kirim (${cf.days} kun)</span><strong class="text-green">+${mln(d.income)}</strong><small>${d.rows.filter((x) => x.amount > 0).length} ta to‘lov</small></div>
    <div class="kpi"><span>Chiqim (${cf.days} kun)</span><strong class="text-red">−${mln(d.expense)}</strong><small>${d.rows.filter((x) => x.amount < 0).length} ta xarajat</small></div>
    <div class="kpi"><span>Natija</span><strong>${mln(d.income - d.expense)}</strong><small>kirim − chiqim</small></div>
  </div>
  <section class="card">
    <div class="toolbar">
      <div class="seg sm">${[['all', 'Hammasi'], ['in', 'Kirim'], ['out', 'Chiqim']].map(([k, l]) => `<button type="button" class="${cf.type === k ? 'on' : ''}" data-ct="${k}">${l}</button>`).join('')}</div>
      <div class="seg sm">${[[7, '7 kun'], [30, '30 kun'], [90, '90 kun'], [365, 'Yil']].map(([k, l]) => `<button type="button" class="${cf.days === k ? 'on' : ''}" data-cd="${k}">${l}</button>`).join('')}</div>
      <select id="c-method"><option value="">Naqd + karta</option><option value="naqd" ${cf.method === 'naqd' ? 'selected' : ''}>Faqat naqd</option><option value="karta" ${cf.method === 'karta' ? 'selected' : ''}>Faqat karta</option></select>
    </div>
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>Sana</th><th>Izoh</th><th>Toifa</th><th>Kassa</th><th>Kim</th><th class="num">Summa</th><th></th></tr></thead>
      <tbody>${d.rows.map((t) => `<tr><td class="nowrap">${fmtDT(t.date)}</td><td>${esc(t.title)}</td><td><span class="chip-sm">${esc(d.categories[t.category] || t.category)}</span></td>
        <td>${t.method === 'naqd' ? 'Naqd' : 'Karta'}</td><td class="muted">${esc(t.created_by_name || '—')}</td>
        <td class="num nowrap ${t.amount > 0 ? 'text-green' : 'text-red'}"><b>${t.amount > 0 ? '+' : '−'}${money(Math.abs(t.amount))}</b></td>
        <td class="num"><button class="icon-btn" data-edit-tx="${t.id}" aria-label="Tahrirlash">${ic('edit')}</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Harakat yo‘q</td></tr>'}</tbody>
    </table></div>
  </section>`;
  bindEv(root, ctx);
  const ref = { categories: d.categories };
  root.querySelector('#income').onclick = () => txModal(1, ref, ctx);
  root.querySelector('#expense').onclick = () => txModal(-1, ref, ctx);
  root.querySelectorAll('[data-edit-tx]').forEach((b) => (b.onclick = () => txEdit(d.rows.find((x) => x.id === Number(b.dataset.editTx)), d.categories, ctx)));
  root.querySelectorAll('[data-ct]').forEach((b) => (b.onclick = () => { cf.type = b.dataset.ct; ctx.refresh(); }));
  root.querySelectorAll('[data-cd]').forEach((b) => (b.onclick = () => { cf.days = Number(b.dataset.cd); ctx.refresh(); }));
  root.querySelector('#c-method').onchange = (e) => { cf.method = e.target.value; ctx.refresh(); };
  let qt; const q = root.querySelector('#c-search');
  q.oninput = () => { clearTimeout(qt); qt = setTimeout(async () => { cf.q = q.value.trim(); await ctx.refresh(); const n = root.querySelector('#c-search'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 400); };
}

// =====================================================================================
// Ombor va xaridlar
// =====================================================================================
async function renderStock(root, ctx) {
  const d = await api.get('/erp/stock');
  const low = d.items.filter((m) => m.qty < m.min_qty);
  const value = d.items.reduce((a, m) => a + m.qty * m.unit_price, 0);
  const pend = d.purchases.filter((p) => p.status === 'pending');
  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head"><div><h1>Ombor va xaridlar</h1><p>Material qoldig‘i, kirim/chiqim va xarid so‘rovlari (pul chiqimi faqat rahbar tasdig‘i bilan)</p></div>
    <div class="actions">${erpTabs()}<button class="btn" id="buy">${ic('cart')}Xarid so‘rovi</button><button class="btn primary" id="add-item">${ic('plus')}Material</button></div></div>
  <div class="kpis">
    <div class="kpi"><span>Materiallar</span><strong>${d.items.length}</strong><small>pozitsiya</small></div>
    <div class="kpi"><span>Kam qolgan</span><strong class="${low.length ? 'text-red' : ''}">${low.length}</strong><small>${low.length ? low.slice(0, 2).map((m) => m.name).join(', ') : 'Hammasi me’yorda'}</small></div>
    <div class="kpi"><span>Ombor qiymati</span><strong>${mln(value)}</strong><small>so‘m (narx bo‘yicha)</small></div>
    <div class="kpi"><span>Xarid so‘rovlari</span><strong>${pend.length}</strong><small>${pend.length ? 'tasdiq kutmoqda' : 'kutayotgani yo‘q'}</small></div>
  </div>
  <div class="split">
    <section class="card main">
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th>Material</th><th>Qoldiq</th><th class="num">Min</th><th class="num">Narx</th><th>Ta’minotchi</th><th></th></tr></thead>
        <tbody>${d.items.map((m) => {
          const pc = pct(m.qty, m.max_qty); const isLow = m.qty < m.min_qty;
          return `<tr><td><b>${esc(m.name)}</b></td>
            <td style="min-width:160px"><div class="stock-q"><b class="${isLow ? 'text-red' : ''}">${money(m.qty)} ${esc(m.unit)}</b><div class="bar"><i style="width:${Math.min(100, pc)}%;background:${isLow ? 'var(--red)' : pc < 50 ? 'var(--orange)' : 'var(--brand)'}"></i></div></div></td>
            <td class="num">${money(m.min_qty)}</td><td class="num">${m.unit_price ? money(m.unit_price) : '—'}</td><td class="muted">${esc(m.supplier || '—')}</td>
            <td class="num nowrap"><button class="btn sm" data-mv="${m.id}" data-sign="1">+ Kirim</button> <button class="btn sm" data-mv="${m.id}" data-sign="-1">− Chiqim</button> <button class="icon-btn" data-edit-st="${m.id}" aria-label="Tahrirlash">${ic('edit')}</button></td></tr>`;
        }).join('') || '<tr><td colspan="6" class="muted">Material yo‘q. «+ Material» bilan qo‘shing.</td></tr>'}</tbody>
      </table></div>
    </section>
    <aside class="side"><section class="card"><h2 class="sm">Xarid so‘rovlari</h2>
      ${d.purchases.map((p) => `<div class="purchase-row ${p.status}">
        <div><b>${esc(p.title)}</b><small>${money(p.sum)} so‘m · ${esc(p.created_by_name || 'AI agent')} · ${fmtDT(p.created_at)}${p.supplier ? ` · ${esc(p.supplier)}` : ''}</small></div>
        ${p.status === 'pending' ? (d.canApprove ? `<div class="row"><button class="btn primary sm" data-approve="${p.id}">Tasdiqlash</button><button class="btn sm" data-reject="${p.id}">Rad</button><button class="icon-btn" data-edit-pr="${p.id}" aria-label="Tahrirlash">${ic('edit')}</button></div>` : `<div class="row"><span class="pill p-today">Kutmoqda</span>${p.created_by === ctx.me.id ? `<button class="icon-btn" data-edit-pr="${p.id}" aria-label="Tahrirlash">${ic('edit')}</button>` : ''}</div>`)
          : `<span class="pill ${p.status === 'approved' ? 'p-ok' : 'p-late'}">${p.status === 'approved' ? 'Tasdiqlandi' : 'Rad etildi'}</span>`}
      </div>`).join('') || '<p class="muted">So‘rov yo‘q</p>'}
    </section></aside>
  </div>`;
  bindEv(root, ctx);
  const itemFields = (m = {}) => [
    { name: 'name', label: 'Nomi', required: true, value: m.name || '', placeholder: 'LDSP oq, 16 mm' },
    { name: 'unit', label: 'O‘lchov birligi', required: true, value: m.unit || '', placeholder: 'list, m², dona', half: true },
    { name: 'price', label: 'Birlik narxi (so‘m)', type: 'number', value: m.unit_price || '', half: true },
    { name: 'min', label: 'Minimal qoldiq', type: 'number', value: m.min_qty ?? 10, half: true },
    { name: 'max', label: 'To‘liq ombor (100%)', type: 'number', value: m.max_qty ?? 100, half: true },
    { name: 'supplier', label: 'Ta’minotchi', value: m.supplier || '' },
  ];
  root.querySelector('#add-item').onclick = () => openModal({
    title: 'Yangi material', fields: [...itemFields(), { name: 'qty', label: 'Hozirgi qoldiq', type: 'number', value: 0 }], submitText: 'Qo‘shish',
    onSubmit: async (v) => { await api.post('/erp/stock', v); toast(`${v.name} omborga qo‘shildi`); ctx.refresh(); },
  });
  root.querySelectorAll('[data-edit-st]').forEach((b) => (b.onclick = () => {
    const m = d.items.find((x) => x.id === Number(b.dataset.editSt));
    openModal({ title: m.name, fields: itemFields(m), onSubmit: async (v) => { await api.patch(`/erp/stock/${m.id}`, v); toast('Saqlandi'); ctx.refresh(); },
      danger: ctx.me.permissions.includes('records.delete') ? { text: 'Materialni o‘chirish', confirm: `«${m.name}» ombordan o‘chiriladi. Davom etasizmi?`, onClick: async () => { await api.del(`/erp/stock/${m.id}`); toast('Material o‘chirildi'); ctx.refresh(); } } : null });
  }));
  root.querySelectorAll('[data-mv]').forEach((b) => (b.onclick = () => {
    const m = d.items.find((x) => x.id === Number(b.dataset.mv)); const sign = Number(b.dataset.sign);
    openModal({
      title: `${m.name} — ${sign > 0 ? 'kirim' : 'chiqim'}`,
      fields: [{ name: 'qty', label: `Miqdor (${m.unit})`, type: 'number', required: true }, { name: 'reason', label: sign > 0 ? 'Izoh (qayerdan)' : 'Izoh (qaysi buyurtmaga)', placeholder: sign > 0 ? 'Ta’minotchidan keldi' : '№128 Temur Q. — kesishga' }],
      submitText: sign > 0 ? 'Kirim qilish' : 'Chiqim qilish',
      onSubmit: async (v) => { await api.patch(`/erp/stock/${m.id}`, { delta: sign * Math.abs(Number(v.qty)), reason: v.reason }); toast(`${m.name}: ${sign > 0 ? '+' : '−'}${v.qty} ${m.unit}`); ctx.refresh(); },
    });
  }));
  root.querySelector('#buy').onclick = () => openModal({
    title: 'Xarid so‘rovi',
    fields: [
      { name: 'stockId', label: 'Material', type: 'select', options: [{ value: '', label: '— boshqa (pastda yozing) —' }].concat(d.items.map((m) => ({ value: m.id, label: `${m.name} (${m.qty} ${m.unit} qoldi)` }))) },
      { name: 'title', label: 'Yoki nima xarid qilinadi', placeholder: 'Masalan, kley 5 kg' },
      { name: 'qty', label: 'Miqdor', type: 'number', required: true, value: 1, half: true },
      { name: 'sum', label: 'Summa (bo‘sh — narx×miqdor)', type: 'number', half: true },
      { name: 'supplier', label: 'Ta’minotchi' },
      { name: 'note', label: 'Izoh', type: 'textarea' },
    ],
    submitText: 'So‘rov yuborish',
    onSubmit: async (v) => { await api.post('/erp/purchases', { ...v, stockId: v.stockId ? Number(v.stockId) : null }); toast('So‘rov rahbar tasdig‘iga yuborildi'); ctx.refresh(); },
  });
  root.querySelectorAll('[data-approve]').forEach((b) => (b.onclick = () => act(b, async () => { await api.post(`/erp/purchases/${b.dataset.approve}/approve`); toast('Tasdiqlandi: kassadan chiqim yozildi, ombor to‘ldirildi'); ctx.refresh(); })));
  root.querySelectorAll('[data-reject]').forEach((b) => (b.onclick = () => act(b, async () => { await api.post(`/erp/purchases/${b.dataset.reject}/reject`); toast('Rad etildi'); ctx.refresh(); })));
  root.querySelectorAll('[data-edit-pr]').forEach((b) => (b.onclick = () => {
    const p = d.purchases.find((x) => x.id === Number(b.dataset.editPr));
    openModal({
      title: 'Xarid so‘rovini tahrirlash',
      fields: [
        { name: 'title', label: 'Nima xarid qilinadi', required: true, value: p.title },
        { name: 'qty', label: 'Miqdor', type: 'number', required: true, value: p.qty, half: true },
        { name: 'sum', label: 'Summa (so‘m)', type: 'number', required: true, value: p.sum, half: true },
        { name: 'supplier', label: 'Ta’minotchi', value: p.supplier || '' },
        { name: 'note', label: 'Izoh', type: 'textarea', value: p.text || '' },
      ],
      onSubmit: async (v) => { await api.patch(`/erp/purchases/${p.id}`, v); toast('So‘rov yangilandi'); ctx.refresh(); },
      danger: { text: 'So‘rovni bekor qilish', confirm: `«${p.title}» so‘rovi o‘chiriladi. Davom etasizmi?`, onClick: async () => { await api.del(`/erp/purchases/${p.id}`); toast('So‘rov bekor qilindi'); ctx.refresh(); } },
    });
  }));
}
