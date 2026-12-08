// Reklama: Meta Ads (Facebook/Instagram — Marketing API orqali) va Telegram Ads (deep-link + qo'lda xarajat)
import { api } from '../api.js';
import { esc, money, mln, toast, act, openModal, icons, tone, ic } from '../ui.js';
import { renderLinks } from './ads-links.js';

export const adsMeta = { label: 'Reklama', sub: ['Meta Ads', 'Telegram Ads', 'Havolalar (UTM)'], current: () => ['meta', 'telegram', 'links'].indexOf(st.tab) };

const st = { tab: 'meta' };
const OBJ = { OUTCOME_LEADS: 'Lidlar', OUTCOME_ENGAGEMENT: 'Faollik', OUTCOME_TRAFFIC: 'Trafik', OUTCOME_SALES: 'Sotuv', OUTCOME_AWARENESS: 'Tanilish', MESSAGES: 'Xabarlar' };
const num = (n) => (n == null ? '—' : money(n));
const som = (n) => (n == null ? '—' : n >= 1_000_000 ? `${mln(n)}` : `${money(n)}`);
const adsTabs = () => `<div class="seg" role="tablist">${[['meta', 'megaphone', 'Meta Ads'], ['telegram', 'plane', 'Telegram Ads'], ['links', 'link', 'Havolalar (UTM)']]
  .map(([k, i, l]) => `<button type="button" class="${st.tab === k ? 'on' : ''}" data-tab="${k}" role="tab" aria-selected="${st.tab === k}">${ic(i)}<span>${l}</span></button>`).join('')}</div>`;
const isMobile = () => document.documentElement.classList.contains('m');

