import { api } from '../api.js';
import { esc, money, mln, pct, icons, tone, toast, openModal, act, openDrawer, toLocalInput, fromLocalInput, fmtDT } from '../ui.js';

let ordFilter = 'prod';
let drawer = null;
let drawerOrder = null;

export const erpMeta = { label: 'ERP', sub: ['Ishlab chiqarish', 'Avans kutilmoqda', 'Barcha buyurtmalar'] };

const fmtDate = (iso) => new Date(iso).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });

export async function renderErp(root, ctx) {
  const sub = sessionStorage.getItem('sub:erp');
  if (sub !== null) { ordFilter = ['prod', 'advance', 'all'][Number(sub)] || 'prod'; sessionStorage.removeItem('sub:erp'); }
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

  <div class="split">
    <div class="main" style="display:flex;flex-direction:column;gap:20px">
      <section class="card">
        <div class="card-head"><h2>Ishlab chiqarish — 13 bosqich</h2><span class="muted" style="font-size:13px">${inProd.length} ta buyurtma${lateN ? ` · <b class="text-red">${lateN} ta kechikmoqda</b>` : ''}</span></div>
        <div class="pipe" role="list">${d.orderStages.filter((s) => s.id !== 'closed').map((s) => {
          const list = inProd.filter((o) => o.stage === s.id);
          const late = list.filter((o) => o.stageLate).length;
          return `<div class="pipe-st ${list.length ? 'has' : ''} ${late ? 'late' : ''} ${s.gate ? 'gate' : ''}" role="listitem" title="${esc(s.n + '. ' + s.name + ' — ' + s.todo)}">
            <b>${list.length}</b><span>${s.n}. ${esc(s.name)}</span>${s.gate ? '<i title="Darvoza: shart bajarilmasa keyingisiga o‘tilmaydi">🔒</i>' : ''}</div>`;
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
      </section>

      <section class="card">
        <div class="card-head"><h2>So‘nggi kassa harakatlari</h2></div>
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
        <h2 class="sm">Ombor qoldig‘i</h2>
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

function bind(root, ctx, d) {
  root.querySelector('#income').onclick = () => txModal(1, d, ctx);
  root.querySelector('#expense').onclick = () => txModal(-1, d, ctx);
  root.querySelector('#export').onclick = (e) => act(e.currentTarget, async () => {
    await api.download('/erp/export/orders.csv', 'airoconcept-buyurtmalar.csv');
    toast('Fayl yuklab olindi');
  });

  root.querySelectorAll('[data-of]').forEach((b) => (b.onclick = () => { ordFilter = b.dataset.of; ctx.refresh(); }));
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
        ${o.client_phone ? `<a class="lead-phone" href="tel:${esc(o.client_phone.replace(/\s/g, ''))}">📞 ${esc(o.client_phone)}</a>` : ''}</div>
      <p class="lead-hero-item">${esc(o.item)}</p>
      <span class="muted" style="font-size:13px">Topshirish muddati: ${o.due_date ? fmtDT(o.due_date).slice(0, 5) : '—'} · mijozga ko‘rinadi: «${esc(o.clientStepName)}»</span>
    </div>
  </div>

  <section class="lp-sec">
    <div class="pay-box">
      <div class="row"><span>Shartnoma</span><b>${money(o.total)} so‘m</b></div>
      <div class="row"><span>To‘langan</span><b>${money(o.paid)} so‘m (${pc}%)</b></div>
      <div class="bar70"><i style="width:${Math.min(100, pc)}%"></i><span class="m70"></span></div>
      <p class="muted" style="margin:4px 0 0;font-size:12px">${o.advanceOk ? `70% avans ✓${o.rest ? ` · yakuniy to‘lov: ${money(o.rest)} so‘m (topshirishda)` : ' · to‘liq to‘langan'}` : `70% avansgacha ${money(o.advanceNeed)} so‘m yetishmaydi — ishlab chiqarish boshlanmaydi`}</p>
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
      ${o.gateError ? `<div class="gate-warn">🔒 ${esc(o.gateError)}</div>` : ''}
    </div>
    <form id="op-owner" class="lp-grid">
      <label class="field">Bosqich mas’uli<select name="ownerId"><option value="">— belgilanmagan —</option>${r.staff.map((u) => `<option value="${u.id}" ${u.id === o.stage_owner_id ? 'selected' : ''}>${esc(u.name)}${u.position ? ` · ${esc(POS[u.position] || '')}` : ''}</option>`).join('')}</select></label>
      <label class="field">Muddat${o.stageLate ? ' <b class="text-red">(kechikdi)</b>' : ''}<input type="datetime-local" name="dueAt" value="${toLocalInput(o.stage_due_at)}"></label>
      <div class="span2 lp-actions"><button class="btn sm" type="submit">Mas’ul / muddatni saqlash</button></div>
    </form>
    ${o.stage === 'qc' ? `
    <form id="op-qc" class="qc-box">
      <b>Sifat nazorati ${o.qc_passed_at ? '<span class="pill p-ok">o‘tdi ✓</span>' : o.qc_notes ? '<span class="pill p-late">nuqson bor</span>' : ''}</b>
      ${Object.entries(r.qcChecks).map(([k, v]) => `<label class="check-row"><input type="checkbox" name="${k}" ${o.qc_passed_at ? 'checked' : ''}> ${esc(v)}</label>`).join('')}
      <label class="field">Izoh (nuqson bo‘lsa — nima tuzatiladi)<textarea name="note" rows="2">${esc(o.qc_notes && !o.qc_passed_at ? o.qc_notes : '')}</textarea></label>
      <div class="lp-actions"><button class="btn sm" type="submit">Natijani saqlash</button></div>
    </form>` : ''}
    ${['install', 'handover'].includes(o.stage) ? `<div class="qc-box"><b>Qabul hujjati (dalolatnoma), kafolat va yo‘riqnoma</b>
      ${o.act_signed_at ? `<span class="text-green">✓ Imzolangan: ${fmtDT(o.act_signed_at)}</span>` : '<button class="btn sm" type="button" id="op-act">Mijoz qabul hujjatini imzoladi</button>'}</div>` : ''}
    <form id="op-done" class="lp-grid">
      <label class="field span2">Bajarilgan ish (tasdiq izohi)<textarea name="note" rows="2" placeholder="Masalan: 46 ta detal kesildi, raqamlandi"></textarea></label>
      <div class="span2"><button class="btn primary block" type="submit" ${o.gateError ? 'disabled' : ''}>✓ «${esc(cur.name)}» bajarildi → ${esc(next.name)}</button></div>
    </form>
  </section>` : ''}

  <section class="lp-sec">
    <h3>Bosqichlar</h3>
    <ol class="prod-tl">${r.timeline.map((t, i) => {
      const done = o.stage === 'closed' || i < idx;
      const isCur = i === idx && o.stage !== 'closed' && started;
      const lg = t.log;
      return `<li class="${done ? 'done' : isCur ? 'cur' : ''}">
        <span class="pt-n">${done ? '✓' : t.n}</span>
        <div><b>${esc(t.name)}</b>${t.gate ? ' <span title="Darvoza">🔒</span>' : ''}
          <small>${done && lg ? `${esc(lg.done_by_name || lg.owner_name || '')} · ${fmtDT(lg.done_at)}${lg.note ? ` — ${esc(lg.note)}` : ''}`
            : isCur ? `${esc(o.owner_name || 'mas’ul yo‘q')} · muddat ${fmtDT(o.stage_due_at)}` : esc(t.owners.map((p) => POS[p] || p).join(' + '))}</small></div>
      </li>`;
    }).join('')}</ol>
  </section>

  ${r.payments.length ? `<section class="lp-sec"><h3>To‘lovlar</h3><ul class="lp-tasks">${r.payments.map((p) => `<li class="done"><span>✓</span><div>${money(p.amount)} so‘m · ${p.method === 'naqd' ? 'naqd' : 'karta'}<small>${esc(p.title)} · ${fmtDT(p.date)}</small></div></li>`).join('')}</ul></section>` : ''}`;

  const after = async (msg) => { if (msg) toast(msg); await ctx.refresh(); if (dr.isOpen()) await dr.rerender(); };
  const pf = el.querySelector('#op-pay');
  if (pf) pf.onsubmit = (e) => { e.preventDefault(); act(pf.querySelector('[type=submit]'), async () => {
    const was = o.advanceOk;
    const n = await api.post(`/erp/orders/${o.id}/payments`, { amount: Number(pf.amount.value), method: pf.method.value });
    await after(!was && n.advanceOk ? '🎉 70% avans tushdi — buyurtma ishlab chiqarishga topshirildi' : 'To‘lov qabul qilindi');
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
    await after(res.passed ? '✅ Sifat nazoratidan o‘tdi' : '⚠️ Nuqson qayd qilindi — tuzatish vazifasi ochildi');
  }); };
  el.querySelector('#op-act')?.addEventListener('click', (e) => act(e.currentTarget, async () => { await api.post(`/erp/orders/${o.id}/act`); await after('Qabul hujjati imzolandi'); }));
  const df = el.querySelector('#op-done');
  if (df) df.onsubmit = (e) => { e.preventDefault(); act(df.querySelector('[type=submit]'), async () => {
    const n = await api.post(`/erp/orders/${o.id}/advance`, { note: df.note.value });
    await after(n.stage === 'closed' ? '✅ Buyurtma yopildi' : `Keyingi bosqich: ${n.stageName} — ${n.owner_name || 'mas’ul belgilanmagan'}`);
  }); };
}
