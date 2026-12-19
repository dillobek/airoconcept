import { api } from '../api.js';
import { esc, icons, toast, act, tone, ic } from '../ui.js';
import { iconSvg } from '../icons.js';

export const aiMeta = { label: 'AI agent', sub: ['Suhbat', 'Faoliyat'], current: () => SUB.indexOf(tab) };

let tab = 'chat';
const SUB = ['chat', 'activity']; // ulanishlar sozlamasi — Sozlamalar → AI ulanishlari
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
  const sub = sessionStorage.getItem('sub:ai');
  if (sub !== null) { tab = SUB[Number(sub)] || 'chat'; sessionStorage.removeItem('sub:ai'); }
  chatLog = log.map((m) => ({ role: m.role, content: m.content, proposals: m.proposals, tools: m.tools }));
  if (!SUB.includes(tab)) tab = 'chat';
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
        ? `Miyasi ulangan: <b>${esc(c.connections[c.provider]?.label || c.provider)}</b> · ${esc(c.model)}${c.fallback ? ` · zaxira: ${esc(c.connections[c.fallback]?.label || '')}` : ''}. Agent tizimni kuzatadi, savollaringizga javob beradi va harakat taklif qiladi.`
        : 'Hozir agent <b>qoidalar rejimida</b> ishlayapti (javobsiz lidlar, qarzlar, kechikishlar). AI miyasini ulash: Sozlamalar → AI ulanishlari.'}</p>
    </div>
    <span class="pill ${c.enabled ? 'p-ok' : 'p-today'}">${c.enabled ? 'AI ulangan' : 'Qoidalar rejimi'}</span>
  </section>

  <div class="kpis">
    <div class="kpi"><span>Bugun bajarildi</span><strong>${st.today}</strong><small class="muted">agent tavsiyalari</small></div>
    <div class="kpi"><span>7 kunda</span><strong>${st.week}</strong><small class="muted">shundan avtomatik: ${st.auto}</small></div>
    <div class="kpi"><span>Tasdiq kutmoqda</span><strong>${st.pending}</strong><small class="${st.pending ? 'text-orange' : 'muted'}">${st.pending ? 'Faoliyat bo‘limida' : 'Hammasi hal qilingan'}</small></div>
  </div>

  <div class="seg ai-tabs" role="tablist">
    ${[['chat', 'Suhbat'], ['activity', `Faoliyat${st.pending ? ` (${st.pending})` : ''}`]]
      .map(([k, l]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}
  </div>

  <div id="ai-body">${tab === 'chat' ? chatView() : activityView()}</div>`;

  root.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; draw(root, ctx); }));
  if (tab === 'chat') bindChat(root, ctx);
  if (tab === 'activity') bindActivity(root, ctx);
}

// ------------------------------------------------------------------ Suhbat
function chatView() {
  const c = state.config;
  if (!c.enabled) {
    return `<section class="card"><div class="empty-ai">
      <div class="ai-orb">${icons.spark}</div>
      <h2>AI miyasi hali ulanmagan</h2>
      <p class="muted">Anthropic (Claude) yoki OpenAI kalitini kiriting — shundan keyin agent bilan oddiy tilda gaplashasiz: “bugun nima bo‘ldi?”, “kim kechikmoqda?”, “Dilshodga vazifa ber”.</p>
      ${state.canConfigure ? '<button class="btn primary" data-tab-go="settings">Sozlamalar → AI ulanishlari</button>' : '<p class="muted">Rahbardan AI’ni ulashni so‘rang.</p>'}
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
        : `<small class="muted">${p.status === 'done' ? 'Bajarildi' : 'Rad etildi'}</small>`}
    </div>`).join('');
  return `<div class="msg ai"><div class="ai-dot">${icons.spark}</div><div class="msg-body">${rich(m.content)}${props}${m.tools?.length ? `<small class="tools">Ma’lumot olindi: ${m.tools.map((t) => t.replace(/_/g, ' ')).join(', ')}</small>` : ''}</div></div>`;
}

function bindChat(root, ctx) {
  root.querySelector('[data-tab-go]')?.addEventListener('click', () => { sessionStorage.setItem('sub:sozlamalar', '2'); location.hash = '#/sozlamalar'; });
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
      chatLog.push({ role: 'assistant', content: e.message });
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
          </div>`).join('') || '<p class="muted" style="margin:0">Hammasi hal qilingan</p>'}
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
// Provayder belgilari — umumiy sprite'dan (icons.js)
const LOGO = (name) => iconSvg(name, 22, { 'stroke-width': '2' });
const LOGOS = { codex_sub: LOGO('code'), claude_sub: LOGO('claude'), claude: LOGO('claude'), codex: LOGO('code'), custom: LOGO('link') };
const fmtN = (n) => Number(n || 0).toLocaleString('ru-RU').replace(/ /g, ' ');
const ago = (iso) => { if (!iso) return ''; const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 60 ? `${Math.max(1, m)} daq oldin` : m < 1440 ? `${Math.round(m / 60)} soat oldin` : `${Math.round(m / 1440)} kun oldin`; };

