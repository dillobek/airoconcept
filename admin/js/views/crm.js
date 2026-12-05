// CRM: sotuv voronkasi — "Lid dan 70% avansgacha" jarayoni (9 bosqich, 4 faza).
// Qoida: har bir faol kartada mas'ul + keyingi harakat + aniq muddat.
import { api } from '../api.js';
import { esc, mln, money, pct, icons, tone, toast, openModal, act, openDrawer, toLocalInput, toDateInput, fromLocalInput, fmtDT } from '../ui.js';

const TEMP = { hot: ['Issiq', 't-hot'], warm: ['Iliq', 't-warm'], cold: ['Sovuq', 't-cold'] };
const SLA_CLS = { late: 'sla-late', warn: 'sla-warn', ok: '' };
let query = '';
let filter = { mine: false, late: false };
let mStage = null; // telefonda tanlangan bosqich
const isMobile = () => document.documentElement.classList.contains('m');
let data = null;
let tips = [];
let me = null;
let drawer = null;
let drawerLead = null;

export const crmMeta = { label: 'CRM', sub: ['Voronka', 'Jarayon qo‘llanmasi', 'Yo‘qotilgan lidlar'] };

export async function renderCrm(root, ctx) {
  me = ctx.me;
  const sub = sessionStorage.getItem('sub:crm');
  if (sub !== null) {
    sessionStorage.removeItem('sub:crm');
    [data, tips] = await Promise.all([api.get('/crm/board'), api.get('/agent/suggestions?scope=crm')]);
    draw(root, ctx);
    if (sub === '1') openGuide();
    if (sub === '2') openLost();
    return;
  }
  [data, tips] = await Promise.all([api.get('/crm/board'), api.get('/agent/suggestions?scope=crm')]);
  draw(root, ctx);
  // ochiq lid kartasi bo'lsa — yangi ma'lumot bilan qayta chiziladi
  if (drawer?.isOpen() && drawerLead) drawer.rerender();
}

const stageOf = (id) => data.stages.find((s) => s.id === id) || { id, name: id === 'lost' ? 'Yo‘qotilgan' : id };
const nextStage = (id) => data.stages[data.stages.findIndex((s) => s.id === id) + 1];

function visibleLeads() {
  const q = query.trim().toLowerCase();
  return data.leads.filter((l) => (!q || [l.name, l.phone, l.item, l.source, l.region, l.manager_name].join(' ').toLowerCase().includes(q))
    && (!filter.mine || l.manager_id === me.id)
    && (!filter.late || l.sla.state === 'late'));
}

