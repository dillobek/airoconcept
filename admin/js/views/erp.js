import { api } from '../api.js';
import { esc, money, mln, pct, icons, tone, toast, openModal, act } from '../ui.js';

export const erpMeta = { label: 'ERP', sub: ['Umumiy ko‘rinish', 'Kassa va to‘lovlar', 'Qarzdorlik', 'Ombor', 'Ishlab chiqarish', 'Ish haqi'] };

const fmtDate = (iso) => new Date(iso).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });

export async function renderErp(root, ctx) {
  const [d, tips] = await Promise.all([api.get('/erp/overview'), api.get('/agent/suggestions?scope=erp')]);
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
        <div class="card-head"><h2>Buyurtmalar va to‘lov holati</h2></div>
        <div class="table-wrap"><table>
          <thead><tr><th>Buyurtma</th><th>Mijoz</th><th>Bosqich</th><th>To‘langan</th><th class="num">Qoldiq</th><th></th></tr></thead>
          <tbody>
          ${d.orders.map((o) => {
            const pc = pct(o.paid, o.total);
            return `<tr>
              <td><b>${esc(o.number)}</b></td>
              <td>${esc(o.client_name)}<small>${esc(o.item)}</small></td>
              <td><select class="inline" data-stage="${o.id}" aria-label="${esc(o.number)} bosqichi">${d.orderStages.map((s) => `<option value="${s.id}" ${s.id === o.stage ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></td>
              <td class="pct-cell"><div class="bar"><i style="width:${pc}%"></i></div><small>${pc}% · ${mln(o.paid)} / ${mln(o.total)}</small></td>
              <td class="num ${o.rest === 0 ? 'text-green' : o.overdue ? 'text-red' : ''}">${money(o.rest)}${o.overdue ? '<small class="text-red">muddati o‘tgan</small>' : ''}</td>
              <td class="num">${o.rest > 0 ? `<button class="btn sm" data-pay="${o.id}">To‘lov</button>` : ''}</td>
            </tr>`;
          }).join('')}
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

  root.querySelectorAll('[data-pay]').forEach((b) => (b.onclick = () => {
    const o = d.orders.find((x) => x.id === Number(b.dataset.pay));
    openModal({
      title: `${o.number} — to‘lov qabul qilish`,
      fields: [
        { name: 'amount', label: `Summa (qoldiq ${money(o.rest)})`, type: 'number', required: true, value: o.rest, half: true },
        { name: 'method', label: 'Turi', type: 'select', options: [{ value: 'karta', label: 'Karta' }, { value: 'naqd', label: 'Naqd' }], half: true },
      ],
      submitText: 'Qabul qilish',
      onSubmit: async (v) => {
        await api.post(`/erp/orders/${o.id}/payments`, v);
        toast(`${o.client_name}: ${money(Math.min(v.amount, o.rest))} so‘m qabul qilindi`);
        ctx.refresh();
      },
    });
  }));

  root.querySelectorAll('[data-stage]').forEach((s) => (s.onchange = () => act(s, async () => {
    await api.patch(`/erp/orders/${s.dataset.stage}`, { stage: s.value });
    toast('Buyurtma bosqichi yangilandi');
    ctx.refresh();
  })));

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