export async function renderAds(root, ctx) {
  const sub = sessionStorage.getItem('sub:reklama');
  if (sub !== null) { st.tab = ['meta', 'telegram', 'links'][Number(sub)] || 'meta'; sessionStorage.removeItem('sub:reklama'); }
  if (st.tab === 'links') {
    // Reklama havolalari (UTM + qisqa redirect) — shu bo'limning uchinchi tabi
    await renderLinks(root, ctx, () => `${ctx.topbar()}<div class="page-head"><div><h1>Reklama</h1><p>Har bir reklama uchun qisqa havola: qaysi reklamadan nechta klik, lid va sotuv kelgani</p></div>
      <div class="ads-head-actions">${adsTabs()}</div></div>`);
    root.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { st.tab = b.dataset.tab; ctx.refresh(); }));
    return;
  }
  const [d, tips] = await Promise.all([api.get('/ads'), api.get('/agent/suggestions?scope=ads').catch(() => [])]);
  const list = d[st.tab];
  const t = d.totals[st.tab];
  const cpl = t.leads ? Math.round(t.spend / t.leads) : null;
  const roi = t.spend ? Math.round(((t.revenue - t.spend) / t.spend) * 100) : null;
  const canSettings = ctx.me.permissions.includes('settings');
  const maxCpl = Math.max(1, ...list.map((c) => c.cpl || 0));

  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head">
    <div><h1>Reklama</h1><p>${st.tab === 'meta' ? `Facebook va Instagram kampaniyalari${d.lastSync ? ` · yangilangan: ${new Date(d.lastSync).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}` : 'Telegram kanallaridagi reklamalar — bot havolasi orqali kuzatiladi'}</p></div>
    <div class="ads-head-actions">
      ${adsTabs()}
      ${st.tab === 'meta' && d.metaConnected ? `<button class="btn primary sm" id="ads-sync" type="button">${ic('refresh')} Meta’dan yangilash</button>` : ''}
      ${st.tab === 'telegram' ? '<button class="btn primary sm" id="tg-add" type="button">+ Kampaniya</button>' : ''}
    </div>
  </div>

  ${st.tab === 'meta' && !d.metaConnected ? `<div class="ib-banner">ℹ️ <span>Reklama kabineti ulanmagan — quyida faqat saqlangan/demo ma’lumotlar.${canSettings ? ' <a href="#/sozlamalar">Sozlamalar → Meta</a> bo‘limida Ad Account ID va token kiriting.' : ''}</span></div>` : ''}
  ${st.tab === 'telegram' ? `<div class="ib-banner">ℹ️ <span>Telegram Ads’ning ochiq API’si yo‘q, shuning uchun har bir kampaniyaga alohida <b>bot havolasi</b> beriladi. Reklamada shu havolani qo‘ying: kim bosib botga kirsa va yozsa yoki buyurtma bersa — lid shu kampaniyaga yoziladi. Xarajat va ko‘rishlarni ads.telegram.org kabinetidan qo‘lda kiriting.</span></div>` : ''}

  <div class="kpis">
    <div class="kpi"><span>Xarajat</span><strong>${som(t.spend)}</strong><small>${st.tab === 'meta' ? 'Oxirgi 30 kun' : 'Kiritilgan jami'}</small></div>
    <div class="kpi"><span>Lidlar</span><strong>${t.leads}</strong><small>${cpl ? `1 lid ≈ ${money(cpl)} so‘m` : 'Hali lid yo‘q'}</small></div>
    <div class="kpi"><span>Shartnomalar</span><strong>${t.contracts}</strong><small>${t.leads ? `Konversiya ${Math.round((t.contracts / t.leads) * 100)}%` : '—'}</small></div>
    <div class="kpi"><span title="Sotuvga (70% avans) yetgan bitimlar summasi">Sotuv summasi (ROI)</span><strong>${som(t.revenue)}</strong><small class="${roi != null && roi < 0 ? 'text-red' : ''}">${roi == null ? '—' : `ROI ${roi > 0 ? '+' : ''}${roi}%`}</small></div>
  </div>

  ${st.tab === 'meta' && tips.length ? `<section class="card ads-tips">
    <div style="display:flex;align-items:center;gap:10px"><span class="ai-icon" style="color:var(--primary)">${icons.spark}</span><h2 class="sm">AI agent tavsiyalari</h2></div>
    <div class="tips">${tips.map((t) => `<div class="tip">
      <span class="eyebrow" style="color:${tone(t.tone)}">${esc(t.kind)}</span><p>${esc(t.text)}</p>
      <div class="row"><button class="btn primary sm" data-tip="${t.id}">${esc(t.action_label)}</button><button class="btn sm" data-later="${t.id}">Keyinroq</button></div>
    </div>`).join('')}</div>
  </section>` : ''}

  <section class="card ads-card">
    ${list.length ? (isMobile() ? list.map((c) => mobileCard(c, d)).join('') : `<div class="table-wrap"><table class="ads-table">
      <thead><tr>
        <th>Kampaniya</th><th>Holat</th>
        ${st.tab === 'meta' ? '<th class="r">Kunlik byudjet</th>' : '<th>Bot havolasi</th>'}
        <th class="r">Xarajat</th><th class="r">${st.tab === 'meta' ? 'Ko‘rishlar' : 'Botga kirgan'}</th>
        ${st.tab === 'meta' ? '<th class="r">CTR</th>' : ''}
        <th class="r">Lidlar</th><th>1 lid narxi</th><th class="r" title="Shartnoma bosqichiga yetganlar (sotuvlar bilan)">Shartnoma</th><th class="r" title="Sotuvga yetgan bitimlar summasi">Sotuv summasi</th>${st.tab === 'telegram' ? '<th></th>' : ''}
      </tr></thead>
      <tbody>${list.map((c) => row(c, d, maxCpl)).join('')}</tbody>
    </table></div>`) : `<p class="empty">${st.tab === 'meta' ? (d.metaConnected ? 'Kampaniyalar yo‘q. «Meta’dan yangilash» tugmasini bosing.' : 'Kampaniyalar yo‘q.') : 'Hali Telegram kampaniyasi yo‘q. «+ Kampaniya» tugmasini bosing — bot havolasi tayyorlanadi.'}</p>`}
  </section>
  <p class="muted ads-note">«Lidlar» — CRM’ga shu kampaniyadan tushgan mijozlar${st.tab === 'meta' ? ' (Meta hisoblagani kattaroq bo‘lsa, o‘sha ko‘rsatiladi)' : ''}. Shartnoma va daromad — CRM va buyurtmalardan avtomatik.</p>`;

  root.querySelectorAll('[data-tip]').forEach((b) => (b.onclick = () => act(b, async () => {
    const r = await api.post(`/agent/suggestions/${b.dataset.tip}/execute`); toast(r.message); ctx.refresh();
  })));
  root.querySelectorAll('[data-later]').forEach((b) => (b.onclick = () => act(b, async () => {
    await api.post(`/agent/suggestions/${b.dataset.later}/dismiss`); toast('Tavsiya 24 soatga yashirildi'); ctx.refresh();
  })));
  root.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { st.tab = b.dataset.tab; ctx.refresh(); }));
  root.querySelector('#ads-sync')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    const r = await api.post('/ads/meta/sync');
    toast(`${r.synced} ta kampaniya yangilandi`);
    ctx.refresh();
  }));
  root.querySelectorAll('[data-toggle]').forEach((inp) => (inp.onchange = () => act(inp, async () => {
    const status = inp.checked ? 'ACTIVE' : 'PAUSED';
    const id = inp.dataset.toggle;
    try {
      if (st.tab === 'meta') await api.post(`/ads/meta/${id}/status`, { status });
      else await api.patch(`/ads/telegram/${id}`, { status });
      toast(status === 'ACTIVE' ? 'Kampaniya yoqildi' : 'Kampaniya to‘xtatildi');
    } catch (e) { inp.checked = !inp.checked; throw e; }
    ctx.refresh();
  })));
  root.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('Havola nusxalandi'); } catch { prompt('Havolani nusxalang:', b.dataset.copy); }
  }));
  root.querySelector('#tg-add')?.addEventListener('click', () => openModal({
    title: 'Telegram reklama kampaniyasi',
    submitText: 'Yaratish',
    fields: [
      { name: 'name', label: 'Nomi (masalan: «Uy-joy» kanali, dekabr)', required: true },
      { name: 'spend', label: 'Xarajat, so‘m', type: 'number', half: true },
      { name: 'impressions', label: 'Ko‘rishlar', type: 'number', half: true },
      { name: 'notes', label: 'Izoh (kanal, post havolasi)', type: 'textarea' },
    ],
    onSubmit: async (v) => {
      const r = await api.post('/ads/telegram', { ...v, spend: Number(v.spend || 0), impressions: Number(v.impressions || 0) });
      toast(d.botUsername ? `Havola tayyor: t.me/${d.botUsername}?start=ad_${r.code}` : 'Kampaniya yaratildi');
      ctx.refresh();
    },
  }));
  root.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => {
    const c = list.find((x) => String(x.id) === b.dataset.edit);
    openModal({
      title: c.name,
      fields: [
        { name: 'name', label: 'Nomi', value: c.name, required: true },
        { name: 'spend', label: 'Xarajat, so‘m', type: 'number', value: c.spend, half: true },
        { name: 'impressions', label: 'Ko‘rishlar', type: 'number', value: c.impressions, half: true },
        { name: 'notes', label: 'Izoh', type: 'textarea', value: c.notes || '' },
      ],
      onSubmit: async (v) => { await api.patch(`/ads/telegram/${c.id}`, v); toast('Saqlandi'); ctx.refresh(); },
    });
  }));
  root.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => act(b, async () => {
    const c = list.find((x) => String(x.id) === b.dataset.del);
    if (!confirm(`«${c.name}» kampaniyasini o‘chirasizmi? Lidlar CRM’da qoladi, faqat kampaniyaga bog‘lanishi olib tashlanadi.`)) return;
    await api.del(`/ads/telegram/${c.id}`);
    toast('O‘chirildi'); ctx.refresh();
  })));
}

