// Yozishmalar: Instagram, Facebook va Telegram mijozlari bilan barcha suhbatlar (har bir xabar saqlanadi) + Avto-javob
import { api } from '../api.js';
import { esc, icons, toast, act, ic } from '../ui.js';

export const inboxMeta = { label: 'Yozishmalar', sub: ['Suhbatlar', 'Avto-javob'], current: () => (st.tab === 'rules' ? 1 : 0) };

const CH = {
  instagram: { name: 'Instagram', cls: 'ch-ig', short: 'IG' },
  facebook: { name: 'Facebook', cls: 'ch-fb', short: 'FB' },
  telegram: { name: 'Telegram', cls: 'ch-tg', short: 'TG' },
};
const STAGE = { new: 'Yangi', contacted: 'Bog‘lanildi', measure: 'O‘lchov', offer: 'Taklif', contract: 'Shartnoma', lost: 'Yo‘qotilgan' };
const SENDER = { auto: 'Avto-javob', ai: 'AI', client: '' };

// Sahifa qayta chizilganda ham saqlanadigan holat
const st = { tab: 'chats', channel: '', status: '', q: '', sel: null, drafts: new Map(), rules: null };

const isMobile = () => document.documentElement.classList.contains('m');
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
function timeShort(iso) {
  if (!iso) return '';
  const d = new Date(iso); const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'kecha';
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
}
const UZ_M = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const dayUz = (iso) => { const d = new Date(iso); return `${d.getDate()}-${UZ_M[d.getMonth()]}`; };
const timeFull = (iso) => new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export async function renderInbox(root, ctx) {
  // yozilayotgan matn yo'qolmasin
  const ta = root.querySelector('#ib-text');
  if (ta && st.sel) st.drafts.set(st.sel, ta.value);
  if (Number(ctx.params?.get('c'))) st.sel = Number(ctx.params.get('c')); // bot xabaridan: #/yozishmalar?c=5
  const sub = sessionStorage.getItem('sub:yozishmalar');
  if (sub !== null) { st.tab = sub === '1' ? 'rules' : 'chats'; sessionStorage.removeItem('sub:yozishmalar'); }

  const canRules = ctx.me.permissions.includes('settings');
  if (st.tab === 'rules') return renderRules(root, ctx, canRules);

  const qs = new URLSearchParams();
  if (st.channel) qs.set('channel', st.channel);
  if (st.status) qs.set('status', st.status);
  if (st.q) qs.set('q', st.q);
  const [list, thread] = await Promise.all([
    api.get(`/inbox?${qs}`),
    st.sel ? api.get(`/inbox/${st.sel}`).catch(() => null) : null,
  ]);
  if (st.sel && !thread) st.sel = null;
  const total = Object.values(list.counts).reduce((a, c) => a + c.total, 0);
  const unread = Object.values(list.counts).reduce((a, c) => a + c.unread, 0);
  const mobileThread = isMobile() && thread;

  const prevScroll = root.querySelector('.ib-list')?.scrollTop || 0;
  root.innerHTML = `
  ${mobileThread ? '' : `${ctx.topbar()}
  <div class="page-head">
    <div><h1>Yozishmalar</h1><p>${total} ta suhbat${unread ? ` · <b class="text-red">${unread} ta o‘qilmagan</b>` : ''} · har bir xabar saqlanadi</p></div>
    <div class="seg" role="tablist">
      <button type="button" class="on" role="tab" aria-selected="true">Suhbatlar</button>
      <button type="button" data-tab="rules" role="tab" aria-selected="false">Avto-javob ${list.autoEnabled ? '<span class="dot-on"></span>' : ''}</button>
    </div>
  </div>
  ${connBanner(list.connected, canRules)}`}
  <div class="ib ${thread ? 'has-sel' : ''}">
    ${mobileThread ? '' : `<section class="ib-side card">
      <div class="ib-filters">
        <label class="search ib-search">${icons.search}<input id="ib-q" type="search" placeholder="Ism, matn yoki telefon" value="${esc(st.q)}" aria-label="Qidirish"></label>
        <div class="ib-chips" role="group" aria-label="Kanal">
          ${[['', 'Barchasi', total], ...Object.entries(CH).map(([k, v]) => [k, v.name, list.counts[k]?.total || 0])].map(([k, n, c]) =>
            `<button type="button" class="ib-chip ${st.channel === k ? 'on' : ''}" data-ch="${k}">${k ? `<i class="ch-dot ${CH[k].cls}"></i>` : ''}${esc(n)} <small>${c}</small></button>`).join('')}
          <button type="button" class="ib-chip ${st.status === 'unread' ? 'on' : ''}" data-st="unread">O‘qilmagan <small>${unread}</small></button>
        </div>
      </div>
      <div class="ib-list" role="list">
        ${list.conversations.map((c) => convRow(c)).join('') || `<p class="empty" style="margin:8px">${st.q || st.channel || st.status ? 'Mos suhbat topilmadi' : 'Hozircha yozishma yo‘q. Meta va Telegram ulangach, mijozlar xabarlari shu yerga tushadi.'}</p>`}
      </div>
    </section>`}
    ${thread ? threadView(thread) : (isMobile() ? '' : `<section class="ib-main card ib-empty"><div>${ic('message')}</div><p>Suhbatni tanlang</p><small class="muted">Instagram, Facebook va Telegram xabarlari bir joyda</small></section>`)}
  </div>`;

  // ---- hodisalar ----
  const list$ = root.querySelector('.ib-list');
  if (list$) list$.scrollTop = prevScroll;
  root.querySelector('[data-tab="rules"]')?.addEventListener('click', () => { st.tab = 'rules'; ctx.refresh(); });
  root.querySelectorAll('[data-ch]').forEach((b) => (b.onclick = () => { st.channel = b.dataset.ch; st.status = ''; ctx.refresh(); }));
  root.querySelector('[data-st]')?.addEventListener('click', () => { st.status = st.status === 'unread' ? '' : 'unread'; ctx.refresh(); });
  let qt; const q = root.querySelector('#ib-q');
  if (q) q.oninput = () => { clearTimeout(qt); qt = setTimeout(() => { st.q = q.value.trim(); ctx.refresh().then?.(() => { const n = root.querySelector('#ib-q'); n?.focus(); n?.setSelectionRange(n.value.length, n.value.length); }); }, 350); };
  root.querySelectorAll('[data-conv]').forEach((b) => (b.onclick = () => { st.sel = Number(b.dataset.conv); ctx.refresh(); }));
  if (!thread) return;

  const msgs = root.querySelector('.ib-msgs');
  msgs.scrollTop = msgs.scrollHeight;
  const text = root.querySelector('#ib-text');
  text.value = st.drafts.get(thread.conversation.id) || '';
  const grow = () => { text.style.height = 'auto'; text.style.height = `${Math.min(text.scrollHeight, 160)}px`; };
  grow(); text.oninput = () => { st.drafts.set(thread.conversation.id, text.value); grow(); };
  if (!isMobile()) text.focus();
  const send = async () => {
    const body = text.value.trim();
    if (!body) return;
    const btn = root.querySelector('#ib-send');
    await act(btn, async () => {
      try { await api.post(`/inbox/${thread.conversation.id}/messages`, { text: body }); }
      finally { st.drafts.delete(thread.conversation.id); }
      ctx.refresh();
    });
  };
  root.querySelector('#ib-send').onclick = send;
  text.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !isMobile()) { e.preventDefault(); send(); } };
  root.querySelector('#ib-back')?.addEventListener('click', () => { st.sel = null; ctx.refresh(); });
  root.querySelector('#ib-ai')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    const r = await api.post(`/inbox/${thread.conversation.id}/draft`);
    if (!r.text) return toast('Javob kutayotgan mijoz xabari yo‘q');
    text.value = r.text; st.drafts.set(thread.conversation.id, r.text); grow(); text.focus();
  }));
  root.querySelectorAll('[data-quick]').forEach((b) => (b.onclick = () => { text.value = b.dataset.quick; st.drafts.set(thread.conversation.id, text.value); grow(); text.focus(); }));
  root.querySelector('#ib-close')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    const closed = thread.conversation.status === 'closed';
    await api.patch(`/inbox/${thread.conversation.id}`, { status: closed ? 'open' : 'closed' });
    toast(closed ? 'Suhbat qayta ochildi' : 'Suhbat yopildi');
    ctx.refresh();
  }));
  root.querySelector('#ib-bot')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    const paused = e.currentTarget.dataset.paused === '1';
    await api.patch(`/inbox/${thread.conversation.id}`, { takeover: !paused });
    toast(paused ? 'Avto-javob bu suhbatda qayta yoqildi' : 'Avto-javob bu suhbatda vaqtincha to‘xtatildi');
    ctx.refresh();
  }));
  root.querySelector('#ib-lead')?.addEventListener('click', () => { location.hash = '#/crm'; });
}

