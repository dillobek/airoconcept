import { api } from '../api.js';
import { esc, icons, toast, act, tone } from '../ui.js';

export const aiMeta = { label: 'AI agent', sub: ['Suhbat', 'Faoliyat', 'Sozlamalar'] };

let tab = 'chat';
let state = null;
let chatLog = [];
let busy = false;

const PROMPTS = [
  'Bugun biznes qanday ketyapti?',
  'Qaysi lidlar javob kutmoqda?',
  'Muddati o‘tgan qarzlar ro‘yxati',
  'Kechikayotgan vazifalar va kim javobgar?',
  'Omborda nima kam qoldi?',
  'Oxirgi 3 oy kirim va chiqimini tahlil qil',
];
const MODE = { suggest: 'Tasdiq bilan', auto: 'Avtomatik', off: 'O‘chiq' };
const SCOPE = { crm: 'CRM', erp: 'ERP', coord: 'Koordinator' };

const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const fmt = (iso) => (iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');

/** AI javobini xavfsiz ko'rsatish: avval escape, keyin **qalin**, ro'yxat va qatorlar */
function rich(text) {
  const lines = esc(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').split('\n');
  let html = ''; let inList = false;
  for (const l of lines) {
    const m = l.match(/^\s*(?:[-•*]|\d+[.)])\s+(.*)/);
    if (m) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${m[1]}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    html += l.trim() ? `<p>${l}</p>` : '';
  }
  return html + (inList ? '</ul>' : '');
}

export async function renderAi(root, ctx) {
  const [s, log] = await Promise.all([api.get('/ai'), api.get('/ai/chat')]);
  state = s;
  chatLog = log.map((m) => ({ role: m.role, content: m.content, proposals: m.proposals, tools: m.tools }));
  if (tab === 'settings' && !state.canConfigure) tab = 'chat';
  draw(root, ctx);
}

function draw(root, ctx) {
  const c = state.config;
  const st = state.stats;
  root.innerHTML = `
  ${ctx.topbar()}
  <section class="ai-hero">
    <div class="ai-orb big">${icons.spark}</div>
    <div class="ai-hero-text">
      <h1>AI agent</h1>
      <p>${c.enabled
        ? `Miyasi ulangan: <b>${esc(c.providers[c.provider]?.label || c.provider)}</b> · ${esc(c.model)}. Agent tizimni kuzatadi, savollaringizga javob beradi va harakat taklif qiladi.`
        : 'Hozir agent <b>qoidalar rejimida</b> ishlayapti (javobsiz lidlar, qarzlar, kechikishlar). AI miyasini ulash uchun Sozlamalar’da kalit kiriting.'}</p>
    </div>
    <span class="pill ${c.enabled ? 'p-ok' : 'p-today'}">${c.enabled ? 'AI ulangan' : 'Qoidalar rejimi'}</span>
  </section>

  <div class="kpis">
    <div class="kpi"><span>Bugun bajarildi</span><strong>${st.today}</strong><small class="muted">agent tavsiyalari</small></div>
    <div class="kpi"><span>7 kunda</span><strong>${st.week}</strong><small class="muted">shundan avtomatik: ${st.auto}</small></div>
    <div class="kpi"><span>Tasdiq kutmoqda</span><strong>${st.pending}</strong><small class="${st.pending ? 'text-orange' : 'muted'}">${st.pending ? 'Faoliyat bo‘limida' : 'Hammasi hal qilingan'}</small></div>
  </div>

  <div class="seg ai-tabs" role="tablist">
    ${[['chat', 'Suhbat'], ['activity', `Faoliyat${st.pending ? ` (${st.pending})` : ''}`], ...(state.canConfigure ? [['settings', 'Sozlamalar']] : [])]
      .map(([k, l]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}
  </div>

  <div id="ai-body">${tab === 'chat' ? chatView() : tab === 'activity' ? activityView() : settingsView()}</div>`;

  root.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; draw(root, ctx); }));
  if (tab === 'chat') bindChat(root, ctx);
  if (tab === 'activity') bindActivity(root, ctx);
  if (tab === 'settings') bindSettings(root, ctx);
}

