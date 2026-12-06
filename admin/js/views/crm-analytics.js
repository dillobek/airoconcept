// CRM → Analitika: sotuv voronkasi (bosqichlar, yo'qotish sabablari, kesimlar)
import { api } from '../api.js';
import { esc, mln, money, toast } from '../ui.js';

const STAGE_COLORS = {
  new: '#3B82F6', contacted: '#8B5CF6', measure: '#F59E0B', measured: '#F97316', design: '#EC4899',
  offer: '#06B6D4', negotiation: '#6366F1', contract: '#10B981', won: '#12968A',
};
const fmtN = (n) => Number(n || 0).toLocaleString('ru-RU').replace(/,/g, ' ');
const pc = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const dShort = (iso) => { const [, m, d] = iso.split('-'); return `${d}.${m}`; };

// ===================================================================== Sotuv voronkasi
const fst = { days: 30, group: 'source', from: '', to: '' };
const GROUPS = [['source', 'Manba'], ['link', 'Reklama havolasi'], ['campaign', 'Kampaniya'], ['manager', 'Menejer'], ['region', 'Hudud']];

export async function renderFunnel(root, ctx, head) {
  const qs = new URLSearchParams({ group: fst.group, ...(fst.from && fst.to ? { from: fst.from, to: fst.to } : { days: fst.days }) });
  const d = await api.get(`/crm/funnel?${qs}`);
  const t = d.totals;
  const top = d.funnel[0]?.count || 0;
  const maxLost = Math.max(1, ...d.lostBy.map((x) => x.count));
  const maxS = Math.max(1, ...d.series.map((x) => x.leads));
  const showSpend = fst.group === 'link' || fst.group === 'campaign';
  root.innerHTML = `${head('funnel')}
  <div class="an-bar">
    <div class="seg sm" role="tablist" aria-label="Davr">${[[7, '7 kun'], [30, '30 kun'], [90, '90 kun'], [365, 'Yil']].map(([v, l]) => `<button type="button" data-days="${v}" class="${!fst.from && fst.days === v ? 'on' : ''}">${l}</button>`).join('')}</div>
    <label class="an-date">dan <input type="date" id="f-from" value="${esc(fst.from)}"></label>
    <label class="an-date">gacha <input type="date" id="f-to" value="${esc(fst.to)}"></label>
    <span class="muted an-range">${new Date(d.from).toLocaleDateString('ru-RU')} — ${new Date(d.to).toLocaleDateString('ru-RU')}</span>
  </div>

  <div class="crm-stats an-kpis">
    <div><span>Lidlar</span><b>${fmtN(t.leads)}</b><small>${t.open} ochiq</small></div>
    <div><span>Sotuvlar (70% avans)</span><b>${fmtN(t.won)}</b><small>konversiya ${String(t.conv).replace('.', ',')}%</small></div>
    <div title="Sotuvga (70% avans) yetgan bitimlar summasi"><span>Sotuv summasi</span><b>${mln(t.revenue)}</b><small>o‘rtacha chek ${mln(t.avgCheck)}</small></div>
    <div><span>Sotuv sikli</span><b>${t.avgDays != null ? `${String(t.avgDays).replace('.', ',')} kun` : '—'}</b><small>liddan avansgacha</small></div>
    <div><span>Yo‘qotilgan</span><b class="${t.lost ? 'text-red' : ''}">${fmtN(t.lost)}</b><small>${pc(t.lost, t.leads)}% lidlar</small></div>
  </div>

  <div class="an-grid">
    <section class="card">
      <div class="card-head"><h2 class="sm">Bosqichlar bo‘yicha voronka</h2><small class="muted">Davrda kelgan lidlar qaysi bosqichgacha yetdi</small></div>
      <div class="funnel" role="list">${d.funnel.map((f, i) => {
        const prev = i ? d.funnel[i - 1].count : f.count;
        const w = top ? Math.max(2, (f.count / top) * 100) : 0;
        return `<div class="fn-row" role="listitem" data-tip="${esc(f.name)}: ${f.count} ta · boshidan ${pc(f.count, top)}% · oldingidan ${pc(f.count, prev)}%">
          <span class="fn-name">${esc(f.name)}</span>
          <span class="fn-track"><i style="width:${w}%;--sc:${STAGE_COLORS[f.id] || '#12968A'}"></i></span>
          <b class="fn-n">${fmtN(f.count)}</b>
          <span class="fn-pc">${i ? `${pc(f.count, prev)}%` : '100%'}</span>
        </div>`;
      }).join('')}</div>
      <p class="muted an-note">O‘ngdagi foiz — oldingi bosqichdan o‘tganlar ulushi. Eng katta tushish — e’tibor kerak bo‘lgan joy.</p>
    </section>

    <section class="card">
      <div class="card-head"><h2 class="sm">Nega yo‘qotildi</h2><small class="muted">${t.lost} ta lid</small></div>
      ${d.lostBy.length ? `<div class="hbars">${d.lostBy.map((x) => `<div class="hb" data-tip="${esc(x.label)}: ${x.count} ta (${pc(x.count, t.lost)}%)"><span>${esc(x.label)}</span><i><b style="width:${(x.count / maxLost) * 100}%"></b></i><em>${x.count}</em></div>`).join('')}</div>` : '<p class="muted">Bu davrda yo‘qotilgan lid yo‘q</p>'}
      <h3 class="an-sub">Qaysi bosqichda yo‘qotilmoqda</h3>
      <div class="lost-at">${d.lostAt.filter((x) => x.count).map((x) => `<span class="st-pill" style="--sc:${STAGE_COLORS[x.id]}">${esc(x.name)} · ${x.count}</span>`).join('') || '<span class="muted">—</span>'}</div>
    </section>
  </div>

  <section class="card">
    <div class="card-head"><h2 class="sm">Kunlik dinamika</h2>
      <span class="legend"><i class="lg-a"></i>Yangi lidlar <i class="lg-b"></i>Sotuvlar</span></div>
    <div class="an-chart" style="--n:${d.series.length}">${d.series.map((x) => `<div class="an-col" data-tip="${dShort(x.date)}: ${x.leads} lid, ${x.won} sotuv">
      <span class="an-bars"><i class="a" style="height:${(x.leads / maxS) * 100}%"></i><i class="b" style="height:${(x.won / maxS) * 100}%"></i></span>
    </div>`).join('')}</div>
    <div class="an-axis"><span>${dShort(d.series[0]?.date || '')}</span><span>${dShort(d.series[Math.floor(d.series.length / 2)]?.date || '')}</span><span>${dShort(d.series[d.series.length - 1]?.date || '')}</span></div>
  </section>

  <section class="card">
    <div class="card-head"><h2 class="sm">Kesimda</h2>
      <div class="seg sm" role="tablist" aria-label="Guruhlash">${GROUPS.map(([k, l]) => `<button type="button" data-group="${k}" class="${fst.group === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="table-wrap"><table class="tbl an-tbl">
      <thead><tr><th>${esc(GROUPS.find((g) => g[0] === fst.group)[1])}</th><th class="num">Lid</th><th class="num">Aloqa</th><th class="num">O‘lchov</th><th class="num">Shartnoma</th><th class="num">Sotuv</th><th class="num">Konv.</th><th class="num" title="Sotuvga yetgan bitimlar summasi">Sotuv summasi</th>${showSpend ? '<th class="num">Xarajat</th><th class="num">1 lid</th><th class="num">1 sotuv</th>' : ''}<th class="num">Sikl</th></tr></thead>
      <tbody>${d.table.map((r) => `<tr>
        <td><b>${esc(r.label)}</b></td><td class="num">${r.leads}</td><td class="num">${r.contacted}</td><td class="num">${r.measure} <small class="muted">${pc(r.measure, r.leads)}%</small></td>
        <td class="num">${r.contract}</td><td class="num"><b>${r.won}</b></td><td class="num"><span class="conv ${r.conv >= t.conv ? 'good' : 'low'}">${String(r.conv).replace('.', ',')}%</span></td>
        <td class="num nowrap">${r.revenue ? mln(r.revenue) : '—'}</td>
        ${showSpend ? `<td class="num nowrap">${r.spend ? mln(r.spend) : '—'}</td><td class="num nowrap">${r.cpl ? money(r.cpl) : '—'}</td><td class="num nowrap">${r.cpa ? mln(r.cpa) : '—'}</td>` : ''}
        <td class="num nowrap">${r.avgDays != null ? `${String(r.avgDays).replace('.', ',')} k` : '—'}</td>
      </tr>`).join('') || `<tr><td colspan="12" class="muted">Ma’lumot yo‘q</td></tr>`}</tbody>
    </table></div>
  </section>`;

  root.querySelectorAll('[data-days]').forEach((b) => (b.onclick = () => { fst.days = Number(b.dataset.days); fst.from = ''; fst.to = ''; ctx.refresh(); }));
  root.querySelectorAll('[data-group]').forEach((b) => (b.onclick = () => { fst.group = b.dataset.group; ctx.refresh(); }));
  const onDate = () => {
    const f = root.querySelector('#f-from').value; const to = root.querySelector('#f-to').value;
    if (f && to) { if (f > to) return toast('Boshlanish sanasi tugashidan keyin bo‘lmasin'); fst.from = f; fst.to = to; ctx.refresh(); }
  };
  root.querySelector('#f-from').onchange = onDate;
  root.querySelector('#f-to').onchange = onDate;
}