const link = (c, d) => (d.botUsername ? `https://t.me/${d.botUsername}?start=ad_${c.code}` : null);
const statusSwitch = (c) => `<label class="switch" title="${c.status === 'ACTIVE' ? 'To‘xtatish' : 'Yoqish'}"><input type="checkbox" data-toggle="${c.id}" ${c.status === 'ACTIVE' ? 'checked' : ''} aria-label="${esc(c.name)} — yoqish/to‘xtatish"><span></span><small>${c.status === 'ACTIVE' ? 'Faol' : 'To‘xtagan'}</small></label>`;
const leadsCell = (c) => {
  const n = Math.max(c.leads, c.platform_leads || 0);
  return `${n}${c.platform_leads && c.platform_leads !== c.leads ? `<small class="muted" title="CRM / Meta"> (${c.leads}/${c.platform_leads})</small>` : ''}`;
};
const cplCell = (c, maxCpl) => (c.cpl == null
  ? `<span class="${c.spend > 0 ? 'text-red' : 'muted'}">${c.spend > 0 ? 'lid yo‘q' : '—'}</span>`
  : `<span class="cpl"><span class="cpl-bar"><i style="width:${Math.max(6, Math.round((c.cpl / maxCpl) * 100))}%"></i></span>${money(c.cpl)}</span>`);