// ------------------------------------------------------------------ Suhbat
function chatView() {
  const c = state.config;
  if (!c.enabled) {
    return `<section class="card"><div class="empty-ai">
      <div class="ai-orb">${icons.spark}</div>
      <h2>AI miyasi hali ulanmagan</h2>
      <p class="muted">Anthropic (Claude) yoki OpenAI kalitini kiriting — shundan keyin agent bilan oddiy tilda gaplashasiz: “bugun nima bo‘ldi?”, “kim kechikmoqda?”, “Dilshodga vazifa ber”.</p>
      ${state.canConfigure ? '<button class="btn primary" data-tab-go="settings">Sozlamalarni ochish</button>' : '<p class="muted">Rahbardan AI’ni ulashni so‘rang.</p>'}
    </div></section>`;
  }
  return `<section class="card chat-card">
    <div class="chat-log" id="chat-log">
      ${chatLog.length ? chatLog.map(msgHtml).join('') : `<div class="chat-empty"><div class="ai-orb">${icons.spark}</div><p>Salom! Men biznesingiz ma’lumotlarini ko‘ra olaman. Nimani bilmoqchisiz?</p></div>`}
      ${busy ? '<div class="msg ai typing"><span></span><span></span><span></span></div>' : ''}
    </div>
    <div class="chips-row">${PROMPTS.map((p) => `<button type="button" class="chip-q" data-q="${esc(p)}">${esc(p)}</button>`).join('')}</div>
    <form class="chat-form" id="chat-form">
      <label class="sr-only" for="chat-input">Savol</label>
      <textarea id="chat-input" rows="1" placeholder="Savol yozing yoki vazifa so‘rang…" ${busy ? 'disabled' : ''}></textarea>
      <button class="btn primary" type="submit" ${busy ? 'disabled' : ''} aria-label="Yuborish">Yuborish</button>
    </form>
    ${chatLog.length ? '<button class="link-btn clear-chat" id="clear-chat" type="button">Suhbatni tozalash</button>' : ''}
  </section>`;
}

function msgHtml(m) {
  if (m.role === 'user') return `<div class="msg me">${esc(m.content).replace(/\n/g, '<br>')}</div>`;
  const props = (m.proposals || []).map((p) => `
    <div class="proposal" data-prop="${p.id}">
      <span class="eyebrow" style="color:${tone('green')}">${esc(p.kind)} · ${SCOPE[p.scope] || p.scope}</span>
      <p>${esc(p.text)}</p>
      ${p.status === 'pending'
        ? `<div class="row"><button class="btn primary sm" data-exec="${p.id}">${esc(p.action_label)}</button><button class="btn sm" data-dism="${p.id}">Rad etish</button></div>`
        : `<small class="muted">${p.status === 'done' ? '✓ Bajarildi' : 'Rad etildi'}</small>`}
    </div>`).join('');
  return `<div class="msg ai"><div class="ai-dot">${icons.spark}</div><div class="msg-body">${rich(m.content)}${props}${m.tools?.length ? `<small class="tools">Ma’lumot olindi: ${m.tools.map((t) => t.replace(/_/g, ' ')).join(', ')}</small>` : ''}</div></div>`;
}

function bindChat(root, ctx) {
  root.querySelector('[data-tab-go]')?.addEventListener('click', () => { tab = 'settings'; draw(root, ctx); });
  const log = root.querySelector('#chat-log');
  if (log) log.scrollTop = log.scrollHeight;
  const form = root.querySelector('#chat-form');
  if (!form) return;
  const input = form.querySelector('textarea');
  const send = async (text) => {
    if (!text.trim() || busy) return;
    chatLog.push({ role: 'user', content: text.trim() });
    busy = true; draw(root, ctx);
    try {
      const r = await api.post('/ai/chat', { message: text.trim() });
      chatLog.push({ role: 'assistant', content: r.reply, proposals: r.proposals, tools: r.tools });
    } catch (e) {
      chatLog.push({ role: 'assistant', content: `⚠️ ${e.message}` });
    } finally {
      busy = false; draw(root, ctx);
      root.querySelector('#chat-input')?.focus();
    }
  };
  form.onsubmit = (e) => { e.preventDefault(); send(input.value); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input.value); } });
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = `${Math.min(140, input.scrollHeight)}px`; });
  root.querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => send(b.dataset.q)));
  root.querySelector('#clear-chat')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    await api.del('/ai/chat'); chatLog = []; draw(root, ctx);
  }));
  bindProposalButtons(root, ctx, (id, status) => {
    chatLog.forEach((m) => (m.proposals || []).forEach((p) => { if (p.id === id) p.status = status; }));
    draw(root, ctx);
  });
}

function bindProposalButtons(root, ctx, after) {
  root.querySelectorAll('[data-exec]').forEach((b) => (b.onclick = () => act(b, async () => {
    const r = await api.post(`/agent/suggestions/${b.dataset.exec}/execute`);
    toast(r.message); after(Number(b.dataset.exec), 'done');
  })));
  root.querySelectorAll('[data-dism]').forEach((b) => (b.onclick = () => act(b, async () => {
    await api.post(`/agent/suggestions/${b.dataset.dism}/dismiss`);
    after(Number(b.dataset.dism), 'dismissed');
  })));
}