function connBanner(conn, canRules) {
  const off = Object.entries(conn).filter(([, v]) => !v).map(([k]) => CH[k].name);
  if (!off.length) return '';
  return `<div class="ib-banner">ℹ️ <span><b>${off.join(', ')}</b> ulanmagan — bu kanallardan xabarlar kelmaydi.${canRules ? ' <a href="#/sozlamalar">Sozlamalar → Meta / Telegram</a>' : ' Rahbardan ulashni so‘rang.'}</span></div>`;
}

function convRow(c) {
  const ch = CH[c.channel];
  const active = st.sel === c.id;
  return `<button type="button" role="listitem" class="ib-row ${active ? 'active' : ''} ${c.unread ? 'unread' : ''} ${c.status === 'closed' ? 'closed' : ''}" data-conv="${c.id}">
    <span class="ib-ava">${esc(initials(c.name || c.username))}<i class="ch-badge ${ch.cls}" title="${ch.name}">${ch.short}</i></span>
    <span class="ib-row-body">
      <span class="ib-row-top"><b>${esc(c.name || c.username || 'Mijoz')}</b><time>${timeShort(c.last_message_at)}</time></span>
      <span class="ib-row-bot"><span class="ib-last">${esc(c.last_text || '')}</span>${c.unread ? `<span class="ib-unread">${c.unread}</span>` : ''}</span>
    </span>
  </button>`;
}