function draw(root, ctx) {
  const { stages, kpis } = data;
  const leads = visibleLeads();
  const diff = kpis.newDiff;

  root.innerHTML = `
  ${ctx.topbar(`<label class="search">${icons.search}<span class="sr-only">Qidiruv</span><input id="crm-search" placeholder="Mijoz, telefon, hudud yoki mahsulot" value="${esc(query)}"></label>`)}

  <div class="page-head">
    <div><h1>Sotuv voronkasi</h1><p>Lid dan 70% avansgacha · har bir kartada mas’ul, keyingi harakat va muddat</p></div>
    <div class="actions">
      <button class="btn" id="crm-guide" type="button">📘 Jarayon</button>
      <button class="btn primary" id="add-lead" type="button">+ Yangi lid</button>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi"><span>Yangi lidlar (bugun)</span><strong>${kpis.newToday}</strong><small>${diff === 0 ? 'Kechagi bilan teng' : `${diff > 0 ? '+' : ''}${diff} kechagiga nisbatan`}</small></div>
    <div class="kpi"><span>Lid → sotuv (90 kun)</span><strong>${String(kpis.conversion).replace('.', ',')}%</strong><small>70% avans tushganlar ulushi</small></div>
    <div class="kpi"><span>Oy savdosi (kirim)</span><strong>${mln(kpis.monthSales)}</strong><small>Rejaning ${pct(kpis.monthSales, kpis.monthPlan)}% · reja ${mln(kpis.monthPlan)}</small></div>
    <button type="button" class="kpi kpi-btn ${filter.late ? 'on' : ''}" id="kpi-late"><span>Muddati o‘tgan</span><strong class="${kpis.late ? 'text-red' : ''}">${kpis.late}</strong><small>${kpis.noNext ? `${kpis.noNext} tasida keyingi harakat yo‘q` : 'Bosib saralash'}</small></button>
  </div>

  <div class="crm-filters">
    <button type="button" class="ib-chip ${filter.mine ? 'on' : ''}" data-f="mine">Faqat meniki</button>
    <button type="button" class="ib-chip ${filter.late ? 'on' : ''}" data-f="late">Muddati o‘tganlar</button>
    <span class="muted crm-count">${leads.length} ta faol lid</span>
  </div>

  <div class="split crm-split">
    ${isMobile() ? mobileBoard(stages, leads) : `<div class="main board-wrap">
      <div class="board board-9">
        ${stages.map((st, i) => {
          const items = leads.filter((l) => l.stage === st.id);
          const total = items.reduce((a, l) => a + l.sum, 0);
          const phaseStart = i === 0 || stages[i - 1].phase !== st.phase;
          return `<section class="col ${st.id === 'won' ? 'col-won' : ''}" data-stage="${st.id}" aria-label="${esc(st.name)}">
            <div class="col-phase ${phaseStart ? '' : 'cont'}">${phaseStart ? `${st.phase} · ${esc(data.phases[st.phase])}` : '&nbsp;'}</div>
            <div class="col-head" title="${esc(st.goal)}">${esc(st.name)}<span>${items.length}</span></div>
            <div class="col-meta">${st.steps}-qadam · ${esc(st.slaText)}</div>
            ${total ? `<div class="col-sum">${mln(total)} so‘m</div>` : ''}
            ${items.map((l) => leadCard(l)).join('') || `<div class="empty">${st.id === 'won' ? '70% avans tushgach bu yerga o‘zi tushadi' : 'Lidni shu yerga sudrab olib keling'}</div>`}
          </section>`;
        }).join('')}
      </div>
    </div>`}

    <aside class="side" aria-label="AI agent">
      <div class="card">
        <div style="display:flex;align-items:center;gap:10px">
          <span class="ai-icon" style="color:var(--primary)">${icons.spark}</span>
          <h2 class="sm">AI agent tavsiyalari</h2>
        </div>
        <div class="tips">
        ${tips.map((t) => `
          <div class="tip">
            <span class="eyebrow" style="color:${tone(t.tone)}">${esc(t.kind)}</span>
            <p>${esc(t.text)}</p>
            <div class="row">
              <button class="btn primary sm" data-tip="${t.id}">${esc(t.action_label)}</button>
              <button class="btn sm" data-later="${t.id}">Keyinroq</button>
            </div>
          </div>`).join('') || '<p class="muted" style="margin:0;font-size:13px">Hozircha tavsiya yo‘q. Agent 10 daqiqalik qoida, muddatlar va follow-up’larni kuzatmoqda.</p>'}
        </div>
      </div>
    </aside>
  </div>`;

  bind(root, ctx);
}

/** Telefon: bosqich yorliqlari + tanlangan bosqich kartochkalari (to'liq kenglikda) */
function mobileBoard(stages, leads) {
  if (!mStage || !stages.some((s) => s.id === mStage)) mStage = (stages.find((s) => leads.some((l) => l.stage === s.id)) || stages[0]).id;
  const items = leads.filter((l) => l.stage === mStage);
  const total = items.reduce((a, l) => a + l.sum, 0);
  const st = stageOf(mStage);
  return `<div class="main m-board">
    <div class="stage-tabs" role="tablist" aria-label="Voronka bosqichlari">
      ${stages.map((s) => {
        const n = leads.filter((l) => l.stage === s.id).length;
        const late = leads.some((l) => l.stage === s.id && l.sla.state === 'late');
        return `<button type="button" role="tab" class="stab ${s.id === mStage ? 'on' : ''}" aria-selected="${s.id === mStage}" data-mstage="${s.id}"><span>${esc(s.name)}</span><b class="${late ? 'late' : ''}">${n}</b></button>`;
      }).join('')}
    </div>
    <div class="m-stage-info"><b>${st.steps}-qadam · ${esc(st.slaText)}</b> — ${esc(st.goal || '')}${total ? ` · ${mln(total)} so‘m` : ''}</div>
    <div class="m-list">
      ${items.map((l) => leadCard(l, nextStage(l.stage))).join('') || '<div class="empty">Bu bosqichda lid yo‘q</div>'}
    </div>
  </div>`;
}