// ------------------------------------------------------------------ Faoliyat
function activityView() {
  const rep = state.report;
  return `<div class="split">
    <div class="main" style="display:flex;flex-direction:column;gap:20px">
      <section class="card">
        <div class="card-head"><h2>Tasdiq kutayotgan tavsiyalar</h2></div>
        ${state.pending.map((p) => `
          <div class="tip">
            <span class="eyebrow" style="color:${tone(p.tone)}">${esc(p.kind)} · ${SCOPE[p.scope] || p.scope}</span>
            <p style="white-space:pre-line">${esc(p.text)}</p>
            <div class="row"><button class="btn primary sm" data-exec="${p.id}">${esc(p.action_label)}</button><button class="btn sm" data-dism="${p.id}">Keyinroq</button></div>
          </div>`).join('') || '<p class="muted" style="margin:0">Hammasi hal qilingan ✓</p>'}
      </section>
      <section class="card">
        <div class="card-head"><h2>Faoliyat tarixi</h2></div>
        <ul class="feed">${state.history.slice(0, 20).map((h) => `<li>
          <span class="avatar sm ${h.resolved_by_role === 'agent' ? 'ai' : ''}">${h.resolved_by_role === 'agent' ? 'AI' : esc(initials(h.resolved_by_name))}</span>
          <div><b>${esc(h.kind)}</b> · ${SCOPE[h.scope] || h.scope}<small>${esc(h.text.split('\n')[0])}</small>
          <small>${h.status === 'done' ? (h.resolved_by_role === 'agent' ? 'Agent avtomatik bajardi' : `Bajardi: ${esc(h.resolved_by_name || 'tizim')}`) : `Rad etildi${h.resolved_by_name ? `: ${esc(h.resolved_by_name)}` : ''}`}</small></div>
          <time>${fmt(h.resolved_at)}</time></li>`).join('') || '<li class="muted">Tarix bo‘sh</li>'}</ul>
      </section>
    </div>
    <div class="side">
      <section class="card">
        <div class="card-head"><h2 class="sm">Kunlik hisobot</h2></div>
        ${rep ? `<div class="report">${rich(rep.text)}</div><small class="muted">Tayyorlangan: ${fmt(rep.at)}</small>` : '<p class="muted" style="margin:0;font-size:13px">Hali hisobot tayyorlanmagan.</p>'}
        <div class="row" style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn sm" id="rep-make">Hozir tayyorlash</button>
          <button class="btn primary sm" id="rep-send">Telegram’ga yuborish</button>
        </div>
        <small class="muted">${state.config.reportTime ? `Har kuni ${state.config.reportTime} da avtomatik yuboriladi.` : 'Avtomatik yuborish vaqti Sozlamalar’da belgilanadi.'}</small>
      </section>
    </div>
  </div>`;
}

function bindActivity(root, ctx) {
  bindProposalButtons(root, ctx, () => ctx.refresh());
  root.querySelector('#rep-make').onclick = (e) => act(e.currentTarget, async () => { await api.post('/ai/report', {}); ctx.refresh(); });
  root.querySelector('#rep-send').onclick = (e) => act(e.currentTarget, async () => {
    const r = await api.post('/ai/report', { send: true });
    toast(r.sent ? `Hisobot ${r.sent} kishiga yuborildi` : 'Hisobot tayyor, lekin Telegram ulangan rahbar topilmadi');
    ctx.refresh();
  });
}