const fmtD = (iso) => new Date(iso).toLocaleDateString('ru-RU');
function subBlock(c) {
  const since = state.config.claudeSub?.since;
  const till = since ? new Date(new Date(since).getTime() + 365 * 86_400_000) : null;
  const manual = `<details class="conn-help"><summary>Yoki token bilan qo‘lda ulash</summary><ol>
      <li>Kompyuterda: <code>npm i -g @anthropic-ai/claude-code</code></li>
      <li>So‘ng: <code>claude setup-token</code> — brauzerda Claude akkauntingizga kiring va <b>Authorize</b> bosing.</li>
      <li>Chiqqan <code>sk-ant-oat01-…</code> tokenni shu yerga qo‘ying va <b>Saqlash</b> bosing.</li></ol>
      <label class="field"><input name="key_${c.id}" type="password" placeholder="sk-ant-oat01-…" autocomplete="off" spellcheck="false"></label></details>`;
  if (c.hasKey) {
    return `<div class="sub-state on"><i></i><b>Ulangan · claude.ai</b></div>
      <p class="sub-note">Claude Pro/Max obunangiz bilan kirilgan${since ? ` · ${fmtD(since)} dan, ${fmtD(till)} gacha amal qiladi` : ''}. So‘rovlar obuna limitidan ketadi.</p>
      <button class="btn block" type="button" data-sub-logout>Uzish</button>
      <div hidden>${manual}</div>`;
  }
  return `<p class="sub-note">Claude Pro/Max obunangiz bilan kiriladi — API kalit kerak emas.</p>
    <button class="btn primary block" type="button" data-sub-login>${LOGOS.claude_sub} Claude akkaunti bilan ulash</button>
    <div class="sub-flow" hidden>
      <div class="sub-step"><span>1</span><div>Claude sahifasini oching va akkauntingizga kiring (Google orqali ham bo‘ladi):
        <a class="btn sm" data-sub-url target="_blank" rel="noopener">${ic('external')} claude.ai’da kirish</a></div></div>
      <div class="sub-step"><span>2</span><div><b>Authorize</b> bosing — sahifada kod chiqadi, uni nusxalang.</div></div>
      <div class="sub-step"><span>3</span><div>Kodni shu yerga qo‘ying:
        <div class="sub-code"><input name="sub_code" placeholder="Kodni qo‘ying" autocomplete="off" spellcheck="false">
        <button class="btn primary sm" type="button" data-sub-finish>Tasdiqlash</button></div></div></div>
      <button class="btn sm ghost" type="button" data-sub-cancel>Bekor qilish</button>
    </div>
    ${manual}`;
}