function leadCard(l, next = null) {
  const [label, cls] = TEMP[l.temp] || TEMP.warm;
  const mobile = isMobile();
  const owner = l.manager_name ? l.manager_name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() : '?';
  let extra = '';
  if (l.stage === 'measure' && l.measure_at) extra = `<span class="chip-sm ${l.measure_confirmed ? 'ok' : ''}">📐 ${fmtDT(l.measure_at)} ${l.measure_confirmed ? '✓' : '· tasdiqlanmagan'}</span>`;
  else if (['offer', 'negotiation'].includes(l.stage)) extra = `<span class="chip-sm">Follow-up ${Math.min(l.followups, 4)}/4</span>`;
  else if (l.stage === 'contract' && l.order_total) {
    const p = pct(l.order_paid, l.order_total);
    extra = `<span class="chip-sm ${p >= 70 ? 'ok' : ''}">Avans ${p}% / 70%</span>`;
  } else if (l.stage === 'won' && l.order_number) extra = `<span class="chip-sm ok">${esc(l.order_number)} · ishlab chiqarishda</span>`;
  else if (l.attempts) extra = `<span class="chip-sm">📞 ${l.attempts} urinish</span>`;
  return `<article class="lead ${SLA_CLS[l.sla.state] || ''}" ${mobile ? '' : 'draggable="true"'} data-lead="${l.id}" tabindex="0" aria-label="${esc(l.name)}, ${esc(l.item)}. Ochish uchun Enter">
    <div class="lead-top"><b>${esc(l.name)}</b><span class="tag ${cls}">${label}</span></div>
    <p class="lead-item">${esc(l.item)}${l.region ? ` · <span class="muted">${esc(l.region)}</span>` : ''}</p>
    ${l.stage !== 'won' ? `<div class="lead-next ${l.sla.state}">${l.next_action ? `→ ${esc(l.next_action)}` : '→ <i>Keyingi harakat yo‘q</i>'}${l.next_action_at ? `<time>${fmtDT(l.next_action_at)}</time>` : ''}</div>` : ''}
    ${l.sla.text && l.sla.state !== 'ok' ? `<span class="wait-pill ${l.sla.state}">⏱ ${esc(l.sla.text)}</span>` : ''}
    ${extra}
    <div class="lead-foot"><span class="owner-av" title="Mas’ul: ${esc(l.manager_name || 'belgilanmagan')}">${esc(owner)}</span><span class="src">${esc(l.source)}</span>${l.sum ? `<b>~${mln(l.sum)}</b>` : ''}</div>
    ${mobile && next && next.id !== 'won' ? `<div class="lead-actions"><button type="button" class="btn sm" data-next="${l.id}" data-to="${next.id}">Keyingi: ${esc(next.name)} →</button></div>` : ''}
  </article>`;
}

function bind(root, ctx) {
  const search = root.querySelector('#crm-search');
  search.oninput = () => {
    query = search.value;
    const pos = search.selectionStart;
    draw(root, ctx);
    const el = root.querySelector('#crm-search');
    el.focus(); el.setSelectionRange(pos, pos);
  };
  root.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => { filter[b.dataset.f] = !filter[b.dataset.f]; draw(root, ctx); }));
  root.querySelector('#kpi-late').onclick = () => { filter.late = !filter.late; draw(root, ctx); };
  root.querySelector('#crm-guide').onclick = () => openGuide();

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
      toast(`${v.name} voronkaga qo‘shildi — 10 daqiqa ichida qo‘ng‘iroq qiling`);
      await ctx.refresh();
      openLead(l.id, ctx);
    },
  });

  root.querySelectorAll('[data-tip]').forEach((b) => (b.onclick = () => act(b, async () => {
    const r = await api.post(`/agent/suggestions/${b.dataset.tip}/execute`);
    toast(r.message);
    ctx.refresh();
  })));
  root.querySelectorAll('[data-later]').forEach((b) => (b.onclick = () => act(b, async () => {
    await api.post(`/agent/suggestions/${b.dataset.later}/dismiss`);
    toast('Tavsiya 24 soatga yashirildi');
    ctx.refresh();
  })));

  // Telefon: bosqich yorliqlari va "keyingi bosqich" tugmasi
  root.querySelectorAll('[data-mstage]').forEach((b) => (b.onclick = () => { mStage = b.dataset.mstage; draw(root, ctx); }));
  root.querySelector('.stab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  root.querySelectorAll('[data-next]').forEach((b) => (b.onclick = () => moveTo(Number(b.dataset.next), b.dataset.to, ctx, b)));

  // Drag & drop: bosqichni o'zgartirish (darvozalar serverda tekshiriladi)
  root.querySelectorAll('.lead').forEach((card) => {
    card.addEventListener('dragstart', (e) => { card.classList.add('dragging'); e.dataTransfer.setData('text/plain', card.dataset.lead); });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));
    card.addEventListener('click', (e) => { if (!e.target.closest('button')) openLead(Number(card.dataset.lead), ctx); });
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter') openLead(Number(card.dataset.lead), ctx); });
  });
  root.querySelectorAll('.col').forEach((col) => {
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drag-over'); });
    col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
    col.addEventListener('drop', async (e) => {
      e.preventDefault();
      col.classList.remove('drag-over');
      const id = Number(e.dataTransfer.getData('text/plain'));
      const lead = data.leads.find((l) => l.id === id);
      if (!lead || lead.stage === col.dataset.stage) return;
      moveTo(id, col.dataset.stage, ctx);
    });
  });
}

