import { api } from '../api.js';
import { esc, mln, pct, icons, tone, toast, openModal, act } from '../ui.js';

const TEMP = { hot: ['Issiq', 't-hot'], warm: ['Iliq', 't-warm'], cold: ['Sovuq', 't-cold'] };
let query = '';
let mStage = null; // telefonda tanlangan bosqich
const isMobile = () => document.documentElement.classList.contains('m');
let data = null;
let tips = [];

export const crmMeta = { label: 'CRM', sub: ['Voronka', 'Mijozlar', 'Yozishmalar', 'Shartnomalar', 'Mening KPI'] };

export async function renderCrm(root, ctx) {
  [data, tips] = await Promise.all([api.get('/crm/board'), api.get('/agent/suggestions?scope=crm')]);
  draw(root, ctx);
}

function draw(root, ctx) {
  const { stages, kpis } = data;
  const q = query.trim().toLowerCase();
  const leads = data.leads.filter((l) => !q || [l.name, l.phone, l.item, l.source].join(' ').toLowerCase().includes(q));
  const diff = kpis.newDiff;

  root.innerHTML = `
  ${ctx.topbar(`<label class="search">${icons.search}<span class="sr-only">Qidiruv</span><input id="crm-search" placeholder="Mijoz, telefon yoki mahsulot" value="${esc(query)}"></label>`)}

  <div class="page-head">
    <div><h1>Sotuv voronkasi</h1><p>Instagram, Facebook, Telegram va saytdan kelgan barcha lidlar bir joyda</p></div>
    <div class="actions"><button class="btn primary" id="add-lead">+ Yangi lid</button></div>
  </div>

  <div class="kpis">
    <div class="kpi"><span>Yangi lidlar (bugun)</span><strong>${kpis.newToday}</strong><small>${diff === 0 ? 'Kechagi bilan teng' : `${diff > 0 ? '+' : ''}${diff} kechagiga nisbatan`}</small></div>
    <div class="kpi"><span>Konversiya</span><strong>${String(kpis.conversion).replace('.', ',')}%</strong><small>Lidlardan shartnomaga</small></div>
    <div class="kpi"><span>Oy savdosi (kirim)</span><strong>${mln(kpis.monthSales)}</strong><small>Rejaning ${pct(kpis.monthSales, kpis.monthPlan)}% · reja ${mln(kpis.monthPlan)}</small></div>
    <div class="kpi"><span>Javob kutayotganlar</span><strong>${kpis.waiting}</strong><small class="${kpis.waiting ? 'text-red' : ''}">${kpis.waiting ? 'Agent javob qoralamasini tayyorladi' : 'Hammasiga javob berilgan'}</small></div>
  </div>

  <div class="split crm-split">
    ${isMobile() ? mobileBoard(stages, leads) : `<div class="main board-wrap">
      <div class="board">
        ${stages.map((st) => {
          const items = leads.filter((l) => l.stage === st.id);
          const total = items.reduce((a, l) => a + l.sum, 0);
          return `<section class="col" data-stage="${st.id}" aria-label="${esc(st.name)}">
            <div class="col-head">${esc(st.name)}<span>${items.length}</span></div>
            ${total ? `<div class="col-sum">${mln(total)} so‘m</div>` : ''}
            ${items.map((l) => leadCard(l)).join('') || '<div class="empty">Lidni shu yerga sudrab olib keling</div>'}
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
          </div>`).join('') || '<p class="muted" style="margin:0;font-size:13px">Hozircha tavsiya yo‘q. Agent yangi lidlarni kuzatmoqda.</p>'}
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
  const idx = stages.findIndex((s) => s.id === mStage);
  const next = stages[idx + 1];
  return `<div class="main m-board">
    <div class="stage-tabs" role="tablist" aria-label="Voronka bosqichlari">
      ${stages.map((st) => {
        const n = leads.filter((l) => l.stage === st.id).length;
        return `<button type="button" role="tab" class="stab ${st.id === mStage ? 'on' : ''}" aria-selected="${st.id === mStage}" data-mstage="${st.id}"><span>${esc(st.name)}</span><b>${n}</b></button>`;
      }).join('')}
    </div>
    ${total ? `<div class="col-sum">Jami: ${mln(total)} so‘m</div>` : ''}
    <div class="m-list">
      ${items.map((l) => leadCard(l, next)).join('') || '<div class="empty">Bu bosqichda lid yo‘q</div>'}
    </div>
  </div>`;
}

function leadCard(l, next = null) {
  const [label, cls] = TEMP[l.temp] || TEMP.warm;
  const mobile = isMobile();
  return `<article class="lead" ${mobile ? '' : 'draggable="true"'} data-lead="${l.id}" tabindex="0" aria-label="${esc(l.name)}, ${esc(l.item)}. Ochish uchun Enter">
    <div class="lead-top"><b>${esc(l.name)}</b><span class="tag ${cls}">${label}</span></div>
    <p class="lead-item">${esc(l.item)}</p>
    ${l.waitingDays ? `<span class="wait-pill">⏱ ${l.waitingDays} kun javobsiz</span>` : ''}
    <div class="lead-foot"><span class="src">${esc(l.source)}</span>${l.sum ? `<b>~${mln(l.sum)}</b>` : ''}</div>
    ${mobile && next ? `<div class="lead-actions"><button type="button" class="btn sm" data-next="${l.id}" data-to="${next.id}">Keyingi: ${esc(next.name)} →</button></div>` : ''}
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

  root.querySelector('#add-lead').onclick = () => openModal({
    title: 'Yangi lid',
    fields: [
      { name: 'name', label: 'Mijoz ismi', required: true, placeholder: 'Masalan, Anvar S.', half: true },
      { name: 'phone', label: 'Telefon', placeholder: '+998 __ ___ __ __', half: true },
      { name: 'item', label: 'Nima buyurtma qilmoqchi', required: true, placeholder: 'Oshxona mebeli, 4 m' },
      { name: 'source', label: 'Manba', type: 'select', options: data.sources, half: true },
      { name: 'temp', label: 'Holati', type: 'select', value: 'warm', options: [{ value: 'hot', label: 'Issiq' }, { value: 'warm', label: 'Iliq' }, { value: 'cold', label: 'Sovuq' }], half: true },
      { name: 'sum', label: 'Taxminiy summa (so‘m)', type: 'number' },
    ],
    submitText: 'Qo‘shish',
    onSubmit: async (v) => {
      await api.post('/crm/leads', v);
      toast(`${v.name} voronkaga qo‘shildi`);
      ctx.refresh();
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
  root.querySelectorAll('[data-next]').forEach((b) => (b.onclick = () => act(b, async () => {
    const lead = data.leads.find((l) => l.id === Number(b.dataset.next));
    await api.patch(`/crm/leads/${b.dataset.next}`, { stage: b.dataset.to });
    const st = data.stages.find((s) => s.id === b.dataset.to);
    toast(`${lead.name} → «${st.name}»`);
    ctx.refresh();
  })));

  // Drag & drop: bosqichni o'zgartirish
  root.querySelectorAll('.lead').forEach((card) => {
    card.addEventListener('dragstart', (e) => { card.classList.add('dragging'); e.dataTransfer.setData('text/plain', card.dataset.lead); });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));
    card.addEventListener('dblclick', () => openLead(Number(card.dataset.lead), ctx));
    // telefonda bir marta bosish kifoya
    card.addEventListener('click', (e) => { if (isMobile() && !e.target.closest('button')) openLead(Number(card.dataset.lead), ctx); });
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
      // optimistik: darhol ko'rsatamiz, keyin serverga yozamiz
      lead.stage = col.dataset.stage; lead.waitingDays = 0;
      draw(root, ctx);
      await act(null, async () => {
        await api.patch(`/crm/leads/${id}`, { stage: col.dataset.stage });
        const st = data.stages.find((s) => s.id === col.dataset.stage);
        toast(`${lead.name} → «${st.name}»${st.id === 'contract' ? '. Agent buyurtma ochishni taklif qiladi' : ''}`);
      });
      ctx.refresh();
    });
  });
}

function openLead(id, ctx) {
  const l = data.leads.find((x) => x.id === id);
  if (!l) return;
  openModal({
    title: `${l.name} — lid kartasi`,
    fields: [
      { name: 'phone', label: 'Telefon', value: l.phone, half: true },
      { name: 'sum', label: 'Summa (so‘m)', type: 'number', value: l.sum || '', half: true },
      { name: 'item', label: 'Buyurtma', value: l.item },
      { name: 'stage', label: 'Bosqich', type: 'select', value: l.stage, options: data.stages.map((s) => ({ value: s.id, label: s.name })).concat({ value: 'lost', label: 'Yo‘qotilgan' }), half: true },
      { name: 'temp', label: 'Holati', type: 'select', value: l.temp, options: [{ value: 'hot', label: 'Issiq' }, { value: 'warm', label: 'Iliq' }, { value: 'cold', label: 'Sovuq' }], half: true },
      { name: 'note', label: 'Izoh', type: 'textarea', value: l.note || '' },
    ],
    onSubmit: async (v) => {
      await api.patch(`/crm/leads/${id}`, v);
      toast('Lid yangilandi');
      ctx.refresh();
    },
  });
}