function codexBlock(c) {
  const since = state.config.codexSub?.since;
  if (c.hasKey) {
    return `<div class="sub-state on"><i></i><b>Ulangan · chatgpt.com</b></div>
      <p class="sub-note">ChatGPT Plus/Pro obunangiz bilan kirilgan${since ? ` · ${fmtD(since)} dan` : ''}. So‘rovlar obuna limitidan ketadi, token o‘zi yangilanadi.</p>
      <button class="btn block" type="button" data-cx-logout>Uzish</button>`;
  }
  return `<p class="sub-note">ChatGPT Plus/Pro obunangiz bilan kiriladi — API kalit kerak emas.</p>
    <button class="btn primary block cx" type="button" data-cx-login>${LOGOS.codex_sub} ChatGPT akkaunti bilan ulash</button>
    <div class="sub-flow" data-cx-flow hidden>
      <div class="sub-step"><span>1</span><div>Sahifani oching va ChatGPT akkauntingizga kiring:
        <a class="btn sm" data-cx-url target="_blank" rel="noopener">${ic('external')} auth.openai.com</a></div></div>
      <div class="sub-step"><span>2</span><div>Shu bir martalik kodni kiriting:
        <div class="cx-code"><b data-cx-code>····-····</b><button class="btn sm" type="button" data-cx-copy>Nusxalash</button></div></div></div>
      <div class="sub-step"><span>3</span><div class="cx-wait"><i class="spin"></i> Tasdiqlashingizni kutyapman… (15 daqiqa amal qiladi)</div></div>
      <button class="btn sm ghost" type="button" data-cx-cancel>Bekor qilish</button>
    </div>`;
}