function threadView({ conversation: c, messages }) {
  const ch = CH[c.channel];
  const robotPaused = c.last_human_at && Date.now() - new Date(c.last_human_at).getTime() < 30 * 60_000;
  let lastDay = '';
  const bubbles = messages.map((m) => {
    const day = dayUz(m.created_at);
    const sep = day !== lastDay ? `<div class="ib-day"><span>${day}</span></div>` : '';
    lastDay = day;
    const who = m.direction === 'out' ? (SENDER[m.sender] ?? esc(m.sender)) : '';
    return `${sep}<div class="ib-msg ${m.direction} ${m.sender === 'auto' || m.sender === 'ai' ? 'bot' : ''} ${m.status === 'failed' ? 'failed' : ''}">
      <div class="ib-bubble">${esc(m.text).replace(/\n/g, '<br>')}</div>
      <div class="ib-meta">${who ? `<span>${who}</span>` : ''}<time title="${timeFull(m.created_at)}">${new Date(m.created_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</time>${m.status === 'failed' ? `<span class="text-red" title="${esc(m.error || '')}">${ic('alert')}yuborilmadi</span>` : ''}</div>
    </div>`;
  }).join('');
  const quick = ['Assalomu alaykum! Bepul o‘lchovga qachon qulay?', 'Telefon raqamingizni qoldirsangiz, menejer qo‘ng‘iroq qiladi.', 'Rahmat! Katalogni hozir yuboraman.'];
  return `<section class="ib-main card">
    <header class="ib-head">
      <button type="button" class="round-btn ib-back" id="ib-back" aria-label="Orqaga">‹</button>
      <span class="ib-ava sm">${esc(initials(c.name || c.username))}<i class="ch-badge ${ch.cls}">${ch.short}</i></span>
      <div class="ib-who">
        <b>${esc(c.name || c.username || 'Mijoz')}</b>
        <small>${ch.name}${c.username ? ` · @${esc(c.username)}` : ''}${c.lead_phone ? ` · ${esc(c.lead_phone)}` : ''}</small>
      </div>
      <div class="ib-actions">
        <button type="button" class="btn sm" id="ib-bot" data-paused="${robotPaused ? 1 : 0}" title="Bu suhbatda avto-javobni boshqarish">${robotPaused ? `${ic('zap')}Avto-javobni yoqish` : `${ic('user')}Men javob beraman`}</button>
        <button type="button" class="btn sm" id="ib-close">${c.status === 'closed' ? 'Qayta ochish' : 'Yopish'}</button>
      </div>
    </header>
    ${c.lead_id ? `<button type="button" class="ib-lead" id="ib-lead">
      <span>CRM: <b>${esc(c.lead_name || '')}</b> · ${esc(c.lead_item || '')}</span>
      <span class="pill p-ok">${esc(STAGE[c.lead_stage] || c.lead_stage || '')}</span>
      ${c.campaign_name ? `<span class="pill ib-camp" title="Reklama kampaniyasi">${ic('megaphone')}${esc(c.campaign_name)}</span>` : ''}
    </button>` : ''}
    <div class="ib-msgs" aria-live="polite">${bubbles || '<p class="empty">Xabarlar yo‘q</p>'}</div>
    <div class="ib-quick">${quick.map((x) => `<button type="button" data-quick="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    <div class="ib-compose">
      <button type="button" class="round-btn" id="ib-ai" title="AI javob qoralamasi" aria-label="AI javob qoralamasi">${icons.spark}</button>
      <textarea id="ib-text" rows="1" placeholder="${ch.name} orqali javob yozing…" aria-label="Javob matni"></textarea>
      <button type="button" class="btn primary ib-send" id="ib-send" aria-label="Yuborish">${icons.send}</button>
    </div>
  </section>`;
}

// ---------------------------------------------------------------- Avto-javob sozlamalari
async function renderRules(root, ctx, canEdit) {
  const [r, stats] = await Promise.all([api.get('/inbox/rules'), api.get('/inbox/stats')]);
  st.rules = r;
  const dis = canEdit ? '' : 'disabled';
  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head">
    <div><h1>Avto-javob</h1><p>Mijoz yozganda robot darhol javob beradi. Operator yozsa, robot ${r.takeoverMin} daqiqa aralashmaydi.</p></div>
    <div class="seg" role="tablist">
      <button type="button" data-tab="chats" role="tab" aria-selected="false">Suhbatlar</button>
      <button type="button" class="on" role="tab" aria-selected="true">Avto-javob</button>
    </div>
  </div>
  <div class="kpis">
    <div class="kpi"><span>Kiruvchi xabarlar</span><strong>${stats.incoming}</strong><small>Oxirgi 30 kun</small></div>
    <div class="kpi"><span>Avto-javoblar</span><strong>${stats.auto}</strong><small>Qoidalar bo‘yicha</small></div>
    <div class="kpi"><span>AI javoblari</span><strong>${stats.ai}</strong><small>${r.useAI ? 'AI yoqilgan' : 'AI o‘chiq'}</small></div>
    <div class="kpi"><span>Operator javoblari</span><strong>${stats.operator}</strong><small>Xodimlar yozgan</small></div>
  </div>
  ${canEdit ? '' : `<div class="ib-banner">${ic('lock')}Faqat ko‘rish: qoidalarni rahbar (Sozlamalar ruxsati) o‘zgartiradi.</div>`}
  <form class="ib-rules" id="rules-form">
    <section class="card">
      <div class="card-head"><h2 class="sm">Asosiy</h2>
        <label class="switch"><input type="checkbox" name="enabled" ${r.enabled ? 'checked' : ''} ${dis}><span></span><b>${r.enabled ? 'Yoqilgan' : 'O‘chirilgan'}</b></label></div>
      <div class="ib-ch-toggles">${Object.entries(CH).map(([k, v]) => `<label class="switch"><input type="checkbox" name="ch_${k}" ${r.channels[k] ? 'checked' : ''} ${dis}><span></span>${v.name}</label>`).join('')}</div>
      <label class="field">Salomlashish (yangi mijozga birinchi javob)<textarea name="greeting" ${dis}>${esc(r.greeting)}</textarea></label>
      <label class="field">Mijoz telefon raqamini yozganda<textarea name="phoneThanks" ${dis}>${esc(r.phoneThanks)}</textarea></label>
      <label class="field">Operator yozgandan keyin pauza (daqiqa)<input type="number" min="0" max="1440" name="takeoverMin" value="${r.takeoverMin}" ${dis}></label>
      <label class="switch ib-ai-row"><input type="checkbox" name="useAI" ${r.useAI ? 'checked' : ''} ${dis}><span></span>Qoidaga tushmagan savollarga AI javob bersin (AI agent → Sozlamalar’da kalit kerak)</label>
    </section>
    <section class="card">
      <div class="card-head"><h2 class="sm">Ish vaqti</h2>
        <label class="switch"><input type="checkbox" name="wh_enabled" ${r.workHours.enabled ? 'checked' : ''} ${dis}><span></span>Hisobga olish</label></div>
      <div class="grid-2">
        <label class="field">Boshlanishi (Toshkent)<input type="time" name="wh_from" value="${r.workHours.from}" ${dis}></label>
        <label class="field">Tugashi<input type="time" name="wh_to" value="${r.workHours.to}" ${dis}></label>
      </div>
      <label class="field">Ish vaqtidan tashqari javob<textarea name="afterHours" ${dis}>${esc(r.afterHours)}</textarea></label>
    </section>
    <section class="card kw-card">
      <div class="card-head"><h2 class="sm">Kalit so‘zlar</h2>${canEdit ? '<button type="button" class="card-link" id="kw-add">+ Qoida qo‘shish</button>' : ''}</div>
      <p class="muted" style="margin:0;font-size:13px">Xabarda vergul bilan yozilgan so‘zlardan biri bo‘lsa — shu javob yuboriladi.</p>
      <div id="kw-list">${r.keywords.map((k, i) => kwRow(k, i, dis)).join('')}</div>
    </section>
    ${canEdit ? '<div class="ib-save"><button class="btn primary" type="submit">Saqlash</button></div>' : ''}
  </form>`;
  root.querySelector('[data-tab="chats"]').onclick = () => { st.tab = 'chats'; ctx.refresh(); };
  if (!canEdit) return;
  const form = root.querySelector('#rules-form');
  root.querySelector('#kw-add').onclick = () => {
    const list = root.querySelector('#kw-list');
    list.insertAdjacentHTML('beforeend', kwRow({ match: '', reply: '' }, list.children.length, ''));
    bindKw(); list.lastElementChild.querySelector('input').focus();
  };
  const bindKw = () => root.querySelectorAll('[data-kw-del]').forEach((b) => (b.onclick = () => b.closest('.kw-row').remove()));
  bindKw();
  form.onsubmit = (e) => {
    e.preventDefault();
    act(form.querySelector('[type=submit]'), async () => {
      const f = form.elements;
      await api.put('/inbox/rules', {
        enabled: f.enabled.checked,
        channels: Object.fromEntries(Object.keys(CH).map((k) => [k, f[`ch_${k}`].checked])),
        greeting: f.greeting.value, phoneThanks: f.phoneThanks.value, afterHours: f.afterHours.value,
        takeoverMin: Number(f.takeoverMin.value), useAI: f.useAI.checked,
        workHours: { enabled: f.wh_enabled.checked, from: f.wh_from.value, to: f.wh_to.value },
        keywords: [...form.querySelectorAll('.kw-row')].map((row) => ({ match: row.querySelector('[name=kw_m]').value, reply: row.querySelector('[name=kw_r]').value })),
      });
      toast('Avto-javob saqlandi');
      ctx.refresh();
    });
  };
}

function kwRow(k, i, dis) {
  return `<div class="kw-row">
    <label class="field">Kalit so‘zlar<input name="kw_m" value="${esc(k.match)}" placeholder="narx, qancha, цена" ${dis}></label>
    <label class="field">Javob<textarea name="kw_r" rows="2" ${dis}>${esc(k.reply)}</textarea></label>
    ${dis ? '' : `<button type="button" class="kw-del" data-kw-del="${i}" aria-label="Qoidani o‘chirish">${ic('x')}</button>`}
  </div>`;
}