/** Bosqichga o'tkazish. Kerakli maydon yetishmasa — lid kartasi ochiladi va nima to'ldirish kerakligi aytiladi */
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
// Lid kartasi (yon panel)
// =====================================================================================
function openLead(id, ctx, hint = null) {
  drawerLead = id;
  drawer = openDrawer({
    title: 'Lid kartasi',
    onClose: () => { drawerLead = null; },
    render: (el, d) => renderLead(el, d, id, ctx, hint),
  });
}

async function renderLead(el, dr, id, ctx, hint) {
  const r = await api.get(`/crm/leads/${id}`);
  const l = r.lead;
  dr.setTitle(l.name);
  const st = stageOf(l.stage);
  const idx = data.stages.findIndex((s) => s.id === l.stage);
  const next = nextStage(l.stage);
  const tips = data.playbook.filter((p) => p.stages.includes(l.stage));
  const staffOpt = (sel, pos) => `<option value="">— belgilanmagan —</option>${data.staff.filter((u) => !pos || pos.includes(u.position) || u.id === sel)
    .map((u) => `<option value="${u.id}" ${u.id === sel ? 'selected' : ''}>${esc(u.name)}${u.positionName ? ` · ${esc(u.positionName)}` : ''}</option>`).join('')}`;
  const showMeasure = idx >= 1 || l.stage === 'lost';
  const showDesign = idx >= 3 || l.stage === 'lost';
  const o = r.order;
  const need70 = o ? Math.max(0, Math.round(o.total * data.advanceShare) - o.paid) : 0;

  el.innerHTML = `
  ${hint?.msg ? `<div class="lead-alert">⚠️ ${esc(hint.msg)}</div>` : ''}
  <div class="lead-hero">
    <div>
      <div class="lead-hero-top"><span class="pill ${l.stage === 'lost' ? 'p-late' : l.stage === 'won' ? 'p-ok' : 'p-today'}">${esc(st.name)}</span>
        <span class="tag ${(TEMP[l.temp] || TEMP.warm)[1]}">${(TEMP[l.temp] || TEMP.warm)[0]}</span><span class="muted">${esc(l.source)}</span></div>
      <p class="lead-hero-item">${esc(l.item)}</p>
      ${l.phone ? `<a class="lead-phone" href="tel:${esc(l.phone.replace(/\s/g, ''))}">📞 ${esc(l.phone)}</a>` : '<span class="muted">Telefon yo‘q</span>'}
      ${r.conversation ? ` · <a href="#/yozishmalar" class="lead-phone">💬 Yozishma</a>` : ''}
    </div>
    ${l.sla.text && l.sla.state !== 'ok' ? `<span class="wait-pill ${l.sla.state}">⏱ ${esc(l.sla.text)}</span>` : ''}
  </div>

  ${l.stage === 'lost' ? `<section class="lp-sec"><div class="lost-box">Yo‘qotilgan: <b>${esc(data.lostReasons[l.lost_reason] || 'sabab yo‘q')}</b>${l.lost_note ? ` — ${esc(l.lost_note)}` : ''}
    <button class="btn sm" type="button" id="lp-reopen">Qayta ochish</button></div></section>` : `
  <section class="lp-sec">
    <ol class="stepper" aria-label="Jarayon bosqichlari">${data.stages.map((s, i) => `<li class="${i < idx ? 'done' : i === idx ? 'cur' : ''}" title="${esc(s.name)}"><span>${i + 1}</span><em>${esc(s.name)}</em></li>`).join('')}</ol>
    <div class="stage-card">
      <div class="stage-card-head"><b>${st.steps}-qadam · ${esc(st.name)}</b><span class="muted">Mas’ul: ${esc(st.owners.join(' + '))} · ${esc(st.slaText)}</span></div>
      <p>${esc(st.todo)}</p>
      ${tips.length ? `<ul class="playbook">${tips.map((p) => `<li><b>${esc(p.when)}</b> → ${esc(p.then)}</li>`).join('')}</ul>` : ''}
    </div>
  </section>`}

  ${l.stage !== 'lost' && l.stage !== 'won' ? `
  <section class="lp-sec">
    <h3>Keyingi harakat <small class="muted">— mas’ul + harakat + muddat</small></h3>
    <form id="lp-next" class="lp-grid">
      <label class="field">Mas’ul menejer<select name="manager_id">${staffOpt(l.manager_id, ['sales', 'head', 'project'])}</select></label>
      <label class="field">Muddat<input type="datetime-local" name="next_action_at" value="${toLocalInput(l.next_action_at)}" required></label>
      <label class="field span2">Harakat<input name="next_action" value="${esc(l.next_action || '')}" placeholder="Masalan: o‘lchov sanasini kelishish" required></label>
      <div class="span2 lp-actions"><button class="btn primary sm" type="submit">Saqlash</button></div>
    </form>
  </section>

  <section class="lp-sec">
    <h3>Aloqa natijasini qayd qilish</h3>
    <div class="outcomes">
      <button type="button" class="oc" data-oc="talked">✅ Gaplashildi</button>
      <button type="button" class="oc" data-oc="no_answer">📵 Ko‘tarmadi${l.attempts ? ` <small>(${l.attempts})</small>` : ''}</button>
      <button type="button" class="oc" data-oc="message">✉️ Xabar yuborildi</button>
      <button type="button" class="oc" data-oc="meeting">🤝 Uchrashuv bo‘ldi</button>
      <button type="button" class="oc" data-oc="postponed">⏸ Keyinga qoldirildi</button>
      <button type="button" class="oc" data-oc="note">📝 Izoh</button>
    </div>
    <form id="lp-oc" class="lp-grid" hidden>
      <input type="hidden" name="outcome">
      <div class="span2 postpone-row" hidden>Remont tayyor emas — qachon qayta bog‘lanamiz?
        ${data.postponeDays.map((d, i) => `<label class="chip-radio"><input type="radio" name="postponeDays" value="${d}" ${i === 0 ? 'checked' : ''}> ${d} kun</label>`).join('')}</div>
      <label class="field span2">Izoh<textarea name="text" rows="2" placeholder="Nima kelishildi? E’tiroz bo‘lsa — qanday javob berildi?"></textarea></label>
      <label class="field oc-next">Keyingi harakat<input name="nextAction" placeholder="Bo‘sh qolsa — jarayon bo‘yicha avtomatik"></label>
      <label class="field oc-next">Muddat<input type="datetime-local" name="nextActionAt"></label>
      <div class="span2 lp-actions"><button class="btn" type="button" id="lp-oc-cancel">Bekor</button><button class="btn primary sm" type="submit">Qayd qilish</button></div>
    </form>
  </section>` : ''}

  <section class="lp-sec">
    <h3>Ma’lumotlar</h3>
    <form id="lp-info" class="lp-grid">
      <label class="field">Ism<input name="name" value="${esc(l.name)}" required></label>
      <label class="field">Telefon<input name="phone" value="${esc(l.phone || '')}" placeholder="+998"></label>
      <label class="field span2">Buyurtma (mebel turi)<input name="item" value="${esc(l.item)}" required></label>
      <label class="field">Hudud / manzil<input name="region" value="${esc(l.region || '')}" placeholder="Andijon sh., Asaka…"></label>
      <label class="field">Byudjet (so‘m)<input name="budget" type="number" min="0" value="${l.budget || ''}"></label>
      <label class="field">Mebel kerak bo‘lgan muddat<input name="wanted_by" type="date" value="${toDateInput(l.wanted_by)}"></label>
      <label class="field">Tayyorlik<select name="readiness"><option value="">—</option>${Object.entries(data.readiness).map(([k, v]) => `<option value="${k}" ${l.readiness === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      <label class="field">Holati<select name="temp">${Object.entries(TEMP).map(([k, [v]]) => `<option value="${k}" ${l.temp === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="field">Manba<select name="source">${data.sources.map((s) => `<option ${l.source === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      ${showMeasure ? `
      <div class="span2 lp-sub">📐 O‘lchov</div>
      <label class="field">Sana va vaqt<input type="datetime-local" name="measure_at" value="${toLocalInput(l.measure_at)}"></label>
      <label class="field">O‘lchovchi<select name="measurer_id">${staffOpt(l.measurer_id, ['measurer', 'project'])}</select></label>
      <label class="field span2">O‘lchov manzili<input name="measure_address" value="${esc(l.measure_address || '')}" placeholder="Ko‘cha, uy, mo‘ljal"></label>
      <label class="check-row span2"><input type="checkbox" name="measure_confirmed" ${l.measure_confirmed ? 'checked' : ''}> Mijoz o‘lchov vaqtini tasdiqladi (1 kun oldin)</label>
      <label class="field span2">O‘lchov natijasi va fayllar (havola, izoh)<textarea name="measure_files" rows="2" placeholder="O‘lchamlar, foto/video havolasi, xona holati, mijoz istaklari">${esc(l.measure_files || '')}</textarea></label>` : ''}
      ${showDesign ? `
      <div class="span2 lp-sub">🎨 Dizayn va taklif</div>
      <label class="field">Dizayner<select name="designer_id">${staffOpt(l.designer_id, ['designer', 'constructor'])}</select></label>
      <label class="field">Taklif / shartnoma summasi (so‘m)<input name="sum" type="number" min="0" value="${l.sum || ''}"></label>` : ''}
      <label class="field span2">Izoh<textarea name="note" rows="2">${esc(l.note || '')}</textarea></label>
      <div class="span2 lp-actions"><button class="btn primary sm" type="submit">Ma’lumotlarni saqlash</button></div>
    </form>
  </section>

  ${o ? `
  <section class="lp-sec">
    <h3>Shartnoma va to‘lov — ${esc(o.number)}</h3>
    <div class="pay-box">
      <div class="row"><span>Shartnoma summasi</span><b>${money(o.total)} so‘m</b></div>
      <div class="row"><span>To‘langan</span><b>${money(o.paid)} so‘m (${pct(o.paid, o.total)}%)</b></div>
      <div class="bar70"><i style="width:${Math.min(100, pct(o.paid, o.total))}%"></i><span class="m70" title="70% avans chegarasi"></span></div>
      <p class="muted" style="margin:4px 0 0;font-size:12px">${o.advanceOk ? `✅ 70% avans tushgan — ishlab chiqarishda: <b>${esc(o.stageName)}</b>` : `70% avansgacha <b>${money(need70)} so‘m</b> yetishmaydi — ishlab chiqarish boshlanmaydi`}</p>
    </div>
    ${o.rest > 0 ? `<form id="lp-pay" class="lp-grid">
      <label class="field">Summa (so‘m)<input name="amount" type="number" min="1" value="${need70 || o.rest}" required></label>
      <label class="field">To‘lov turi<select name="method"><option value="karta">Karta / o‘tkazma</option><option value="naqd">Naqd</option></select></label>
      <div class="span2 lp-actions"><button class="btn primary sm" type="submit">${o.advanceOk ? 'To‘lovni qabul qilish' : 'Avansni qabul qilish'}</button></div>
    </form>` : ''}
  </section>` : ''}

  ${l.stage !== 'lost' && l.stage !== 'won' ? `
  <section class="lp-sec lp-move">
    ${next && next.id !== 'won' ? `<button class="btn primary" type="button" id="lp-next-stage">Keyingi bosqich: ${esc(next.name)} →</button>` : ''}
    ${l.stage === 'contract' ? '<span class="muted" style="font-size:13px">70% avans kiritilganda lid avtomatik «Sotuv» bo‘ladi va buyurtma ishlab chiqarishga o‘tadi.</span>' : ''}
    <div class="lp-move-row">
      <select id="lp-stage" aria-label="Bosqichni tanlash">${data.stages.filter((s) => s.id !== 'won').map((s) => `<option value="${s.id}" ${s.id === l.stage ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
      <button class="btn sm" type="button" id="lp-stage-go">O‘tkazish</button>
      <button class="btn sm danger" type="button" id="lp-lost">Yo‘qotildi…</button>
    </div>
  </section>` : ''}

  ${r.tasks.length ? `<section class="lp-sec"><h3>Vazifalar</h3><ul class="lp-tasks">${r.tasks.map((t) => `<li class="${t.done ? 'done' : new Date(t.due_at) < new Date() ? 'late' : ''}">
    <span>${t.done ? '✓' : '○'}</span><div>${esc(t.title)}<small>${esc(t.assignee_name || 'mas’ul yo‘q')} · ${fmtDT(t.due_at)}</small></div></li>`).join('')}</ul></section>` : ''}

  <section class="lp-sec">
    <h3>Tarix</h3>
    <ul class="timeline">${r.activities.map((a) => `<li class="tl-${esc(a.kind)}"><time>${fmtDT(a.created_at)}</time>
      <div><b>${esc(a.user_name || (a.kind === 'system' ? 'Tizim' : 'AI agent'))}</b> ${a.outcome && data.outcomes[a.outcome] ? `<span class="tl-oc">${esc(data.outcomes[a.outcome])}</span>` : ''}${a.text ? `<p>${esc(a.text)}</p>` : ''}</div></li>`).join('') || '<li class="muted">Hali yozuv yo‘q</li>'}</ul>
  </section>`;

  bindLead(el, dr, l, ctx, hint);
}

function bindLead(el, dr, l, ctx, hint) {
  const after = async (msg) => { if (msg) toast(msg); await ctx.refresh(); if (dr.isOpen()) await dr.rerender(); };

  el.querySelector('#lp-reopen')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    await api.patch(`/crm/leads/${l.id}`, { stage: 'contacted' }); await after('Lid qayta ochildi');
  }));

  const nf = el.querySelector('#lp-next');
  if (nf) nf.onsubmit = (e) => {
    e.preventDefault();
    act(nf.querySelector('[type=submit]'), async () => {
      await api.patch(`/crm/leads/${l.id}`, { manager_id: nf.manager_id.value || null, next_action: nf.next_action.value, next_action_at: fromLocalInput(nf.next_action_at.value) });
      await after('Keyingi harakat saqlandi');
    });
  };

  // Aloqa natijasi
  const of = el.querySelector('#lp-oc');
  el.querySelectorAll('[data-oc]').forEach((b) => (b.onclick = () => {
    const oc = b.dataset.oc;
    if (oc === 'no_answer') {
      return act(b, async () => { const r = await api.post(`/crm/leads/${l.id}/contact`, { outcome: 'no_answer' }); await after(`Qayd qilindi. Keyingi: ${r.next_action} (${fmtDT(r.next_action_at)})`); });
    }
    el.querySelectorAll('[data-oc]').forEach((x) => x.classList.toggle('on', x === b));
    of.hidden = false;
    of.outcome.value = oc;
    of.querySelector('.postpone-row').hidden = oc !== 'postponed';
    of.querySelectorAll('.oc-next').forEach((x) => { x.hidden = ['postponed', 'note'].includes(oc); });
    of.text.focus();
  }));
  if (of) {
    el.querySelector('#lp-oc-cancel').onclick = () => { of.hidden = true; el.querySelectorAll('[data-oc]').forEach((x) => x.classList.remove('on')); };
    of.onsubmit = (e) => {
      e.preventDefault();
      act(of.querySelector('[type=submit]'), async () => {
        const body = { outcome: of.outcome.value, text: of.text.value };
        if (of.outcome.value === 'postponed') body.postponeDays = Number(of.querySelector('[name=postponeDays]:checked')?.value || 30);
        if (of.nextAction.value.trim() && of.nextActionAt.value) { body.nextAction = of.nextAction.value; body.nextActionAt = fromLocalInput(of.nextActionAt.value); }
        const r = await api.post(`/crm/leads/${l.id}/contact`, body);
        await after(of.outcome.value === 'note' ? 'Izoh saqlandi' : `Qayd qilindi. Keyingi: ${r.next_action || '—'}`);
      });
    };
  }

  // Ma'lumotlar
  const inf = el.querySelector('#lp-info');
  inf.onsubmit = (e) => {
    e.preventDefault();
    act(inf.querySelector('[type=submit]'), async () => {
      const body = await collectInfo(inf);
      if (hint?.want) body.stage = hint.want;
      try {
        await api.patch(`/crm/leads/${l.id}`, body);
        hint = null;
        await after(body.stage ? `Saqlandi va «${stageOf(body.stage).name}» bosqichiga o‘tkazildi` : 'Saqlandi');
      } catch (err) {
        if (body.stage) { delete body.stage; await api.patch(`/crm/leads/${l.id}`, body); toast(`Saqlandi. ${err.message}`); await ctx.refresh(); await dr.rerender(); } else throw err;
      }
    });
  };

  const pf = el.querySelector('#lp-pay');
  if (pf) pf.onsubmit = (e) => {
    e.preventDefault();
    act(pf.querySelector('[type=submit]'), async () => {
      const r = await api.post(`/crm/leads/${l.id}/payment`, { amount: Number(pf.amount.value), method: pf.method.value });
      await after(r.stage === 'won' ? '🎉 70% avans tushdi — sotuv amalga oshdi, buyurtma ishlab chiqarishga topshirildi' : 'To‘lov qabul qilindi');
    });
  };

  el.querySelector('#lp-next-stage')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    const next = nextStage(l.stage);
    try {
      await api.patch(`/crm/leads/${l.id}`, { ...(await collectInfo(inf)), stage: next.id });
      await after(`«${next.name}» bosqichiga o‘tkazildi`);
    } catch (err) { toast(err.message); }
  }));
  el.querySelector('#lp-stage-go')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    const s = el.querySelector('#lp-stage').value;
    if (s === l.stage) return;
    await api.patch(`/crm/leads/${l.id}`, { stage: s });
    await after(`«${stageOf(s).name}» bosqichiga o‘tkazildi`);
  }));
  el.querySelector('#lp-lost')?.addEventListener('click', () => openModal({
    title: `${l.name} — yo‘qotildi`,
    fields: [
      { name: 'lostReason', label: 'Sabab', type: 'select', options: Object.entries(data.lostReasons).map(([value, label]) => ({ value, label })) },
      { name: 'lostNote', label: 'Izoh (nima bo‘ldi, keyin nima qilish mumkin)', type: 'textarea' },
    ],
    submitText: 'Yopish',
    onSubmit: async (v) => { await api.patch(`/crm/leads/${l.id}`, { stage: 'lost', ...v }); await after('Lid yo‘qotilganlar ro‘yxatiga o‘tdi'); },
  }));
}