function connCard(c, isPrimary, isFallback, u) {
  const status = !c.hasKey ? ['off', 'Ulanmagan'] : u?.lastError && (!u.lastOkAt || u.lastError.created_at > u.lastOkAt) ? ['err', 'Xato'] : ['on', 'Ulangan'];
  return `<div class="conn ${isPrimary ? 'primary' : ''} conn-${c.id}" data-conn="${c.id}">
    <div class="conn-head">
      <span class="conn-logo">${LOGOS[c.id] || ''}</span>
      <div class="conn-title"><b>${esc(c.label)}</b><small>${esc(c.vendor)}${c.api === 'responses' ? ' · Responses API' : c.api === 'anthropic' ? ' · API kalit (Console)' : c.api === 'agentsdk' || c.api === 'codexsub' ? ' · sotib olingan akkaunt' : ' · Chat Completions'}</small></div>
      <span class="conn-status ${status[0]}">${status[1]}</span>
    </div>
    <div class="conn-roles">
      <label class="chip-radio"><input type="radio" name="primary" value="${c.id}" ${isPrimary ? 'checked' : ''}> Asosiy</label>
      ${isFallback ? '<span class="pill p-today">Zaxira</span>' : ''}
    </div>
    ${c.api === 'agentsdk' ? subBlock(c) : c.api === 'codexsub' ? codexBlock(c) : `<label class="field">API kalit ${c.hasKey ? `<span class="muted" style="font-weight:400"><code>${esc(c.keyMasked)}</code></span>` : ''}
      <input name="key_${c.id}" type="password" placeholder="${c.hasKey ? 'Almashtirish uchun yangi kalit' : esc(c.keyHint)}" autocomplete="off" spellcheck="false"></label>`}
    ${c.models.length ? `<label class="field">Model<select name="model_${c.id}">${c.models.map((m) => `<option value="${m.id}" ${m.id === c.model ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}
      ${c.models.some((m) => m.id === c.model) ? '' : `<option value="${esc(c.model)}" selected>${esc(c.model)}</option>`}</select></label>`
      : `<label class="field">Model<input name="model_${c.id}" value="${esc(c.model)}" placeholder="masalan, deepseek-chat"></label>`}
    <details ${c.id === 'custom' ? 'open' : ''} ${c.api === 'agentsdk' || c.api === 'codexsub' ? 'hidden' : ''}><summary class="muted">API manzili</summary>
      <label class="field" style="margin-top:8px"><input name="url_${c.id}" value="${esc(c.baseUrl)}"></label></details>
    <div class="conn-foot">
      <span class="muted">${u ? `Bugun ${u.today} so‘rov · 30 kun ${fmtN(u.calls)} · ${fmtN(u.input + u.output)} token${u.ms ? ` · ~${(u.ms / 1000).toFixed(1)} s` : ''}` : 'Hali ishlatilmagan'}</span>
      <span class="conn-btns">
        ${c.keyUrl ? `<a class="btn sm" href="${c.keyUrl}" target="_blank" rel="noopener">${ic('external')} Kalit olish</a>` : ''}
        <button class="btn sm" type="button" data-test="${c.id}">Tekshirish</button>
        ${c.hasKey && c.api !== 'agentsdk' && c.api !== 'codexsub' ? `<button class="btn sm danger" type="button" data-rm="${c.id}" aria-label="${esc(c.label)} kalitini o‘chirish">${ic('x')}</button>` : ''}
      </span>
    </div>
    ${status[0] === 'err' ? `<p class="conn-err">${ic('alert')}${esc(u.lastError.error)} · ${ago(u.lastError.created_at)}</p>` : ''}
  </div>`;
}

/** AI video generatsiya (Gemini Omni) — rahbar botidagi «🤖 AI video» uchun */
function videoGenCard(v) {
  if (!v) return '';
  return `<section class="card" data-vg>
    <div class="card-head"><div><h2 class="sm">AI video generatsiya (Gemini Omni)</h2>
      <p class="muted" style="margin:4px 0 0;font-size:13px">Rahbar botida «🤖 AI video»: Claude ssenariy va promptlarni yozadi, videoni Google Gemini Omni yaratadi. Har bir kadr pullik (Google AI Studio balansidan).</p></div>
      <span class="conn-status ${v.hasKey ? 'on' : 'off'}">${v.hasKey ? 'Ulangan' : 'Ulanmagan'}</span></div>
    <div class="grid-2">
      <label class="field">Google AI Studio API kalit ${v.hasKey ? `<span class="muted" style="font-weight:400"><code>${esc(v.keyMasked)}</code></span>` : ''}
        <input name="vg_key" type="password" placeholder="${v.hasKey ? 'Almashtirish uchun yangi kalit' : 'AIza…'}" autocomplete="off" spellcheck="false"></label>
      <label class="field">Model<input name="vg_model" value="${esc(v.model)}" placeholder="${esc(v.defaultModel)}"></label>
      <label class="field">Sifat<select name="vg_res">${['720p', '1080p', '360p'].map((r) => `<option value="${r}" ${r === v.resolution ? 'selected' : ''}>${r}${r === '1080p' ? ' (tavsiya)' : r === '360p' ? ' (eng arzon, sinov uchun)' : ''}</option>`).join('')}</select></label>
    </div>
    <div class="conn-foot"><span class="muted">Kalit: aistudio.google.com → Get API key</span>
      <span class="conn-btns">
        <a class="btn sm" href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">${ic('external')} Kalit olish</a>
        <button class="btn sm primary" type="button" data-vg-save>Saqlash</button>
        ${v.hasKey ? `<button class="btn sm danger" type="button" data-vg-rm aria-label="AI video kalitini o‘chirish">${ic('x')}</button>` : ''}
      </span></div>
  </section>`;
}

/** Premium montaj vositalari holati, diktor va brend sozlamasi */
function videoToolsCard(t) {
  if (!t) return '';
  const s = t.status || {};
  const rows = [
    ['scenedetect', 'PySceneDetect', 'kliplarni sahnalarga bo‘lish'],
    ['librosa', 'librosa', 'kesishlarni musiqa ritmiga moslash'],
    ['whisper', 'faster-whisper', 'gapirilgan videoda matn, pauzalarni kesish, subtitr'],
    ['deepfilternet', 'DeepFilterNet', 'ovozni shovqindan tozalash'],
    ['edgeTts', 'edge-tts', 'o‘zbekcha diktor (bepul)'],
    ['vidstab', 'ffmpeg vidstab', 'titroq kadrlarni barqarorlashtirish'],
    ['libass', 'ffmpeg libass', 'karaoke-subtitr'],
    ['hyperframes', 'HyperFrames', 'animatsiyali intro/outro'],
  ];
  const ok = rows.filter(([k]) => s[k]).length;
  return `<section class="card" data-vt>
    <div class="card-head"><div><h2 class="sm">Premium video montaj vositalari</h2>
      <p class="muted" style="margin:4px 0 0;font-size:13px">Bepul, ochiq kodli vositalar. Serverga bir marta o‘rnatiladi: <code>sudo bash /opt/airoconcept/deploy/install-video-tools.sh</code>. O‘rnatilmagani bo‘lsa — o‘sha qadam oddiyroq usulda bajariladi.</p></div>
      <span class="conn-status ${ok === rows.length ? 'on' : 'off'}">${ok}/${rows.length} tayyor</span></div>
    <ul style="list-style:none;margin:0 0 14px;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:6px 18px;font-size:13px">
      ${rows.map(([k, name, what]) => `<li>${s[k] ? '✅' : '⚪️'} <b>${esc(name)}</b> <span class="muted">— ${esc(what)}</span></li>`).join('')}
    </ul>
    <div class="grid-2">
      <label class="field">Diktor ovozi<select name="vt_voice">
        <option value="female" ${t.voice !== 'male' ? 'selected' : ''}>Madina (ayol)</option>
        <option value="male" ${t.voice === 'male' ? 'selected' : ''}>Sardor (erkak)</option></select></label>
      <label class="field">Diktor tezligi<select name="vt_rate">${['-10%', '+0%', '+8%', '+15%'].map((r) => `<option value="${r}" ${r === t.rate ? 'selected' : ''}>${r === '+0%' ? 'Oddiy' : r}</option>`).join('')}</select></label>
      <label class="field">Kartochkalardagi brend nomi<input name="vt_brand" value="${esc(t.brand)}" placeholder="AIRO CONCEPT" maxlength="30"></label>
    </div>
    <div class="conn-foot"><span class="muted">Brend rangi uchun LUT: <code>/var/lib/airoconcept/brand.cube</code> (ixtiyoriy)</span>
      <span class="conn-btns">
        <button class="btn sm" type="button" data-vt-check>Qayta tekshirish</button>
        <button class="btn sm primary" type="button" data-vt-save>Saqlash</button>
      </span></div>
  </section>`;
}

/** Fon musiqasi manbasi — bot video uchun namunalar shu yerdan oladi */
function musicCard(m) {
  if (!m) return '';
  const ready = m.hasKey || m.library;
  return `<section class="card" data-mus>
    <div class="card-head"><div><h2 class="sm">Fon musiqasi (video uchun)</h2>
      <p class="muted" style="margin:4px 0 0;font-size:13px">Video tayyorlangach bot mos musiqadan 3 ta namuna yuboradi — eshitib tanlaysiz, video shu musiqa bilan yig‘iladi. Manbalar: Openverse (kalitsiz, Creative Commons), Jamendo (tijoratda ishlatish mumkin bo‘lgan CC BY treklar) va serverdagi kutubxona.</p></div>
      <span class="conn-status on">${ready ? 'Ulangan' : 'Openverse orqali'}</span></div>
    <div class="grid-2">
      <label class="field">Jamendo Client ID ${m.hasKey ? `<span class="muted" style="font-weight:400"><code>${esc(m.keyMasked)}</code></span>` : ''}
        <input name="mus_key" type="password" placeholder="${m.hasKey ? 'Almashtirish uchun yangi ID' : 'masalan, 1a2b3c4d'}" autocomplete="off" spellcheck="false"></label>
      <div class="field muted" style="font-weight:400;font-size:12px;justify-content:flex-end">Kutubxona: <b>${m.library}</b> ta trek · papka <code>${esc(m.libraryDir)}</code><br>Fayl nomi kayfiyatni bildirsin: <code>modern-upbeat-corporate.mp3</code></div>
    </div>
    <div class="conn-foot"><span class="muted">Client ID: devportal.jamendo.com → ro‘yxatdan o‘ting → «My Applications» (bepul)</span>
      <span class="conn-btns">
        <a class="btn sm" href="https://devportal.jamendo.com/" target="_blank" rel="noopener">${ic('external')} ID olish</a>
        <button class="btn sm primary" type="button" data-mus-save>Saqlash</button>
        ${m.hasKey ? `<button class="btn sm danger" type="button" data-mus-rm aria-label="Jamendo ID ni o‘chirish">${ic('x')}</button>` : ''}
      </span></div>
  </section>`;
}

/** Sozlamalar → AI ulanishlari (Claude, Codex, zaxira, yo'riqnoma, mustaqillik) */
export async function renderAiSettings(el, ctx) {
  try { state = await api.get('/ai'); } catch (e) { el.innerHTML = `<section class="card"><p class="muted" style="margin:0">${esc(e.message)} — AI ulanishlari uchun «AI agent» ruxsati kerak.</p></section>`; return; }
  if (!state.canConfigure) { el.innerHTML = '<section class="card"><p class="muted" style="margin:0">AI ulanishlarini faqat «Tizim sozlamalari» ruxsati bor xodim o‘zgartiradi.</p></section>'; return; }
  el.innerHTML = settingsView();
  bindSettings(el, ctx);
}

function settingsView() {
  const c = state.config;
  const conns = Object.values(c.connections);
  return `<form class="ai-settings-wrap" id="ai-form" autocomplete="off">
    <section class="card">
      <div class="card-head"><div><h2>AI ulanishlari</h2><p class="muted" style="margin:4px 0 0;font-size:13px">Asosiy provayder ishlamasa (limit, uzilish, kalit xatosi), agent avtomatik zaxiraga o‘tadi.</p></div>
        <label class="switch"><input type="checkbox" name="enabled" ${c.switchedOn ? 'checked' : ''} aria-label="AI yoqilgan"><span></span><em>${c.switchedOn ? 'Yoqilgan' : 'O‘chiq'}</em></label>
      </div>
      <h3 class="conn-group">Obuna orqali — sotib olingan akkaunt</h3>
      <div class="conns">${conns.filter((x) => x.api === 'agentsdk' || x.api === 'codexsub').map((x) => connCard(x, x.id === c.provider, x.id === c.fallback, c.usage[x.id])).join('')}</div>
      <h3 class="conn-group">API kalit orqali — ishlatilganiga to‘lov</h3>
      <div class="conns">${conns.filter((x) => x.api === 'anthropic' || x.api === 'responses').map((x) => connCard(x, x.id === c.provider, x.id === c.fallback, c.usage[x.id])).join('')}</div>
      <details class="conn-more" ${c.connections.custom.hasKey ? 'open' : ''}><summary>Boshqa OpenAI-mos API (DeepSeek, Groq, OpenRouter…)</summary>
        <div class="conns one">${connCard(c.connections.custom, c.provider === 'custom', c.fallback === 'custom', c.usage.custom)}</div></details>
      <label class="field" style="max-width:420px">Zaxira provayder
        <select name="fallback"><option value="">— zaxirasiz —</option>${conns.map((x) => `<option value="${x.id}" ${x.id === c.fallback ? 'selected' : ''}>${esc(x.label)} (${esc(x.vendor)})</option>`).join('')}</select></label>
    </section>

    ${videoToolsCard(c.videoTools)}
    ${videoGenCard(c.videoGen)}
    ${musicCard(c.music)}

    <section class="card">
      <h2 class="sm">Biznes haqida yo‘riqnoma</h2>
      <label class="field">Agent shunga tayanadi (har ikkala provayder uchun bir xil)
        <textarea name="instructions" rows="5" placeholder="Masalan: Biz Andijonda buyurtmaga mebel ishlab chiqaramiz. O‘lchov bepul. Oshxona 3–4 haftada tayyor bo‘ladi. Mijozlarga “Siz” deb murojaat qilinadi.">${esc(c.instructions)}</textarea></label>
    </section>

    <section class="card">
      <h2 class="sm">Mustaqillik darajasi</h2>
      <p class="muted" style="margin:-6px 0 0;font-size:13px">“Avtomatik” — agent o‘zi bajaradi va xabar beradi. Xarid va pul chiqimi hech qachon avtomatik emas.</p>
      <div class="autonomy">
        ${Object.entries(c.actions).map(([k, a]) => `<label class="auto-row"><span>${esc(a.label)}</span>
          <select name="auto_${k}">${Object.entries(MODE).map(([v, l]) => `<option value="${v}" ${c.autonomy[k] === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`).join('')}
      </div>
      <div class="grid-2">
        <label class="field">Kunlik hisobot vaqti (Telegram)<input name="reportTime" type="time" value="${esc(c.reportTime)}"></label>
        <div class="field muted" style="justify-content:flex-end;font-weight:400;font-size:12px">Bo‘sh qoldirilsa, avtomatik yuborilmaydi. Hisobot Telegram ulangan rahbarlarga boradi.</div>
      </div>
    </section>
    <div class="sticky-save"><button class="btn primary" type="submit">Saqlash</button></div>
  </form>`;
}

function bindSettings(root, ctx) {
  const form = root.querySelector('#ai-form');
  const c = state.config;
  form.enabled.onchange = () => { form.querySelector('.switch em').textContent = form.enabled.checked ? 'Yoqilgan' : 'O‘chiq'; };
  const connBody = (id) => {
    const o = { model: form[`model_${id}`].value.trim(), baseUrl: form[`url_${id}`].value.trim() };
    const k = (form[`key_${id}`]?.value || '').trim();
    if (k) o.apiKey = k;
    return o;
  };
  const collect = () => ({
    enabled: form.enabled.checked,
    provider: form.querySelector('[name=primary]:checked')?.value || c.provider,
    fallback: form.fallback.value,
    connections: Object.fromEntries(Object.keys(c.connections).map((id) => [id, connBody(id)])),
    instructions: form.instructions.value, reportTime: form.reportTime.value,
    autonomy: Object.fromEntries(Object.keys(c.actions).map((k) => [k, form[`auto_${k}`].value])),
  });
  form.onsubmit = (e) => {
    e.preventDefault();
    act(form.querySelector('[type=submit]'), async () => {
      const body = collect();
      if (body.fallback === body.provider) body.fallback = '';
      await api.put('/ai/config', body);
      toast('Saqlandi'); ctx.refresh();
    });
  };
  root.querySelectorAll('[data-test]').forEach((b) => (b.onclick = () => act(b, async () => {
    const id = b.dataset.test;
    const r = await api.post('/ai/test', { provider: id, ...connBody(id) });
    toast(`${c.connections[id].label} ishlayapti — ${r.model}, ${(r.ms / 1000).toFixed(1)} s`);
    if ((form[`key_${id}`]?.value || '').trim()) await api.put('/ai/config', { connections: { [id]: connBody(id) } });
    ctx.refresh();
  })));
  // Claude obunasi: Ulash → claude.ai → kod → token
  const flow = root.querySelector('.sub-flow');
  root.querySelector('[data-sub-login]')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    const tab = window.open('about:blank', '_blank'); // popup bloklanmasligi uchun darhol ochamiz
    try {
      const r = await api.post('/ai/claude-login/start', {});
      flow.hidden = false; e.target.closest('button').hidden = true;
      const a = flow.querySelector('[data-sub-url]'); a.href = r.url;
      if (tab) tab.location.href = r.url;
      flow.querySelector('[name=sub_code]').focus();
    } catch (err) { tab?.close(); throw err; }
  }));
  root.querySelector('[data-sub-finish]')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    const code = form.sub_code.value.trim();
    if (!code) throw new Error('Avval claude.ai bergan kodni qo‘ying');
    await api.post('/ai/claude-login/finish', { code });
    toast('Claude akkaunti ulandi'); ctx.refresh();
  }));
  form.sub_code?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); root.querySelector('[data-sub-finish]').click(); } });
  root.querySelector('[data-sub-cancel]')?.addEventListener('click', async () => { await api.post('/ai/claude-login/cancel', {}).catch(() => {}); ctx.refresh(); });
  root.querySelector('[data-sub-logout]')?.addEventListener('click', (e) => {
    if (!window.confirm('Claude akkauntini uzasizmi? Agent zaxira provayderga o‘tadi.')) return;
    act(e.currentTarget, async () => { await api.post('/ai/claude-login/logout', {}); toast('Claude akkaunti uzildi'); ctx.refresh(); });
  });
  // Codex (ChatGPT obunasi): havola + bir martalik kod → tasdiqlanishini kutamiz
  const cxFlow = root.querySelector('[data-cx-flow]');
  let cxPoll = null;
  const stopPoll = () => { clearInterval(cxPoll); cxPoll = null; };
  const startPoll = () => {
    stopPoll();
    cxPoll = setInterval(async () => {
      if (!document.body.contains(cxFlow)) return stopPoll();
      try {
        const st = await api.get('/ai/codex-login/status');
        if (st.connected) { stopPoll(); toast('ChatGPT akkaunti ulandi'); ctx.refresh(); }
        else if (st.state === 'error') { stopPoll(); toast(`Ulanmadi: ${st.error || 'xato'}`, 'error'); ctx.refresh(); }
        else if (st.state === 'idle') { stopPoll(); ctx.refresh(); }
      } catch { /* tarmoq — keyingi urinish */ }
    }, 3000);
  };
  const showCx = (r) => {
    cxFlow.hidden = false; root.querySelector('[data-cx-login]').hidden = true;
    cxFlow.querySelector('[data-cx-url]').href = r.url;
    cxFlow.querySelector('[data-cx-code]').textContent = r.code;
    startPoll();
  };
  root.querySelector('[data-cx-login]')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    const tab = window.open('about:blank', '_blank');
    try { const r = await api.post('/ai/codex-login/start', {}); showCx(r); if (tab) tab.location.href = r.url; } catch (err) { tab?.close(); throw err; }
  }));
  if (cxFlow && c.codexSub?.login?.state === 'pending' && c.codexSub.login.code) showCx(c.codexSub.login);
  root.querySelector('[data-cx-copy]')?.addEventListener('click', async (e) => {
    try { await navigator.clipboard.writeText(cxFlow.querySelector('[data-cx-code]').textContent); toast('Kod nusxalandi'); } catch { /* */ }
  });
  root.querySelector('[data-cx-cancel]')?.addEventListener('click', async () => { stopPoll(); await api.post('/ai/codex-login/cancel', {}).catch(() => {}); ctx.refresh(); });
  root.querySelector('[data-cx-logout]')?.addEventListener('click', (e) => {
    if (!window.confirm('ChatGPT akkauntini uzasizmi? Agent zaxira provayderga o‘tadi.')) return;
    act(e.currentTarget, async () => { await api.post('/ai/codex-login/logout', {}); toast('ChatGPT akkaunti uzildi'); ctx.refresh(); });
  });
  // Fon musiqasi (Jamendo)
  root.querySelector('[data-mus-save]')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    const k = form.mus_key.value.trim();
    if (!k) throw new Error('Jamendo Client ID ni kiriting');
    await api.put('/ai/music-config', { jamendoId: k });
    toast('Musiqa manbasi saqlandi'); ctx.refresh();
  }));
  root.querySelector('[data-mus-rm]')?.addEventListener('click', (e) => {
    if (!window.confirm('Jamendo ID ni o‘chirasizmi?')) return;
    act(e.currentTarget, async () => { await api.put('/ai/music-config', { removeKey: true }); toast('O‘chirildi'); ctx.refresh(); });
  });
  form.mus_key?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); root.querySelector('[data-mus-save]').click(); } });
  // Video vositalari
  root.querySelector('[data-vt-save]')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    await api.put('/ai/video-tools', { voice: form.vt_voice.value, rate: form.vt_rate.value, brand: form.vt_brand.value.trim() });
    toast('Video sozlamasi saqlandi'); ctx.refresh();
  }));
  root.querySelector('[data-vt-check]')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    await api.put('/ai/video-tools', { recheck: true });
    toast('Qayta tekshirildi'); ctx.refresh();
  }));
  // AI video (Gemini Omni)
  root.querySelector('[data-vg-save]')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    const body = { model: form.vg_model.value.trim(), resolution: form.vg_res.value };
    const k = form.vg_key.value.trim();
    if (k) body.apiKey = k;
    await api.put('/ai/video-config', body);
    toast('AI video sozlamasi saqlandi'); ctx.refresh();
  }));
  root.querySelector('[data-vg-rm]')?.addEventListener('click', (e) => {
    if (!window.confirm('AI video kalitini o‘chirasizmi?')) return;
    act(e.currentTarget, async () => { await api.put('/ai/video-config', { removeKey: true }); toast('Kalit o‘chirildi'); ctx.refresh(); });
  });
  form.vg_key?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); root.querySelector('[data-vg-save]').click(); } });
  root.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => {
    const id = b.dataset.rm;
    if (!window.confirm(`${c.connections[id].label} kalitini o‘chirasizmi?`)) return;
    act(b, async () => {
      const body = { connections: { [id]: { removeKey: true } } };
      if (id === c.provider && !c.fallback) body.enabled = false;
      await api.put('/ai/config', body); toast('Kalit o‘chirildi'); ctx.refresh();
    });
  }));
}
