// CRM: "Sotuv voronkasi" analitikasi va "Reklama havolalari" (UTM + qisqa redirect) generatori
import { api } from '../api.js';
import { esc, mln, money, toast, act, openDrawer, fmtDT, ic } from '../ui.js';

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
    <div><span>Daromad</span><b>${mln(t.revenue)}</b><small>o‘rtacha chek ${mln(t.avgCheck)}</small></div>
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
      <thead><tr><th>${esc(GROUPS.find((g) => g[0] === fst.group)[1])}</th><th class="num">Lid</th><th class="num">Aloqa</th><th class="num">O‘lchov</th><th class="num">Shartnoma</th><th class="num">Sotuv</th><th class="num">Konv.</th><th class="num">Daromad</th>${showSpend ? '<th class="num">Xarajat</th><th class="num">1 lid</th><th class="num">1 sotuv</th>' : ''}<th class="num">Sikl</th></tr></thead>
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

// ===================================================================== Reklama havolalari
let lst = null;
let lastCreated = null; // yangi yaratilgan havola (sahifa qayta chizilsa ham ko'rinib tursin)

export async function renderLinks(root, ctx, head) {
  lst = await api.get('/crm/links');
  const d = lst;
  const t = d.totals;
  const active = d.links.filter((l) => l.active);
  const archived = d.links.filter((l) => !l.active);
  root.innerHTML = `${head('links')}
  <div class="crm-stats an-kpis">
    <div><span>Kliklar</span><b>${fmtN(t.clicks)}</b><small>${fmtN(t.unique)} noyob</small></div>
    <div><span>Lidlar havolalardan</span><b>${fmtN(t.leads)}</b><small>klik → lid ${String(pc(t.leads, t.unique)).replace('.', ',')}%</small></div>
    <div><span>Sotuvlar</span><b>${fmtN(t.won)}</b><small>daromad ${mln(t.revenue)}</small></div>
    <div><span>Xarajat</span><b>${mln(t.spend)}</b><small>${t.spend && t.leads ? `1 lid ${money(Math.round(t.spend / t.leads))}` : 'qo‘lda kiritiladi'}</small></div>
  </div>

  <div class="ln-grid">
    <section class="card ln-gen">
      <div class="card-head"><h2 class="sm">Yangi reklama havolasi</h2></div>
      <form id="ln-form" autocomplete="off">
        <div class="ln-step"><span>1</span><div>
          <label class="field">Landing sahifa domeni yoki manzili
            <input name="url" required placeholder="test.uz yoki test.uz/oshxona" list="ln-domains" inputmode="url" autocapitalize="off" spellcheck="false"></label>
          <datalist id="ln-domains">${d.domains.map((x) => `<option value="${esc(x)}">`).join('')}${d.botUsername ? `<option value="t.me/${esc(d.botUsername)}">` : ''}</datalist>
          <div class="ln-chips">${d.domains.slice(0, 4).map((x) => `<button type="button" class="fchip" data-dom="${esc(x)}">${esc(x)}</button>`).join('')}${d.botUsername ? `<button type="button" class="fchip" data-dom="t.me/${esc(d.botUsername)}">${ic('plane')}Telegram bot</button>` : ''}</div>
        </div></div>
        <div class="ln-step"><span>2</span><div class="ln-fields">
          <label class="field">Reklama qayerda<select name="channel">${Object.entries(d.channels).map(([k, c]) => `<option value="${k}">${esc(c.label)}</option>`).join('')}</select></label>
          <label class="field">Kampaniya (utm_campaign)<input name="campaign" placeholder="oshxona_dekabr"></label>
          <label class="field">E’lon / kreativ (utm_content)<input name="content" placeholder="reels_1, story_aksiya"></label>
          <label class="field">Xarajat, so‘m (ixtiyoriy)<input name="spend" inputmode="numeric" placeholder="1 500 000"></label>
          ${d.campaigns.length ? `<label class="field">Meta / Telegram kampaniyasiga bog‘lash<select name="campaignId"><option value="">— yo‘q —</option>${d.campaigns.map((c) => `<option value="${c.id}">${esc(c.name)} (${c.platform === 'meta' ? 'Meta' : 'Telegram'})</option>`).join('')}</select></label>` : ''}
          <label class="field">Nomi (ixtiyoriy)<input name="name" placeholder="avtomatik: kanal · kampaniya"></label>
        </div></div>
        <div class="ln-preview" id="ln-preview" hidden></div>
        <button class="btn primary" type="submit">${ic('link')}<span>Havola yaratish</span></button>
      </form>
      <div id="ln-result">${lastCreated ? `<div class="ln-done"><small class="muted">Tayyor. Reklamaga shu havolani qo‘ying:</small>
          <div class="ln-short"><b class="mono">${esc(lastCreated.shortUrl)}</b><button class="btn sm primary" type="button" data-copy-text="${esc(lastCreated.shortUrl)}">Nusxalash</button></div>
          <small class="muted">To‘liq UTM manzil (qisqa havola ishlatilmasa):</small><code class="ln-full">${esc(lastCreated.fullUrl)}</code></div>` : ''}</div>
    </section>

    <section class="card ln-help">
      <h2 class="sm">Lidlar qanday hisoblanadi</h2>
      <ol>
        <li>Reklamaga <b>qisqa havolani</b> qo‘yasiz: <code>${esc(d.shortBase)}/r/…</code>. Har bir bosish (klik) hisoblanadi, bot va oldindan ko‘rishlar hisobga kirmaydi.</li>
        <li>Havola mijozni landing sahifaga UTM belgilar bilan olib boradi.</li>
        <li>Landing sahifaga bir marta shu skriptni qo‘shing — telefon raqamli har qanday forma lidni CRM’ga shu reklama nomi bilan yuboradi:
          <div class="ln-code"><code id="ln-snippet">&lt;script src="${esc(d.tracker)}" defer&gt;&lt;/script&gt;</code><button class="btn sm" type="button" data-copy="#ln-snippet">${ic('copy')}<span>Nusxalash</span></button></div></li>
        <li>Telegram botga yo‘naltirilsa (t.me/…), botga /start bosgan mijoz ham shu havolaga yoziladi.</li>
      </ol>
      ${d.canSettings ? `<details class="ln-base"><summary class="muted">Qisqa havola domeni: <b>${esc(d.shortBase)}</b></summary>
        <form id="ln-base" class="sub-code"><input name="shortBase" value="${esc(d.shortBase)}" placeholder="https://go.airoconcept.uz"><button class="btn sm" type="submit">Saqlash</button></form>
        <p class="muted">Boshqa (masalan, go.airoconcept.uz) domen ishlatish uchun uning DNS’i shu serverga yo‘naltirilgan va nginx’da ulangan bo‘lishi kerak.</p></details>` : ''}
    </section>
  </div>

  <section class="card">
    <div class="card-head"><h2 class="sm">Havolalar <small class="muted">${active.length} faol</small></h2></div>
    <div class="table-wrap"><table class="tbl ln-tbl">
      <thead><tr><th>Havola</th><th>Qayerga</th><th class="num">Klik</th><th class="num">Lid</th><th class="num">Konv.</th><th class="num">O‘lchov</th><th class="num">Sotuv</th><th class="num">Daromad</th><th class="num">Xarajat</th><th class="num">1 lid</th><th class="num">ROMI</th><th></th></tr></thead>
      <tbody>${[...active, ...archived].map((l) => `<tr class="${l.active ? '' : 'row-done'}" data-link="${l.id}">
        <td><b>${esc(l.name)}</b><small><span class="ch-pill">${esc(l.channelLabel)}</span> <a href="${esc(l.shortUrl)}" target="_blank" rel="noopener" class="mono">${esc(l.shortUrl.replace(/^https?:\/\//, ''))}</a>
          <button type="button" class="icon-btn xs" data-copy-text="${esc(l.shortUrl)}" title="Nusxalash" aria-label="Qisqa havolani nusxalash">${ic('copy')}</button></small></td>
        <td class="muted">${l.telegram ? ic('plane') : ic('globe')}${esc(l.domain)}${l.utm.campaign ? `<small>${esc(l.utm.campaign)}${l.utm.content ? ` · ${esc(l.utm.content)}` : ''}</small>` : ''}</td>
        <td class="num">${fmtN(l.clicks)}<small class="muted">${fmtN(l.uniqueClicks)} noyob</small></td>
        <td class="num"><b>${l.leads}</b></td><td class="num">${l.cr != null ? `${String(l.cr).replace('.', ',')}%` : '—'}</td>
        <td class="num">${l.measures}</td><td class="num"><b>${l.won}</b></td>
        <td class="num nowrap">${l.revenue ? mln(l.revenue) : '—'}</td>
        <td class="num nowrap">${l.spend ? mln(l.spend) : '<span class="muted">—</span>'}</td>
        <td class="num nowrap">${l.cpl ? money(l.cpl) : '—'}</td>
        <td class="num"><span class="conv ${l.romi == null ? '' : l.romi >= 0 ? 'good' : 'low'}">${l.romi != null ? `${l.romi}%` : '—'}</span></td>
        <td class="nowrap"><button class="btn sm" type="button" data-open="${l.id}">Batafsil</button></td>
      </tr>`).join('') || '<tr><td colspan="12" class="muted">Hali havola yo‘q — chapdagi forma orqali birinchisini yarating</td></tr>'}</tbody>
    </table></div>
  </section>`;

  const form = root.querySelector('#ln-form');
  const preview = root.querySelector('#ln-preview');
  const upd = () => {
    const v = form.url.value.trim();
    if (!v) { preview.hidden = true; return; }
    const ch = d.channels[form.channel.value];
    const slug = (x) => x.trim().toLowerCase().replace(/['‘’`ʻʼ]/g, '').replace(/[^a-z0-9а-яё]+/gi, '_').replace(/^_+|_+$/g, '');
    const isTg = /^(https?:\/\/)?(t\.me|telegram\.me)\//i.test(v);
    const url = (/^https?:\/\//i.test(v) ? v : `https://${v}`).replace(/\?.*$/, '');
    const p = isTg ? '?start=ad_ln<kod>' : `?utm_source=${ch.utm_source}&utm_medium=${ch.utm_medium}${form.campaign.value ? `&utm_campaign=${slug(form.campaign.value)}` : ''}${form.content.value ? `&utm_content=${slug(form.content.value)}` : ''}&airo=<kod>`;
    preview.hidden = false;
    preview.innerHTML = `<small class="muted">Mijoz shu yerga boradi:</small><code>${esc(url + p)}</code>`;
  };
  form.oninput = upd;
  root.querySelectorAll('[data-dom]').forEach((b) => (b.onclick = () => {
    form.url.value = b.dataset.dom;
    if (b.dataset.dom.startsWith('t.me/')) form.channel.value = 'telegram';
    upd(); form.campaign.focus();
  }));
  form.onsubmit = (e) => {
    e.preventDefault();
    act(form.querySelector('[type=submit]'), async () => {
      const v = Object.fromEntries(new FormData(form));
      const l = await api.post('/crm/links', v);
      try { await navigator.clipboard.writeText(l.shortUrl); } catch { /* */ }
      toast('Havola yaratildi va nusxalandi');
      lastCreated = l;
      await ctx.refresh();
    });
  };
  root.querySelector('#ln-base')?.addEventListener('submit', (e) => {
    e.preventDefault();
    act(e.target.querySelector('button'), async () => { await api.put('/crm/links-settings', { shortBase: e.target.shortBase.value }); toast('Saqlandi'); ctx.refresh(); });
  });
  bindCopy(root);
  root.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => openLink(Number(b.dataset.open), ctx)));
}

function bindCopy(scope) {
  scope.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = async () => {
    const el = scope.querySelector(b.dataset.copy);
    try { await navigator.clipboard.writeText(el.textContent); toast('Nusxalandi'); } catch { toast('Nusxalab bo‘lmadi — qo‘lda belgilang'); }
  }));
  scope.querySelectorAll('[data-copy-text]').forEach((b) => (b.onclick = async (e) => {
    e.stopPropagation();
    try { await navigator.clipboard.writeText(b.dataset.copyText); toast('Nusxalandi'); } catch { toast('Nusxalab bo‘lmadi'); }
  }));
}

async function openLink(id, ctx) {
  const r = await api.get(`/crm/links/${id}`);
  const l = r.link;
  const max = Math.max(1, ...r.daily.map((x) => x.clicks));
  const body = `
    <div class="ln-detail">
      <div class="ln-short"><b class="mono">${esc(l.shortUrl)}</b><button class="btn sm" type="button" data-copy-text="${esc(l.shortUrl)}">Nusxalash</button></div>
      <code class="ln-full">${esc(l.fullUrl)}</code>
      <div class="crm-stats an-kpis sm">
        <div><span>Klik</span><b>${fmtN(l.clicks)}</b><small>${fmtN(l.uniqueClicks)} noyob</small></div>
        <div><span>Lid</span><b>${l.leads}</b><small>${l.cr != null ? `${String(l.cr).replace('.', ',')}%` : '—'}</small></div>
        <div><span>Sotuv</span><b>${l.won}</b><small>${mln(l.revenue)}</small></div>
      </div>
      <h3 class="an-sub">30 kun: kliklar <span class="legend"><i class="lg-a"></i>Klik <i class="lg-b"></i>Lid</span></h3>
      <div class="an-chart sm" style="--n:${r.daily.length}">${r.daily.map((x) => `<div class="an-col" data-tip="${dShort(x.date)}: ${x.clicks} klik, ${x.leads} lid"><span class="an-bars"><i class="a" style="height:${(x.clicks / max) * 100}%"></i><i class="b" style="height:${(x.leads / max) * 100}%"></i></span></div>`).join('')}</div>
      <form id="ln-edit" class="ln-fields">
        <label class="field">Nomi<input name="name" value="${esc(l.name)}"></label>
        <label class="field">Xarajat, so‘m<input name="spend" inputmode="numeric" value="${l.spend || ''}" placeholder="0"></label>
        <label class="field">Kampaniya (utm_campaign)<input name="campaign" value="${esc(l.utm.campaign || '')}"></label>
        <label class="field">E’lon (utm_content)<input name="content" value="${esc(l.utm.content || '')}"></label>
        <div class="xc-actions"><button class="btn danger" type="button" data-del>${l.leads ? 'Arxivlash' : 'O‘chirish'}</button>
          ${l.active ? '' : '<button class="btn" type="button" data-activate>Qayta yoqish</button>'}
          <button class="btn primary" type="submit">Saqlash</button></div>
      </form>
      <h3 class="an-sub">Shu havoladan kelgan lidlar (${r.leads.length})</h3>
      <ul class="ln-leads">${r.leads.map((x) => `<li><b>${esc(x.name)}</b> <span class="muted">${esc(x.item)}</span><span class="st-pill" style="--sc:${STAGE_COLORS[x.stage] || '#94A3B8'}">${esc(x.stageName)}</span><small class="muted">${fmtDT(x.created_at)}</small></li>`).join('') || '<li class="muted">Hali lid yo‘q</li>'}</ul>
    </div>`;
  const dr = openDrawer({ title: l.name, render: (el) => {
    el.innerHTML = body;
    bindCopy(el);
    const f = el.querySelector('#ln-edit');
    f.onsubmit = (e) => {
      e.preventDefault();
      act(f.querySelector('[type=submit]'), async () => { await api.patch(`/crm/links/${id}`, Object.fromEntries(new FormData(f))); toast('Saqlandi'); dr.close(); ctx.refresh(); });
    };
    el.querySelector('[data-del]').onclick = (e) => {
      if (!window.confirm(l.leads ? 'Havola arxivlansinmi? Kliklar to‘xtatiladi, statistika saqlanadi.' : 'Havola o‘chirilsinmi?')) return;
      act(e.currentTarget, async () => { const x = await api.del(`/crm/links/${id}`); toast(x.archived ? 'Arxivlandi' : 'O‘chirildi'); dr.close(); ctx.refresh(); });
    };
    el.querySelector('[data-activate]')?.addEventListener('click', (e) => act(e.currentTarget, async () => { await api.patch(`/crm/links/${id}`, { active: true }); toast('Yoqildi'); dr.close(); ctx.refresh(); }));
  } });
}