// ------------------------------------------------------------------ Sozlamalar
function settingsView() {
  const c = state.config;
  return `<form class="card ai-settings" id="ai-form" autocomplete="off">
    <div class="card-head"><h2>AI miyasi</h2>
      <label class="switch"><input type="checkbox" name="enabled" ${c.switchedOn ? 'checked' : ''} aria-label="AI yoqilgan"><span></span><em>${c.switchedOn ? 'Yoqilgan' : 'O‘chiq'}</em></label>
    </div>
    <div class="grid-2">
      <label class="field">Provayder
        <select name="provider">${Object.entries(c.providers).map(([k, p]) => `<option value="${k}" ${k === c.provider ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select>
      </label>
      <label class="field">Model<input name="model" value="${esc(c.model)}" placeholder="${esc(c.providers[c.provider]?.model || '')}"></label>
    </div>
    <label class="field">API kalit ${c.hasKey ? `<span class="muted" style="font-weight:400">(hozirgi: <code>${esc(c.keyMasked)}</code>)</span>` : ''}
      <span class="pw"><input name="apiKey" type="password" placeholder="${c.hasKey ? 'Almashtirish uchun yangi kalit' : 'sk-ant-… yoki sk-…'}" autocomplete="off" spellcheck="false"><button type="button" class="btn sm" id="test-btn">Tekshirish</button></span>
    </label>
    <details><summary class="muted" style="cursor:pointer;font-size:13px">Qo‘shimcha: API manzili</summary>
      <label class="field" style="margin-top:10px">API manzili<input name="baseUrl" value="${esc(c.baseUrl)}"></label>
    </details>
    <label class="field">Biznes haqida yo‘riqnoma (agent shunga tayanadi)
      <textarea name="instructions" rows="5" placeholder="Masalan: Biz Toshkentda buyurtmaga mebel ishlab chiqaramiz. O‘lchov bepul. Oshxona 3–4 haftada tayyor bo‘ladi. Mijozlarga “Siz” deb murojaat qilinadi.">${esc(c.instructions)}</textarea>
    </label>

    <h3 class="mini-h">Mustaqillik darajasi</h3>
    <p class="muted" style="margin:-6px 0 0;font-size:13px">“Avtomatik” — agent o‘zi bajaradi va xabar beradi. Xarid va pul chiqimi hech qachon avtomatik emas.</p>
    <div class="autonomy">
      ${Object.entries(c.actions).map(([k, a]) => `<label class="auto-row"><span>${esc(a.label)}</span>
        <select name="auto_${k}">${Object.entries(MODE).map(([v, l]) => `<option value="${v}" ${c.autonomy[k] === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`).join('')}
    </div>

    <div class="grid-2">
      <label class="field">Kunlik hisobot vaqti (Telegram)<input name="reportTime" type="time" value="${esc(c.reportTime)}"></label>
      <div class="field muted" style="justify-content:flex-end;font-weight:400;font-size:12px">Bo‘sh qoldirilsa, avtomatik yuborilmaydi. Hisobot Telegram ulangan rahbarlarga boradi.</div>
    </div>
    <div class="actions" style="justify-content:flex-start;flex-wrap:wrap">
      <button class="btn primary" type="submit">Saqlash</button>
      ${c.hasKey ? '<button class="btn danger" type="button" id="rm-key">Kalitni o‘chirish</button>' : ''}
    </div>
  </form>`;
}

function bindSettings(root, ctx) {
  const form = root.querySelector('#ai-form');
  const c = state.config;
  form.provider.onchange = () => {
    const p = c.providers[form.provider.value];
    if (Object.values(c.providers).some((x) => x.model === form.model.value) || !form.model.value) form.model.value = p.model;
    if (Object.values(c.providers).some((x) => x.baseUrl === form.baseUrl.value) || !form.baseUrl.value) form.baseUrl.value = p.baseUrl;
  };
  form.enabled.onchange = () => { form.querySelector('.switch em').textContent = form.enabled.checked ? 'Yoqilgan' : 'O‘chiq'; };
  const collect = () => {
    const body = {
      enabled: form.enabled.checked, provider: form.provider.value, model: form.model.value.trim(), baseUrl: form.baseUrl.value.trim(),
      instructions: form.instructions.value, reportTime: form.reportTime.value,
      autonomy: Object.fromEntries(Object.keys(c.actions).map((k) => [k, form[`auto_${k}`].value])),
    };
    if (form.apiKey.value.trim()) body.apiKey = form.apiKey.value.trim();
    return body;
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    act(form.querySelector('[type=submit]'), async () => {
      const body = collect();
      if (body.enabled && !body.apiKey && !c.hasKey) return toast('Avval API kalitni kiriting');
      await api.put('/ai/config', body);
      toast('Saqlandi'); ctx.refresh();
    });
  };
  root.querySelector('#test-btn').onclick = (e) => act(e.currentTarget, async () => {
    const body = collect();
    await api.put('/ai/config', body); // avval saqlab, keyin tekshiramiz
    const r = await api.post('/ai/test');
    toast(`✅ Ulanish ishlayapti (${r.reply})`);
    ctx.refresh();
  });
  root.querySelector('#rm-key')?.addEventListener('click', (e) => {
    if (!window.confirm('AI kalitini o‘chirasizmi? Agent qoidalar rejimiga qaytadi.')) return;
    act(e.currentTarget, async () => { await api.put('/ai/config', { removeKey: true, enabled: false }); toast('Kalit o‘chirildi'); ctx.refresh(); });
  });
}