function row(c, d, maxCpl) {
  const l = link(c, d);
  return `<tr class="${c.status !== 'ACTIVE' ? 'paused' : ''}">
    <td><b>${esc(c.name)}</b><small class="muted">${c.platform === 'meta' ? esc(OBJ[c.objective] || c.objective || '') : esc(c.notes || '')}</small></td>
    <td>${statusSwitch(c)}</td>
    ${c.platform === 'meta' ? `<td class="r">${c.daily_budget ? money(c.daily_budget) : '—'}</td>`
      : `<td>${l ? `<button type="button" class="link-chip" data-copy="${esc(l)}" title="Nusxalash">ad_${esc(c.code)} ⧉</button>` : '<small class="muted">Bot ulanmagan</small>'}</td>`}
    <td class="r">${num(c.spend)}</td>
    <td class="r">${num(c.platform === 'meta' ? c.impressions : c.clicks)}</td>
    ${c.platform === 'meta' ? `<td class="r">${c.ctr == null ? '—' : `${String(c.ctr).replace('.', ',')}%`}</td>` : ''}
    <td class="r">${leadsCell(c)}</td>
    <td>${cplCell(c, maxCpl)}</td>
    <td class="r">${c.contracts}</td>
    <td class="r">${c.revenue ? som(c.revenue) : '—'}</td>
    ${c.platform === 'telegram' ? `<td class="r nowrap"><button type="button" class="icon-btn" data-edit="${c.id}" aria-label="Tahrirlash">${ic('edit')}</button><button type="button" class="icon-btn" data-del="${c.id}" aria-label="O‘chirish">${ic('trash')}</button></td>` : ''}
  </tr>`;
}

function mobileCard(c, d) {
  const l = link(c, d);
  return `<div class="ad-m ${c.status !== 'ACTIVE' ? 'paused' : ''}">
    <div class="ad-m-top"><div><b>${esc(c.name)}</b><small class="muted">${c.platform === 'meta' ? esc(OBJ[c.objective] || '') : esc(c.notes || '')}</small></div>${statusSwitch(c)}</div>
    <div class="ad-m-grid">
      <div><small>Xarajat</small><b>${som(c.spend)}</b></div>
      <div><small>Lidlar</small><b>${Math.max(c.leads, c.platform_leads || 0)}</b></div>
      <div><small>1 lid</small><b class="${c.cpl == null && c.spend ? 'text-red' : ''}">${c.cpl == null ? (c.spend ? 'yo‘q' : '—') : money(c.cpl)}</b></div>
      <div><small>Shartnoma</small><b>${c.contracts}</b></div>
    </div>
    ${c.platform === 'telegram' ? `<div class="ad-m-foot">${l ? `<button type="button" class="link-chip" data-copy="${esc(l)}">ad_${esc(c.code)} ⧉</button>` : '<small class="muted">Bot ulanmagan</small>'}
      <span><button type="button" class="icon-btn" data-edit="${c.id}" aria-label="Tahrirlash">${ic('edit')}</button><button type="button" class="icon-btn" data-del="${c.id}" aria-label="O‘chirish">${ic('trash')}</button></span></div>` : ''}
  </div>`;
}