async function collectInfo(f) {
  const v = (n) => f.elements[n];
  const body = {
    name: v('name').value, phone: v('phone').value, item: v('item').value, region: v('region').value, budget: v('budget').value || null,
    wanted_by: v('wanted_by').value || null, readiness: v('readiness').value || undefined, temp: v('temp').value, source: v('source').value, note: v('note').value,
  };
  if (v('measure_at')) Object.assign(body, {
    measure_at: fromLocalInput(v('measure_at').value), measurer_id: v('measurer_id').value || null, measure_address: v('measure_address').value,
    measure_confirmed: v('measure_confirmed').checked, measure_files: v('measure_files').value,
  });
  if (v('designer_id')) Object.assign(body, { designer_id: v('designer_id').value || null, sum: v('sum').value || 0 });
  return body;
}

// =====================================================================================
// Jarayon qo'llanmasi va yo'qotilgan lidlar
// =====================================================================================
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
          <ol class="guide-list">${list.map((s) => `<li><div><b>${esc(s.name)}</b> <span class="muted">· ${s.steps}-qadam · ${esc(s.slaText)}</span></div>
            <p>${esc(s.todo)}</p><small>Mas’ul: ${esc(s.owners.join(' + '))}</small></li>`).join('')}</ol>
        </section>`).join('')}
      <section class="lp-sec"><h3>Real holatlar va muqobil yo‘llar</h3>
        <ul class="playbook">${data.playbook.map((p) => `<li><b>${esc(p.when)}</b> → ${esc(p.then)}</li>`).join('')}</ul></section>
      <section class="lp-sec"><h3>Yo‘qotilgan lid sabablari</h3>
        <ol class="guide-reasons">${Object.values(data.lostReasons).map((r) => `<li>${esc(r)}</li>`).join('')}</ol></section>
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
      const r = await api.get('/crm/lost');
      const max = Math.max(1, ...r.reasons.map((x) => x.count));
      el.innerHTML = `
      <section class="lp-sec"><h3>Sabablar</h3>
        <div class="hbars">${r.reasons.map((x) => `<div class="hbar"><span class="hl">${esc(x.name)}</span><span class="ht"><i style="width:${(x.count / max) * 100}%;background:var(--c-expense)"></i></span><span class="hv">${x.count}</span></div>`).join('') || '<p class="muted">Yo‘q</p>'}</div>
      </section>
      <section class="lp-sec"><h3>So‘nggi yo‘qotilganlar</h3>
        <ul class="lp-tasks">${r.leads.map((l) => `<li><span>✕</span><div>${esc(l.name)} — ${esc(l.item)}<small>${esc(data.lostReasons[l.lost_reason] || 'sabab yo‘q')}${l.lost_note ? ` · ${esc(l.lost_note)}` : ''} · ${fmtDT(l.updated_at)}</small></div></li>`).join('')}</ul>
      </section>`;
    },
  });
}
