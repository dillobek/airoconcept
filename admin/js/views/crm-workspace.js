// CRM ish joyi sahifalari: Mijozlar bazasi, Kalendar, Tijoriy takliflar (KP), Sotuv rejasi va reyting.
// crm.js chaqiradi: render(root, ctx, head) — head(sarlavha, izoh, tugmalar) CRM'ning umumiy sarlavhasi va tablari.
import { api } from '../api.js';
import { esc, money, mln, pct, ic, toast, openModal, act, openDrawer, fmtDT, toDateInput } from '../ui.js';

const isMobile = () => document.documentElement.classList.contains('m');
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const pad = (n) => String(n).padStart(2, '0');
const WD = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtD = (iso) => (iso ? `${pad(new Date(iso).getDate())}.${pad(new Date(iso).getMonth() + 1)}.${new Date(iso).getFullYear()}` : '—');
const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// =====================================================================================
// 1. Mijozlar bazasi
// =====================================================================================
const CST = { lead: ['Lid', 'p-today'], client: ['Mijoz', 'p-ok'], repeat: ['Doimiy mijoz', 'p-brand'], lost: ['Yo‘qotilgan', 'p-muted'] };
const cs = { q: '', status: '' };
let clientsData = null;

export async function renderClients(root, ctx, head) {
  clientsData = await api.get('/crm/customers');
  drawClients(root, ctx, head);
}

function drawClients(root, ctx, head) {
  const { stats } = clientsData;
  const q = cs.q.trim().toLowerCase();
  let list = clientsData.customers;
  if (q) list = list.filter((c) => [c.name, c.phone, c.region, c.manager, c.tags.join(' ')].join(' ').toLowerCase().includes(q));
  if (cs.status === 'debt') list = list.filter((c) => c.debt > 0);
  else if (cs.status) list = list.filter((c) => c.status === cs.status);

  root.innerHTML = `
  ${head('Mijozlar bazasi', `${stats.total} ta mijoz · <b>${stats.clients}</b> tasi buyurtma bergan · ${stats.repeat} ta qayta xarid`)}
  <div class="ws-kpis">
    <div class="ws-kpi"><span>Jami mijozlar</span><b>${stats.total}</b><small>lid va buyurtmachilar</small></div>
    <div class="ws-kpi"><span>Buyurtmachilar</span><b>${stats.clients}</b><small>konversiya ${pct(stats.clients, stats.total)}%</small></div>
    <div class="ws-kpi"><span>Doimiy mijozlar</span><b>${stats.repeat}</b><small>2+ buyurtma</small></div>
    <button type="button" class="ws-kpi ${cs.status === 'debt' ? 'on' : ''} ${stats.debt ? 'warn' : ''}" data-cst="debt"><span>Mijozlar qarzi</span><b>${mln(stats.debt)}</b><small>${stats.debtors} ta qarzdor</small></button>
    <div class="ws-kpi"><span>Jami tushum</span><b>${mln(stats.revenue)}</b><small>so‘m to‘langan</small></div>
  </div>
  <section class="card ws-card">
    <div class="ws-toolbar">
      <label class="search sm">${ic('search')}<span class="sr-only">Qidiruv</span><input id="cs-q" placeholder="Ism, telefon, hudud, teg…" value="${esc(cs.q)}"></label>
      <div class="seg sm" role="tablist">${[['', 'Hammasi'], ['lead', 'Lidlar'], ['client', 'Mijozlar'], ['repeat', 'Doimiy'], ['debt', 'Qarzdorlar'], ['lost', 'Yo‘qotilgan']]
        .map(([k, l]) => `<button type="button" class="${cs.status === k ? 'on' : ''}" data-cst="${k}">${l}</button>`).join('')}</div>
      <span class="muted ws-count">${list.length} ta</span>
    </div>
    ${isMobile() ? `<div class="cs-cards">${list.map(csCard).join('') || '<p class="muted">Mijoz topilmadi</p>'}</div>` : `
    <div class="table-wrap"><table class="tbl cs-tbl">
      <thead><tr><th>Mijoz</th><th>Hudud</th><th class="num">Lid / buyurtma</th><th class="num">Shartnomalar</th><th class="num">Qarz</th><th>Holat</th><th>Oxirgi aloqa</th><th>Menejer</th></tr></thead>
      <tbody>${list.map((c) => `<tr class="row-link" data-cs="${esc(c.key)}" tabindex="0">
        <td><div class="cs-who"><span class="avatar sm">${esc(initials(c.name))}</span><div><b>${esc(c.name)}</b><small>${esc(c.phone || 'telefon yo‘q')}</small>
          ${c.tags.length ? `<div class="cs-tags">${c.tags.slice(0, 3).map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}</div></div></td>
        <td class="muted">${esc((c.region || '—').split(',')[0])}</td>
        <td class="num">${c.leadsCount} / ${c.ordersCount}</td>
        <td class="num">${c.total ? `<b>${mln(c.total)}</b>` : '—'}</td>
        <td class="num ${c.debt ? 'text-red' : 'muted'}">${c.debt ? mln(c.debt) : '—'}</td>
        <td><span class="pill ${CST[c.status][1]}">${CST[c.status][0]}</span>${c.stageName && c.status === 'lead' ? `<small class="cs-stage">${esc(c.stageName)}</small>` : ''}</td>
        <td class="muted nowrap">${c.lastAt ? fmtDT(c.lastAt) : '—'}</td>
        <td class="muted">${esc(c.manager || '—')}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Mijoz topilmadi</td></tr>'}</tbody>
    </table></div>`}
  </section>`;

  ctx.bindTabs?.();
  const qi = root.querySelector('#cs-q');
  qi.oninput = debounce(() => { cs.q = qi.value; const pos = qi.selectionStart; drawClients(root, ctx, head); const n = root.querySelector('#cs-q'); n.focus(); n.setSelectionRange(pos, pos); }, 250);
  root.querySelectorAll('[data-cst]').forEach((b) => (b.onclick = () => { cs.status = cs.status === b.dataset.cst && b.dataset.cst ? '' : b.dataset.cst; drawClients(root, ctx, head); }));
  root.querySelectorAll('[data-cs]').forEach((el) => {
    el.onclick = () => openCustomer(el.dataset.cs, ctx);
    el.onkeydown = (e) => { if (e.key === 'Enter') openCustomer(el.dataset.cs, ctx); };
  });
}

const csCard = (c) => `<button type="button" class="cs-card" data-cs="${esc(c.key)}">
  <span class="avatar sm">${esc(initials(c.name))}</span>
  <span class="cs-card-main"><b>${esc(c.name)}</b><small>${esc(c.phone || 'telefon yo‘q')} · ${esc((c.region || '').split(',')[0] || '—')}</small></span>
  <span class="cs-card-side"><span class="pill ${CST[c.status][1]}">${CST[c.status][0]}</span>${c.debt ? `<small class="text-red">qarz ${mln(c.debt)}</small>` : c.total ? `<small>${mln(c.total)}</small>` : ''}</span>
</button>`;

function openCustomer(key, ctx) {
  openDrawer({
    title: 'Mijoz',
    render: async (el, dr) => {
      const r = await api.get(`/crm/customers/${encodeURIComponent(key)}`);
      const c = r.customer;
      dr.setTitle(c.name);
      el.innerHTML = `
      <div class="cs-hero">
        <span class="avatar lg">${esc(initials(c.name))}</span>
        <div><h3>${esc(c.name)}</h3>
          <div class="cs-hero-meta">${c.phone ? `<a href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}">${ic('phone')}${esc(c.phone)}</a>` : '<span class="muted">telefon yo‘q</span>'}
            ${c.region ? `<span>${ic('globe')}${esc(c.region)}</span>` : ''}<span class="pill ${CST[c.status][1]}">${CST[c.status][0]}</span></div>
          ${c.tags.length ? `<div class="cs-tags">${c.tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}</div>
      </div>
      <div class="cs-stats">
        <div><small>Buyurtmalar</small><b>${c.ordersCount}</b></div>
        <div><small>Shartnomalar</small><b>${mln(c.total)}</b></div>
        <div><small>To‘langan</small><b>${mln(c.paid)}</b></div>
        <div class="${c.debt ? 'bad' : ''}"><small>Qarz</small><b>${mln(c.debt)}</b></div>
      </div>
      <div class="cs-quick">
        ${c.activeLeadId ? `<button class="btn primary sm" type="button" data-open-lead="${c.activeLeadId}">${ic('crm')}Faol lidni ochish</button>` : ''}
        <button class="btn sm" type="button" id="cs-newlead">${ic('plus')}Yangi lid (qayta xarid)</button>
      </div>

      <section class="lp-sec"><h3>Lidlar (${r.leads.length})</h3>
        <ul class="cs-list">${r.leads.map((l) => `<li><button type="button" data-open-lead="${l.id}"><span><b>${esc(l.item)}</b><small>${fmtD(l.created_at)} · ${esc(l.source || '')} · ${esc(l.manager_name || 'menejer yo‘q')}</small></span>
          <span class="cs-r">${l.sum ? `<b>${mln(l.sum)}</b>` : ''}<span class="pill ${l.stage === 'won' ? 'p-ok' : l.stage === 'lost' ? 'p-muted' : 'p-today'}">${esc(l.stageName)}</span></span></button></li>`).join('') || '<li class="muted">Lid yo‘q</li>'}</ul>
      </section>
      ${r.orders.length ? `<section class="lp-sec"><h3>Buyurtmalar (${r.orders.length})</h3>
        <ul class="cs-list">${r.orders.map((o) => `<li><a href="#/erp?order=${o.id}"><span><b>${esc(o.number)} · ${esc(o.item)}</b><small>${fmtD(o.created_at)}${o.due_date ? ` · topshirish ${fmtD(o.due_date)}` : ''}</small></span>
          <span class="cs-r"><b>${mln(o.total)}</b><small class="${o.total - o.paid > 0 ? 'text-red' : 'text-green'}">${o.total - o.paid > 0 ? `qarz ${mln(o.total - o.paid)}` : 'to‘langan'}</small></span></a></li>`).join('')}</ul></section>` : ''}
      ${r.offers.length ? `<section class="lp-sec"><h3>Tijoriy takliflar</h3><ul class="cs-list">${r.offers.map((o) => `<li><div class="cs-li"><span><b>${esc(o.number)} · ${esc(o.title)}</b><small>${fmtD(o.created_at)}</small></span><span class="cs-r"><b>${mln(o.total)}</b><span class="pill ${OST[o.status][1]}">${OST[o.status][0]}</span></span></div></li>`).join('')}</ul></section>` : ''}
      ${r.payments.length ? `<section class="lp-sec"><h3>To‘lovlar</h3><ul class="cs-list">${r.payments.map((p) => `<li><div class="cs-li"><span><b>${money(p.amount)} so‘m</b><small>${esc(p.number)} · ${p.method === 'naqd' ? 'naqd' : 'karta'} · ${fmtD(p.date)}</small></span></div></li>`).join('')}</ul></section>` : ''}

      <section class="lp-sec"><h3>Izoh va eslatmalar</h3>
        ${r.editable ? `<form id="cs-note" class="lp-grid">
          <label class="field span2">Izoh (xohishlari, oila, muhim tafsilotlar)<textarea name="note" rows="3">${esc(c.note)}</textarea></label>
          <label class="field">Tug‘ilgan kun<input type="date" name="birthday" value="${esc(c.birthday || '')}"></label>
          <label class="field">Teglar (vergul bilan)<input name="tags" value="${esc(c.tags.join(', '))}" placeholder="VIP, dizayner, ulgurji"></label>
          <div class="span2 lp-actions"><button class="btn sm primary" type="submit">Saqlash</button></div>
        </form>` : '<p class="muted">Izoh saqlash uchun mijozning lidiga telefon raqami kiriting.</p>'}
      </section>
      ${r.activities.length ? `<section class="lp-sec"><h3>So‘nggi harakatlar</h3><ul class="cs-feed">${r.activities.slice(0, 15).map((a) => `<li><b>${esc(a.user_name || 'Tizim')}</b> <time>${fmtDT(a.created_at)}</time>${a.text ? `<p>${esc(a.text)}</p>` : ''}</li>`).join('')}</ul></section>` : ''}`;

      el.querySelectorAll('[data-open-lead]').forEach((b) => (b.onclick = () => { dr.close(); ctx.openLead(Number(b.dataset.openLead)); }));
      el.querySelectorAll('a[href^="#/erp"]').forEach((a) => a.addEventListener('click', () => dr.close()));
      el.querySelector('#cs-newlead').onclick = () => openModal({
        title: `${c.name} — yangi lid`,
        fields: [{ name: 'item', label: 'Nima buyurtma qilmoqchi', required: true, placeholder: 'Masalan, yotoqxona shkafi' }, { name: 'sum', label: 'Taxminiy summa (so‘m)', type: 'number' }],
        submitText: 'Lid ochish',
        onSubmit: async (v) => {
          const l = await api.post('/crm/leads', { name: c.name, phone: c.phone, item: v.item, sum: Number(v.sum) || 0, region: c.region, source: 'Tavsiya', temp: 'hot' });
          toast('Qayta xarid uchun lid ochildi'); await dr.rerender(); ctx.refresh(); ctx.openLead(l.id);
        },
      });
      const nf = el.querySelector('#cs-note');
      if (nf) nf.onsubmit = (e) => { e.preventDefault(); act(nf.querySelector('[type=submit]'), async () => {
        await api.put(`/crm/customers/${encodeURIComponent(key)}`, { note: nf.note.value, birthday: nf.birthday.value || null, tags: nf.tags.value });
        toast('Saqlandi'); await dr.rerender(); ctx.refresh();
      }); };
    },
  });
}

// =====================================================================================
// 2. Kalendar
// =====================================================================================
const ETYPE = {
  measure: ['O‘lchov', 'ruler', 'ev-measure'],
  action: ['Keyingi harakat', 'phone', 'ev-action'],
  task: ['Vazifa', 'task', 'ev-task'],
  delivery: ['Topshirish', 'contract', 'ev-delivery'],
};
const cal = { mode: 'week', anchor: new Date(), mine: false, hide: new Set() };
const startOfWeek = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

function calRange() {
  if (cal.mode === 'week' || isMobile()) { const f = startOfWeek(cal.anchor); return [f, addDays(f, isMobile() ? 14 : 7)]; }
  const first = new Date(cal.anchor.getFullYear(), cal.anchor.getMonth(), 1);
  const f = startOfWeek(first);
  return [f, addDays(f, 42)];
}

export async function renderCalendar(root, ctx, head) {
  const [from, to] = calRange();
  const d = await api.get(`/crm/calendar?from=${from.toISOString()}&to=${to.toISOString()}${cal.mine ? '&mine=1' : ''}`);
  const events = d.events.filter((e) => !cal.hide.has(e.type));
  const byDay = {};
  for (const e of events) (byDay[dayKey(new Date(e.at))] ||= []).push(e);
  const today = dayKey(new Date());
  const lateN = d.events.filter((e) => e.late && !e.done).length;
  const label = cal.mode === 'month' && !isMobile()
    ? `${MONTHS[cal.anchor.getMonth()]} ${cal.anchor.getFullYear()}`
    : `${from.getDate()} ${MONTHS[from.getMonth()]} — ${addDays(to, -1).getDate()} ${MONTHS[addDays(to, -1).getMonth()]}`;

  const chip = (e) => `<button type="button" class="ev ${ETYPE[e.type][2]} ${e.late && !e.done ? 'late' : ''} ${e.done ? 'done' : ''}" data-ev="${esc(e.key)}" ${e.movable && !isMobile() ? 'draggable="true"' : ''}
    title="${esc(`${ETYPE[e.type][0]} · ${hhmm(e.at)} · ${e.title}${e.sub ? ` — ${e.sub}` : ''}${e.who ? ` · ${e.who}` : ''}`)}">
    <span class="ev-t">${hhmm(e.at)}</span><span class="ev-n">${esc(e.title)}</span>${cal.mode === 'week' && e.sub ? `<span class="ev-s">${esc(e.sub)}</span>` : ''}
    ${cal.mode === 'week' && e.who ? `<span class="ev-w">${esc(e.who)}</span>` : ''}</button>`;

  let body;
  if (isMobile()) {
    const days = [...Array(14)].map((_, i) => addDays(from, i)).filter((x) => byDay[dayKey(x)] || dayKey(x) === today);
    body = `<div class="cal-agenda">${days.map((x) => `<div class="cal-ag-day ${dayKey(x) === today ? 'today' : ''}"><div class="cal-ag-h">${WD[(x.getDay() + 6) % 7]}, ${x.getDate()} ${MONTHS[x.getMonth()]}</div>
      ${(byDay[dayKey(x)] || []).map(chip).join('') || '<p class="muted">Reja yo‘q</p>'}</div>`).join('')}</div>`;
  } else if (cal.mode === 'week') {
    body = `<div class="cal-week">${[...Array(7)].map((_, i) => { const x = addDays(from, i); const k = dayKey(x); return `
      <div class="cal-col ${k === today ? 'today' : ''} ${i > 4 ? 'weekend' : ''}" data-day="${k}">
        <div class="cal-dh"><span>${WD[i]}</span><b>${x.getDate()}</b>${(byDay[k] || []).length ? `<i>${byDay[k].length}</i>` : ''}</div>
        <div class="cal-evs">${(byDay[k] || []).map(chip).join('')}</div>
      </div>`; }).join('')}</div>`;
  } else {
    body = `<div class="cal-month"><div class="cal-mh">${WD.map((w) => `<span>${w}</span>`).join('')}</div><div class="cal-grid">${[...Array(42)].map((_, i) => {
      const x = addDays(from, i); const k = dayKey(x); const list = byDay[k] || [];
      return `<div class="cal-cell ${k === today ? 'today' : ''} ${x.getMonth() !== cal.anchor.getMonth() ? 'other' : ''}" data-day="${k}">
        <span class="cal-dn">${x.getDate()}</span>${list.slice(0, 3).map(chip).join('')}${list.length > 3 ? `<button type="button" class="cal-more" data-more="${k}">+${list.length - 3} ta</button>` : ''}</div>`;
    }).join('')}</div></div>`;
  }

  root.innerHTML = `
  ${head('Kalendar', `O‘lchovlar, qo‘ng‘iroqlar, vazifalar va topshirishlar${lateN ? ` · <b class="text-red">${lateN} ta muddati o‘tgan</b>` : ''}`)}
  <section class="card ws-card crm-cal">
    <div class="ws-toolbar">
      <div class="cal-nav"><button type="button" class="icon-btn" data-cal="-1" aria-label="Oldingi">‹</button><button type="button" class="btn sm" data-cal="0">Bugun</button><button type="button" class="icon-btn" data-cal="1" aria-label="Keyingi">›</button>
        <b class="cal-label">${esc(label)}</b></div>
      ${isMobile() ? '' : `<div class="seg sm">${[['week', 'Hafta'], ['month', 'Oy']].map(([k, l]) => `<button type="button" class="${cal.mode === k ? 'on' : ''}" data-cmode="${k}">${l}</button>`).join('')}</div>`}
      <button type="button" class="fchip ${cal.mine ? 'on' : ''}" id="cal-mine">${ic('user')}Faqat meniki</button>
      <div class="cal-legend">${Object.entries(ETYPE).map(([k, [l, , c]]) => `<button type="button" class="lg ${c} ${cal.hide.has(k) ? 'off' : ''}" data-lg="${k}">${l}</button>`).join('')}</div>
    </div>
    ${body}
    ${!isMobile() ? '<p class="muted cal-hint">Hodisani boshqa kunga sudrab ko‘chiring — vaqti saqlanadi. Bosilganda lid kartasi ochiladi.</p>' : ''}
  </section>`;

  const evs = Object.fromEntries(d.events.map((e) => [e.key, e]));
  root.querySelectorAll('[data-cal]').forEach((b) => (b.onclick = () => {
    const n = Number(b.dataset.cal);
    if (!n) cal.anchor = new Date();
    else if (cal.mode === 'month' && !isMobile()) cal.anchor = new Date(cal.anchor.getFullYear(), cal.anchor.getMonth() + n, 1);
    else cal.anchor = addDays(cal.anchor, n * (isMobile() ? 14 : 7));
    ctx.refresh();
  }));
  root.querySelectorAll('[data-cmode]').forEach((b) => (b.onclick = () => { cal.mode = b.dataset.cmode; ctx.refresh(); }));
  root.querySelector('#cal-mine').onclick = () => { cal.mine = !cal.mine; ctx.refresh(); };
  root.querySelectorAll('[data-lg]').forEach((b) => (b.onclick = () => { cal.hide.has(b.dataset.lg) ? cal.hide.delete(b.dataset.lg) : cal.hide.add(b.dataset.lg); ctx.refresh(); }));
  root.querySelectorAll('[data-more]').forEach((b) => (b.onclick = () => { cal.mode = 'week'; cal.anchor = new Date(b.dataset.more); ctx.refresh(); }));
  root.querySelectorAll('[data-ev]').forEach((b) => {
    const e = evs[b.dataset.ev];
    b.onclick = () => {
      if (e.type === 'delivery') { location.hash = `#/erp?order=${e.orderId}`; return; }
      if (e.leadId) ctx.openLead(e.leadId);
    };
    b.addEventListener('dragstart', (ev) => { ev.dataTransfer.setData('text/x-ev', e.key); ev.dataTransfer.effectAllowed = 'move'; requestAnimationFrame(() => b.classList.add('dragging')); });
    b.addEventListener('dragend', () => { b.classList.remove('dragging'); root.querySelectorAll('.drop-on').forEach((x) => x.classList.remove('drop-on')); });
  });
  root.querySelectorAll('[data-day]').forEach((col) => {
    col.addEventListener('dragover', (ev) => { if (!ev.dataTransfer.types.includes('text/x-ev')) return; ev.preventDefault(); col.classList.add('drop-on'); });
    col.addEventListener('dragleave', (ev) => { if (!col.contains(ev.relatedTarget)) col.classList.remove('drop-on'); });
    col.addEventListener('drop', (ev) => {
      ev.preventDefault(); col.classList.remove('drop-on');
      const e = evs[ev.dataTransfer.getData('text/x-ev')];
      if (!e || dayKey(new Date(e.at)) === col.dataset.day) return;
      const old = new Date(e.at); const [y, m, dd] = col.dataset.day.split('-').map(Number);
      const at = new Date(y, m - 1, dd, old.getHours(), old.getMinutes());
      const id = e.type === 'task' ? e.taskId : e.leadId;
      act(null, async () => {
        await api.post('/crm/calendar/move', { type: e.type, id, at: at.toISOString() });
        toast(`${ETYPE[e.type][0]} ${at.getDate()} ${MONTHS[at.getMonth()]}ga ko‘chirildi${e.type === 'measure' ? ' — mijoz bilan qayta tasdiqlang' : ''}`);
        ctx.refresh();
      });
    });
  });
}

// =====================================================================================
// 3. Tijoriy takliflar (KP)
// =====================================================================================
const OST = { draft: ['Qoralama', 'p-muted'], sent: ['Yuborildi', 'p-today'], accepted: ['Qabul qilindi', 'p-ok'], rejected: ['Rad etildi', 'p-late'] };
const os = { status: '' };
const ITEM_HINTS = ['Oshxona garnituri', 'Shkaf-kupe', 'Kiyim shkafi', 'Yotoqxona garnituri', 'Bolalar xonasi', 'Mehmonxona devori', 'TV tumba', 'Garderob', 'Ofis stoli', 'Dahliz mebeli', 'Vanna xonasi tumbasi', 'Montaj va o‘rnatish', 'Yetkazib berish'];
const MAT_HINTS = ['LDSP Egger 18 mm', 'LDSP Kronospan 16 mm', 'MDF bo‘yalgan (matoviy)', 'MDF plyonkali', 'Akril fasad', 'Massiv yong‘oq', 'Kvars stoleshnitsa', 'HPL stoleshnitsa 38 mm', 'Blum furnitura', 'Hettich furnitura', 'GTV furnitura', 'Shisha / oyna'];

export async function renderOffers(root, ctx, head) {
  const d = await api.get(`/crm/offers${os.status ? `?status=${os.status}` : ''}`);
  const s = d.stats;
  root.innerHTML = `
  ${head('Tijoriy takliflar', 'Mebel smetasi → chiroyli taklif (PDF) → mijozga yuborish', `<button class="btn primary" type="button" id="kp-new">${ic('plus')}<span>Yangi taklif</span></button>`)}
  <div class="ws-kpis">
    <div class="ws-kpi"><span>Takliflar</span><b>${s.count}</b><small>${os.status ? OST[os.status][0].toLowerCase() : 'jami'}</small></div>
    <div class="ws-kpi"><span>Javob kutilmoqda</span><b>${s.sent}</b><small>${mln(s.openSum)} so‘m</small></div>
    <div class="ws-kpi"><span>Qabul qilindi</span><b class="text-green">${s.accepted}</b><small>${mln(s.acceptedSum)} so‘m</small></div>
    <div class="ws-kpi"><span>Qabul qilish darajasi</span><b>${pct(s.accepted, s.accepted + d.offers.filter((o) => o.status === 'rejected').length)}%</b><small>qabul / (qabul + rad)</small></div>
  </div>
  <section class="card ws-card">
    <div class="ws-toolbar"><div class="seg sm">${[['', 'Hammasi'], ...Object.entries(OST).map(([k, v]) => [k, v[0]])].map(([k, l]) => `<button type="button" class="${os.status === k ? 'on' : ''}" data-ost="${k}">${l}</button>`).join('')}</div></div>
    ${d.offers.length ? `<div class="table-wrap"><table class="tbl">
      <thead><tr><th>№</th><th>Mijoz</th><th>Taklif</th><th class="num">Summa</th><th>Holat</th><th>Sana</th><th></th></tr></thead>
      <tbody>${d.offers.map((o) => `<tr class="row-link" data-kp="${o.id}" tabindex="0"><td><b>${esc(o.number)}</b></td>
        <td>${esc(o.lead_name || '—')}<small class="muted block">${esc(o.lead_phone || '')}</small></td>
        <td>${esc(o.title)}<small class="muted block">${o.items.length} ta pozitsiya${o.discount ? ` · chegirma ${o.discount}%` : ''}</small></td>
        <td class="num nowrap"><b>${money(o.total)}</b></td>
        <td><span class="pill ${OST[o.status][1]}">${OST[o.status][0]}</span></td>
        <td class="muted nowrap">${fmtD(o.created_at)}${o.valid_until ? `<small class="block ${new Date(o.valid_until) < new Date() && o.status === 'sent' ? 'text-red' : ''}">${fmtD(o.valid_until)} gacha</small>` : ''}</td>
        <td class="num nowrap"><button class="icon-btn" type="button" data-kp-print="${o.id}" title="Chop etish / PDF" aria-label="Chop etish">${ic('download')}</button></td></tr>`).join('')}</tbody>
    </table></div>` : `<div class="ws-empty">${ic('contract')}<b>Hali taklif yo‘q</b><p>Mijozga mebel smetasini tayyorlang: pozitsiyalar, materiallar, narx va chegirma — keyin PDF yoki yozishma orqali yuboring.</p><button class="btn primary" type="button" data-kp-new2>${ic('plus')}Birinchi taklifni tayyorlash</button></div>`}
  </section>`;
  const neu = () => offerEditor(null, d.leads, ctx);
  root.querySelector('#kp-new').onclick = neu;
  root.querySelector('[data-kp-new2]')?.addEventListener('click', neu);
  root.querySelectorAll('[data-ost]').forEach((b) => (b.onclick = () => { os.status = b.dataset.ost; ctx.refresh(); }));
  root.querySelectorAll('[data-kp]').forEach((tr) => {
    tr.onclick = (e) => { if (!e.target.closest('button')) openOffer(Number(tr.dataset.kp), d.leads, ctx); };
    tr.onkeydown = (e) => { if (e.key === 'Enter') openOffer(Number(tr.dataset.kp), d.leads, ctx); };
  });
  root.querySelectorAll('[data-kp-print]').forEach((b) => (b.onclick = () => act(b, async () => printOffer((await api.get(`/crm/offers/${b.dataset.kpPrint}`)).offer))));
  // lid kartasidan «Taklif tayyorlash» bosilgan bo'lsa
  const pre = Number(sessionStorage.getItem('kp:lead'));
  if (pre) { sessionStorage.removeItem('kp:lead'); offerEditor(null, d.leads, ctx, pre); }
}

function offerEditor(o, leads, ctx, leadId = null) {
  const dlg = document.getElementById('modal');
  const items = o ? o.items.map((x) => ({ ...x })) : [{ name: '', size: '', material: '', qty: 1, unit: 'dona', price: 0 }];
  const valid = o?.valid_until || toDateInput(new Date(Date.now() + 10 * 86_400_000).toISOString());
  const lead = leadId || o?.lead_id || '';
  const row = (x, i) => `<tr data-i="${i}">
    <td><input data-f="name" value="${esc(x.name)}" list="kp-items" placeholder="Masalan, oshxona garnituri" required></td>
    <td><input data-f="size" value="${esc(x.size)}" placeholder="3,2 × 0,6 m"></td>
    <td><input data-f="material" value="${esc(x.material)}" list="kp-mats" placeholder="LDSP / MDF / furnitura"></td>
    <td class="kp-qty"><input data-f="qty" type="number" min="0" step="0.01" value="${x.qty}"><select data-f="unit">${['dona', 'm', 'm²', 'komplekt', 'xizmat'].map((u) => `<option ${u === x.unit ? 'selected' : ''}>${u}</option>`).join('')}</select></td>
    <td><input data-f="price" type="number" min="0" step="1000" value="${x.price || ''}" placeholder="0"></td>
    <td class="num kp-sum">${money(x.qty * x.price)}</td>
    <td><button type="button" class="icon-btn" data-rm="${i}" aria-label="O‘chirish">${ic('trash')}</button></td></tr>`;
  dlg.innerHTML = `<form method="dialog" class="kp-ed">
    <h2>${o ? `${esc(o.number)} — tahrirlash` : 'Yangi tijoriy taklif'}</h2>
    <div class="grid-2">
      <label class="field">Mijoz (lid)<select name="leadId"><option value="">— lidsiz —</option>${leads.map((l) => `<option value="${l.id}" ${String(l.id) === String(lead) ? 'selected' : ''}>${esc(l.name)} · ${esc(l.item)}</option>`).join('')}</select></label>
      <label class="field">Taklif nomi<input name="title" value="${esc(o?.title || '')}" placeholder="bo‘sh — lid nomidan olinadi"></label>
    </div>
    <div class="kp-items"><table><thead><tr><th>Pozitsiya</th><th>O‘lcham</th><th>Material / furnitura</th><th>Miqdor</th><th>Narx (so‘m)</th><th class="num">Summa</th><th></th></tr></thead>
      <tbody>${items.map(row).join('')}</tbody></table>
      <button type="button" class="tl-add" id="kp-add">${ic('plus')}Pozitsiya qo‘shish</button></div>
    <datalist id="kp-items">${ITEM_HINTS.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
    <datalist id="kp-mats">${MAT_HINTS.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
    <div class="kp-foot">
      <div class="grid-2"><label class="field">Chegirma (%)<input name="discount" type="number" min="0" max="50" value="${o?.discount || 0}"></label>
        <label class="field">Amal qilish muddati<input name="validUntil" type="date" value="${esc(valid)}"></label></div>
      <div class="kp-total"><span>Jami: <b id="kp-sub">0</b></span><span id="kp-disc"></span><strong id="kp-tot">0 so‘m</strong></div>
    </div>
    <label class="field">Izoh (shartlar: muddat, to‘lov, kafolat)<textarea name="note" rows="2" placeholder="Tayyorlash muddati 25 ish kuni · 70% avans · kafolat 2 yil">${esc(o?.note || '')}</textarea></label>
    <div class="actions"><button class="btn" type="button" data-close>Bekor qilish</button><button class="btn primary" type="submit">${o ? 'Saqlash' : 'Taklifni yaratish'}</button></div>
  </form>`;
  const form = dlg.querySelector('form');
  const tbody = form.querySelector('tbody');
  const recalc = () => {
    const sub = items.reduce((a, x) => a + Math.round((Number(x.qty) || 0) * (Number(x.price) || 0)), 0);
    const disc = Math.min(50, Math.max(0, Number(form.discount.value) || 0));
    form.querySelector('#kp-sub').textContent = `${money(sub)} so‘m`;
    form.querySelector('#kp-disc').textContent = disc ? `chegirma ${disc}% (−${money(Math.round(sub * disc / 100))})` : '';
    form.querySelector('#kp-tot').textContent = `${money(Math.round(sub * (1 - disc / 100)))} so‘m`;
    tbody.querySelectorAll('tr').forEach((tr) => { const x = items[tr.dataset.i]; tr.querySelector('.kp-sum').textContent = money((Number(x.qty) || 0) * (Number(x.price) || 0)); });
  };
  const draw = () => { tbody.innerHTML = items.map(row).join(''); bindRows(); recalc(); };
  const bindRows = () => {
    tbody.querySelectorAll('[data-f]').forEach((inp) => (inp.oninput = inp.onchange = () => { items[inp.closest('tr').dataset.i][inp.dataset.f] = inp.value; recalc(); }));
    tbody.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { items.splice(Number(b.dataset.rm), 1); if (!items.length) items.push({ name: '', size: '', material: '', qty: 1, unit: 'dona', price: 0 }); draw(); }));
  };
  form.querySelector('#kp-add').onclick = () => { items.push({ name: '', size: '', material: '', qty: 1, unit: 'dona', price: 0 }); draw(); tbody.querySelector('tr:last-child input')?.focus(); };
  form.discount.oninput = recalc;
  form.querySelector('[data-close]').onclick = () => dlg.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]'); btn.disabled = true;
    try {
      const body = { leadId: form.leadId.value || null, title: form.title.value, items: items.map((x) => ({ ...x, qty: Number(x.qty) || 0, price: Number(x.price) || 0 })), discount: Number(form.discount.value) || 0, validUntil: form.validUntil.value || null, note: form.note.value };
      const saved = o ? await api.put(`/crm/offers/${o.id}`, body) : await api.post('/crm/offers', body);
      dlg.close(); toast(o ? 'Taklif saqlandi' : `${saved.number} tayyor`); await ctx.refresh(); openOffer(saved.id, leads, ctx);
    } catch (err) { toast(err.message || 'Xatolik'); } finally { btn.disabled = false; }
  };
  bindRows(); recalc();
  dlg.showModal();
  form.querySelector(leadId ? '[data-f="name"]' : 'select')?.focus();
}

function openOffer(id, leads, ctx) {
  openDrawer({
    title: 'Tijoriy taklif',
    render: async (el, dr) => {
      const { offer: o } = await api.get(`/crm/offers/${id}`);
      dr.setTitle(`${o.number} · ${o.title}`);
      el.innerHTML = `
      <div class="kp-view">
        <div class="kp-v-head"><span class="pill ${OST[o.status][1]}">${OST[o.status][0]}</span><span class="muted">${fmtD(o.created_at)} · ${esc(o.created_by_name || '')}${o.valid_until ? ` · ${fmtD(o.valid_until)} gacha` : ''}</span></div>
        ${o.lead_name ? `<button type="button" class="kp-v-client" data-open-lead="${o.lead_id}">${ic('user')}<span><b>${esc(o.lead_name)}</b><small>${esc(o.lead_phone || '')} · ${esc(o.lead_item || '')}</small></span>${ic('arrowRight')}</button>` : ''}
        <table class="tbl kp-v-tbl"><thead><tr><th>Pozitsiya</th><th class="num">Miqdor</th><th class="num">Summa</th></tr></thead>
          <tbody>${o.items.map((x) => `<tr><td><b>${esc(x.name)}</b><small class="muted block">${[x.size, x.material].filter(Boolean).map(esc).join(' · ')}</small></td><td class="num nowrap">${x.qty} ${esc(x.unit)}<small class="muted block">× ${money(x.price)}</small></td><td class="num nowrap"><b>${money(x.qty * x.price)}</b></td></tr>`).join('')}</tbody></table>
        <div class="kp-v-tot">${o.discount ? `<div><span>Jami</span><span>${money(o.subtotal)} so‘m</span></div><div><span>Chegirma ${o.discount}%</span><span>−${money(o.subtotal - o.total)} so‘m</span></div>` : ''}
          <div class="big"><span>To‘lov uchun</span><b>${money(o.total)} so‘m</b></div></div>
        ${o.note ? `<p class="kp-v-note">${esc(o.note)}</p>` : ''}
        <div class="kp-v-actions">
          <button class="btn primary sm" type="button" id="kp-print">${ic('download')}Chop etish / PDF</button>
          ${o.lead_id ? `<button class="btn sm" type="button" id="kp-send">${ic('send')}Yozishma orqali yuborish</button>` : ''}
          <button class="btn sm" type="button" id="kp-copy">${ic('copy')}Matnni nusxalash</button>
          <button class="btn sm" type="button" id="kp-edit">${ic('edit')}Tahrirlash</button>
        </div>
        <div class="kp-v-status"><span class="muted">Mijoz javobi:</span>
          <button class="btn sm ${o.status === 'accepted' ? 'primary' : ''}" type="button" data-st="accepted">${ic('checkCircle')}Qabul qildi</button>
          <button class="btn sm ${o.status === 'rejected' ? 'danger' : ''}" type="button" data-st="rejected">Rad etdi</button>
          ${o.status !== 'sent' ? '<button class="btn sm" type="button" data-st="sent">Yuborildi deb belgilash</button>' : ''}
          <button class="btn sm danger" type="button" id="kp-del" style="margin-left:auto">${ic('trash')}O‘chirish</button>
        </div>
        ${o.status === 'accepted' && o.lead_id ? '<p class="muted" style="font-size:13px">Qabul qilingan taklif summasi lid summasiga yozildi.</p>' : ''}
      </div>`;
      const after = async (msg) => { toast(msg); await ctx.refresh(); if (dr.isOpen()) await dr.rerender(); };
      el.querySelector('[data-open-lead]')?.addEventListener('click', (e) => { dr.close(); ctx.openLead(Number(e.currentTarget.dataset.openLead)); });
      el.querySelector('#kp-print').onclick = () => printOffer(o);
      el.querySelector('#kp-edit').onclick = () => { dr.close(); offerEditor(o, leads, ctx); };
      el.querySelector('#kp-copy').onclick = async () => { try { await navigator.clipboard.writeText(offerText(o)); toast('Taklif matni nusxalandi — Telegram’ga joylashtiring'); } catch { toast('Nusxalab bo‘lmadi'); } };
      el.querySelector('#kp-send')?.addEventListener('click', (e) => act(e.currentTarget, async () => { await api.post(`/crm/offers/${o.id}/send`); await after('Taklif mijozga yuborildi'); }));
      el.querySelectorAll('[data-st]').forEach((b) => (b.onclick = () => act(b, async () => { await api.post(`/crm/offers/${o.id}/status`, { status: b.dataset.st }); await after(`Holat: ${OST[b.dataset.st][0]}`); })));
      el.querySelector('#kp-del').onclick = (e) => { if (!confirm(`${o.number} taklifi o‘chiriladi. Davom etasizmi?`)) return; act(e.currentTarget, async () => { await api.del(`/crm/offers/${o.id}`); dr.close(); toast('Taklif o‘chirildi'); ctx.refresh(); }); };
    },
  });
}

function offerText(o) {
  const lines = o.items.map((x, i) => `${i + 1}. ${x.name}${x.size ? ` (${x.size})` : ''}${x.material ? ` — ${x.material}` : ''}: ${x.qty} ${x.unit} × ${money(x.price)} = ${money(x.qty * x.price)} so‘m`);
  return [`Airoconcept — tijoriy taklif ${o.number}`, `«${o.title}»`, '', ...lines, '',
    o.discount ? `Jami: ${money(o.subtotal)} so‘m, chegirma ${o.discount}% → ${money(o.total)} so‘m` : `Jami: ${money(o.total)} so‘m`,
    o.valid_until ? `Taklif ${fmtD(o.valid_until)} gacha amal qiladi.` : '', o.note || ''].filter(Boolean).join('\n');
}

/** Chop etish / PDF: brend uslubidagi alohida sahifa (brauzerning «PDF sifatida saqlash» bilan) */
function printOffer(o) {
  const w = window.open('', '_blank');
  if (!w) { toast('Brauzer yangi oynani blokladi — ruxsat bering'); return; }
  const rows = o.items.map((x, i) => `<tr><td>${i + 1}</td><td><b>${esc(x.name)}</b>${x.size || x.material ? `<div class="s">${[x.size, x.material].filter(Boolean).map(esc).join(' · ')}</div>` : ''}</td><td class="n">${x.qty} ${esc(x.unit)}</td><td class="n">${money(x.price)}</td><td class="n">${money(x.qty * x.price)}</td></tr>`).join('');
  w.document.write(`<!doctype html><html lang="uz"><head><meta charset="utf-8"><title>${esc(o.number)} — ${esc(o.title)}</title>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Space+Grotesk:wght@600;700&display=swap">
  <style>
    @page { size: A4; margin: 16mm; }
    * { box-sizing: border-box; } body { font: 13px/1.5 Inter, system-ui, sans-serif; color: #10201E; margin: 0; padding: 28px; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #0E7C72; padding-bottom: 18px; }
    .brand { display: flex; gap: 12px; align-items: center; } .logo { width: 44px; height: 44px; border-radius: 12px; background: #0E7C72; color: #fff; display: grid; place-items: center; font: 700 22px 'Space Grotesk'; }
    .brand b { font: 700 22px 'Space Grotesk'; display: block; } .brand small { color: #5B706C; }
    .meta { text-align: right; } .meta h1 { font: 700 22px 'Space Grotesk'; margin: 0; color: #0E7C72; } .meta div { color: #5B706C; }
    .to { margin: 22px 0; display: flex; gap: 40px; } .to small { color: #5B706C; display: block; text-transform: uppercase; font-size: 10.5px; letter-spacing: .06em; }
    h2 { font: 600 18px 'Space Grotesk'; margin: 0 0 12px; }
    table { width: 100%; border-collapse: collapse; } th { text-align: left; font-size: 11px; color: #5B706C; font-weight: 500; text-transform: uppercase; letter-spacing: .05em; border-bottom: 1px solid #E6ECEA; padding: 8px; }
    td { padding: 10px 8px; border-bottom: 1px solid #E6ECEA; vertical-align: top; } td.n, th.n { text-align: right; white-space: nowrap; } .s { color: #5B706C; font-size: 12px; }
    .tot { margin: 16px 0 0 auto; width: 320px; } .tot div { display: flex; justify-content: space-between; padding: 4px 0; } .tot .big { border-top: 2px solid #10201E; margin-top: 6px; padding-top: 10px; font: 700 18px 'Space Grotesk'; }
    .note { margin-top: 24px; padding: 14px 16px; background: #F3F6F5; border-radius: 12px; white-space: pre-wrap; }
    .sign { margin-top: 48px; display: flex; justify-content: space-between; color: #5B706C; } .sign span { border-top: 1px solid #B9C6C3; padding-top: 6px; width: 40%; }
    @media print { body { padding: 0; } }
  </style></head><body>
  <div class="top"><div class="brand"><span class="logo">A</span><div><b>Airoconcept</b><small>Buyurtma asosida mebel ishlab chiqarish</small></div></div>
    <div class="meta"><h1>Tijoriy taklif</h1><div>${esc(o.number)} · ${fmtD(o.created_at)}</div>${o.valid_until ? `<div>Amal qiladi: ${fmtD(o.valid_until)} gacha</div>` : ''}</div></div>
  <div class="to"><div><small>Mijoz</small><b>${esc(o.lead_name || '—')}</b>${o.lead_phone ? `<div>${esc(o.lead_phone)}</div>` : ''}</div><div><small>Menejer</small><b>${esc(o.created_by_name || '')}</b></div></div>
  <h2>${esc(o.title)}</h2>
  <table><thead><tr><th>№</th><th>Pozitsiya</th><th class="n">Miqdor</th><th class="n">Narx, so‘m</th><th class="n">Summa, so‘m</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="tot">${o.discount ? `<div><span>Jami</span><span>${money(o.subtotal)} so‘m</span></div><div><span>Chegirma ${o.discount}%</span><span>−${money(o.subtotal - o.total)} so‘m</span></div>` : ''}
    <div class="big"><span>To‘lov uchun</span><span>${money(o.total)} so‘m</span></div></div>
  ${o.note ? `<div class="note">${esc(o.note)}</div>` : ''}
  <div class="sign"><span>Airoconcept vakili</span><span>Mijoz</span></div>
  <script>window.onload = () => setTimeout(() => window.print(), 400);<\/script></body></html>`);
  w.document.close();
}

// =====================================================================================
// 4. Sotuv rejasi va menejerlar reytingi
// =====================================================================================
let planMonth = new Date().toISOString().slice(0, 7);

export async function renderPlan(root, ctx, head) {
  const d = await api.get(`/crm/plan?month=${planMonth}`);
  const t = d.totals;
  const target = t.plan || d.companyPlan;
  const done = pct(t.wonSum, target);
  const forecast = d.elapsed > 5 ? Math.round(t.wonSum / (d.elapsed / 100)) : t.wonSum;
  const isCur = planMonth === new Date().toISOString().slice(0, 7);
  const [y, m] = planMonth.split('-').map(Number);
  const top = d.managers.slice(0, 3);
  const bar = (p, marker) => `<div class="pl-bar ${p !== null && p >= 100 ? 'full' : p !== null && marker && p < marker - 15 ? 'behind' : ''}"><i style="width:${Math.min(100, p || 0)}%"></i>${marker && isCur ? `<em style="left:${marker}%" title="Oy o‘tgan qismi: ${marker}%"></em>` : ''}</div>`;

  root.innerHTML = `
  ${head('Sotuv rejasi va reyting', `${MONTHS[m - 1]} ${y} · menejerlar natijasi, reja bajarilishi va prognoz`,
    `<input type="month" class="pl-month" id="pl-month" value="${planMonth}" aria-label="Oy">${d.canEdit ? `<button class="btn primary" type="button" id="pl-edit">${ic('edit')}<span>Rejani belgilash</span></button>` : ''}`)}
  <div class="pl-top">
    <section class="pl-hero">
      <div class="pl-hero-h"><span>Kompaniya rejasi · ${MONTHS[m - 1]}</span>${isCur ? `<span class="pl-chip">oyning ${d.elapsed}% o‘tdi</span>` : ''}</div>
      <div class="pl-hero-n"><b>${mln(t.wonSum)}</b><span>/ ${mln(target)} so‘m</span></div>
      ${bar(done, d.elapsed)}
      <div class="pl-hero-f"><div><small>Bajarildi</small><b>${done}%</b></div><div><small>Sotuvlar</small><b>${t.wonCount} ta</b></div><div><small>Yangi lidlar</small><b>${t.leads}</b></div>
        ${isCur ? `<div><small>Prognoz (oy oxiri)</small><b class="${forecast >= target ? 'ok' : 'bad'}">${mln(forecast)}</b></div>` : ''}</div>
      ${!t.plan ? `<p class="pl-hero-note">Menejerlarga alohida reja belgilanmagan — kompaniya rejasi (${mln(d.companyPlan)}) ko‘rsatilmoqda.</p>` : ''}
    </section>
    <section class="pl-podium">${top.length ? top.map((x, i) => `<div class="pod pod-${i + 1}">
      <span class="pod-medal">${i === 0 ? ic('trophy') : i + 1}</span><span class="avatar">${esc(initials(x.name))}</span><b>${esc(x.name)}</b>
      <strong>${mln(x.wonSum)}</strong><small>${x.wonCount} ta sotuv${x.pct !== null ? ` · reja ${x.pct}%` : ''}</small></div>`).join('') : '<p class="muted">Bu oy natija yo‘q</p>'}</section>
  </div>
  <section class="card ws-card">
    <div class="card-head"><h2>Menejerlar reytingi</h2><span class="muted" style="font-size:13px">Ball: reja bajarilishi + konversiya + faollik − kechikishlar</span></div>
    ${isMobile() ? `<div class="pl-cards">${d.managers.map((x, i) => `<div class="pl-card"><div class="pl-card-h"><span class="pl-rank">${i + 1}</span><b>${esc(x.name)}</b><span class="pl-score">${x.score}</span></div>
      <div class="pl-card-n"><b>${mln(x.wonSum)}</b><span>${x.plan ? `/ ${mln(x.plan)}` : 'reja yo‘q'}</span></div>${bar(x.pct, d.elapsed)}
      <div class="pl-card-s"><span>${x.wonCount} sotuv</span><span>${x.leads} lid</span><span>${x.contacts} aloqa</span><span>${x.conv90}% konv.</span>${x.late ? `<span class="text-red">${x.late} kech</span>` : ''}</div></div>`).join('') || '<p class="muted">Menejer yo‘q</p>'}</div>` : `
    <div class="table-wrap"><table class="tbl pl-tbl">
      <thead><tr><th>#</th><th>Menejer</th><th class="num">Reja</th><th class="num">Sotuv</th><th style="width:22%">Bajarilishi</th><th class="num">Prognoz</th><th class="num">Lidlar</th><th class="num">Aloqalar</th><th class="num" title="Oxirgi 90 kun: yopilgan lidlardan sotuvga">Konv. 90k</th><th class="num">Kechikkan</th><th class="num">Ball</th></tr></thead>
      <tbody>${d.managers.map((x, i) => `<tr><td><span class="pl-rank r${i + 1}">${i + 1}</span></td>
        <td><div class="cs-who"><span class="avatar sm">${esc(initials(x.name))}</span><b>${esc(x.name)}</b></div></td>
        <td class="num">${x.plan ? mln(x.plan) : '<span class="muted">—</span>'}</td>
        <td class="num"><b>${mln(x.wonSum)}</b><small class="muted block">${x.wonCount} ta</small></td>
        <td>${bar(x.pct, d.elapsed)}<small class="muted">${x.pct !== null ? `${x.pct}%` : 'reja yo‘q'}</small></td>
        <td class="num ${x.plan && isCur ? (x.forecast >= x.plan ? 'text-green' : 'text-red') : ''}">${isCur ? mln(x.forecast) : '—'}</td>
        <td class="num">${x.leads}</td><td class="num">${x.contacts}</td><td class="num">${x.conv90}%</td>
        <td class="num ${x.late ? 'text-red' : 'muted'}">${x.late || '—'}</td>
        <td class="num"><span class="pl-score">${x.score}</span></td></tr>`).join('') || '<tr><td colspan="11" class="muted">Bu oy menejerlar natijasi yo‘q</td></tr>'}</tbody>
    </table></div>`}
  </section>`;

  root.querySelector('#pl-month').onchange = (e) => { if (e.target.value) { planMonth = e.target.value; ctx.refresh(); } };
  root.querySelector('#pl-edit')?.addEventListener('click', () => {
    const staff = d.staff.length ? d.staff : d.managers;
    const cur = Object.fromEntries(d.managers.map((x) => [x.id, x.plan]));
    openModal({
      title: `Sotuv rejasi — ${MONTHS[m - 1]} ${y}`,
      fields: [
        ...(isCur ? [{ name: 'company', label: 'Kompaniya oylik rejasi (so‘m)', type: 'number', value: d.companyPlan }] : []),
        ...staff.map((u, i) => ({ name: `u${u.id}`, label: `${u.name} (so‘m)`, type: 'number', value: cur[u.id] || '', half: staff.length > 1 && !(staff.length % 2 && i === staff.length - 1) })),
      ],
      onSubmit: async (v) => {
        const plans = Object.fromEntries(staff.map((u) => [u.id, Number(v[`u${u.id}`]) || 0]));
        await api.put('/crm/plan', { month: planMonth, plans, ...(isCur ? { companyPlan: Number(v.company) || 0 } : {}) });
        toast('Reja saqlandi'); ctx.refresh();
      },
    });
  });
}

// =====================================================================================
// 5. Yo'qotilgan lidlar — sabablar tahlili va qaytarish ro'yxati
// =====================================================================================
const LOST_COLOR = { price: '#D92D20', budget: '#E8912D', competitor: '#8B5CF6', not_ready: '#0E7C72', timing: '#2F6FD0', design: '#DB2777', no_answer: '#64748B', price_only: '#B45309', region: '#0891B2', other: '#94A3B8' };
// Bu sabablar bilan ketgan mijozni keyinroq qaytarish mumkin
const RECOVERABLE = new Set(['not_ready', 'timing', 'budget', 'no_answer']);
const LOST_TIP = {
  price: 'Arzonroq material (LDSP/plyonkali MDF) yoki bo‘lib to‘lash variantini taklif qiling.',
  budget: 'Loyihani bosqichlarga bo‘ling: avval asosiy qism, keyin qolgani.',
  competitor: 'Raqobatchi taklifini so‘rang — sifat, kafolat va muddatda farqni ko‘rsating.',
  not_ready: 'Remont tugashiga yaqin qayta qo‘ng‘iroq qiling — bu eng issiq qaytuvchi mijozlar.',
  timing: 'Muddatni qayta kelishing yoki tezkor ishlab chiqarish variantini ayting.',
  design: 'Dizaynerga 2-variantni tayyorlatib, qayta taqdimot qiling.',
  no_answer: 'Boshqa kanal orqali yozing: Telegram, SMS, boshqa vaqtda qo‘ng‘iroq.',
  price_only: 'Narx so‘raganlar uchun tayyor katalog va narxlar oralig‘ini yuboring.',
  region: 'Hudud bo‘yicha yetkazib berish shartlarini qayta ko‘rib chiqing.',
  other: 'Sababni aniq yozish menejerlarga keyingi tahlilda yordam beradi.',
};
const ls = { days: 90, reason: '', q: '', mgr: '', onlyBack: false };
let lostData = null;
const ago = (iso) => {
  const d = Math.floor((Date.now() - new Date(iso)) / 86_400_000);
  return d <= 0 ? 'bugun' : d === 1 ? 'kecha' : d < 30 ? `${d} kun oldin` : d < 365 ? `${Math.floor(d / 30)} oy oldin` : `${Math.floor(d / 365)} yil oldin`;
};

export async function renderLost(root, ctx, head) {
  lostData = await api.get(`/crm/lost?days=${ls.days}`);
  drawLost(root, ctx, head);
}

function drawLost(root, ctx, head) {
  const d = lostData;
  const names = d.reasonNames || {};
  const rName = (id) => names[id] || 'Sabab ko‘rsatilmagan';
  const mgrs = [...new Map(d.leads.filter((l) => l.manager_id).map((l) => [String(l.manager_id), l.manager_name])).entries()];
  const q = ls.q.trim().toLowerCase();
  let list = d.leads;
  if (ls.reason) list = list.filter((l) => (l.lost_reason || 'other') === ls.reason);
  if (ls.mgr) list = list.filter((l) => String(l.manager_id) === ls.mgr);
  if (ls.onlyBack) list = list.filter((l) => RECOVERABLE.has(l.lost_reason));
  if (q) list = list.filter((l) => [l.name, l.phone, l.item, l.lost_note, l.source, l.region].join(' ').toLowerCase().includes(q));
  const back = d.leads.filter((l) => RECOVERABLE.has(l.lost_reason));
  const top = d.reasons[0];
  const max = Math.max(1, ...d.reasons.map((r) => r.count));
  const period = { 30: '30 kun', 90: '90 kun', 365: '1 yil', 0: 'butun davr' }[ls.days];

  root.innerHTML = `
  ${head('Yo‘qotilgan lidlar', d.total ? `${period} ichida <b>${d.total}</b> ta lid · <b>${mln(d.sum)}</b> so‘m potensial sotuv` : `${period} ichida yo‘qotilgan lid yo‘q`,
    `<div class="seg">${[[30, '30 kun'], [90, '90 kun'], [365, '1 yil'], [0, 'Hammasi']].map(([k, l]) => `<button type="button" class="${ls.days === k ? 'on' : ''}" data-ldays="${k}">${l}</button>`).join('')}</div>`)}
  ${d.total ? `
  <div class="lost-top">
    <section class="card lost-why">
      <div class="card-head"><h2>Nega yo‘qotyapmiz?</h2>${ls.reason ? '<button type="button" class="card-link" data-lreason="">Filtrni tozalash</button>' : '<span class="muted" style="font-size:13px">Sababni bosing — ro‘yxat filtrlanadi</span>'}</div>
      <div class="lost-bars">${d.reasons.map((r) => `<button type="button" class="lost-bar ${ls.reason === r.id ? 'on' : ''} ${ls.reason && ls.reason !== r.id ? 'dim' : ''}" data-lreason="${esc(r.id)}" style="--c:${LOST_COLOR[r.id] || '#94A3B8'}">
        <span class="lb-name"><i></i>${esc(r.name)}${RECOVERABLE.has(r.id) ? '<em>qaytarsa bo‘ladi</em>' : ''}</span>
        <span class="lb-track"><b style="width:${(r.count / max) * 100}%"></b></span>
        <span class="lb-val"><b>${r.count}</b><small>${pct(r.count, d.total)}%${r.sum ? ` · ${mln(r.sum)}` : ''}</small></span></button>`).join('')}</div>
    </section>
    <section class="lost-insight">
      <span class="li-k">${ic('sparkles')}Asosiy xulosa</span>
      <h3>${esc(top.name)} — ${pct(top.count, d.total)}%</h3>
      <p>${esc(LOST_TIP[top.id] || LOST_TIP.other)}</p>
      <div class="li-stats">
        <div><small>Yo‘qotilgan</small><b>${d.total}</b></div>
        <div><small>Potensial summa</small><b>${mln(d.sum)}</b></div>
        <div><small>Qaytarish mumkin</small><b class="ok">${back.length}</b></div>
      </div>
      ${back.length ? `<button type="button" class="btn li-btn" data-lback>${ic('refresh')}Qaytarish mumkin bo‘lgan ${back.length} ta lidni ko‘rsatish</button>` : ''}
    </section>
  </div>` : ''}
  <section class="card ws-card">
    <div class="ws-toolbar">
      <label class="search sm">${ic('search')}<span class="sr-only">Qidiruv</span><input id="ll-q" placeholder="Ism, telefon, mahsulot, izoh…" value="${esc(ls.q)}"></label>
      ${mgrs.length > 1 ? `<select class="fsel" id="ll-mgr" aria-label="Menejer"><option value="">Barcha menejerlar</option>${mgrs.map(([id, n]) => `<option value="${id}" ${ls.mgr === id ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>` : ''}
      <button type="button" class="fchip ${ls.onlyBack ? 'on' : ''}" data-lback>${ic('refresh')}Qaytarish mumkin</button>
      ${ls.reason ? `<button type="button" class="fchip on" data-lreason="">${esc(rName(ls.reason))} ✕</button>` : ''}
      <span class="muted ws-count">${list.length} ta</span>
    </div>
    ${list.length ? `<div class="lost-list">${list.map((l) => {
      const rid = l.lost_reason || 'other';
      return `<article class="lost-row" data-lopen="${l.id}" tabindex="0" style="--c:${LOST_COLOR[rid] || '#94A3B8'}">
        <div class="lr-who"><span class="avatar sm">${esc(initials(l.name))}</span><div><b>${esc(l.name)}</b><small>${esc(l.phone || 'telefon yo‘q')}${l.region ? ` · ${esc(l.region)}` : ''}</small></div></div>
        <div class="lr-item"><b>${esc(l.item)}</b><small>${l.sum ? `${mln(l.sum)} so‘m` : 'summa yo‘q'}${l.source ? ` · ${esc(l.source)}` : ''}</small></div>
        <div class="lr-why"><span class="lr-tags"><span class="lr-reason"><i></i>${esc(rName(rid))}</span>${RECOVERABLE.has(rid) ? '<span class="lr-back">qaytarsa bo‘ladi</span>' : ''}</span>${l.lost_note ? `<q>${esc(l.lost_note)}</q>` : ''}</div>
        <div class="lr-meta"><span>${ago(l.updated_at)}</span><small>${esc(l.manager_name || 'menejer yo‘q')}</small></div>
        <div class="lr-act">
          <button type="button" class="btn sm" data-lrestore="${l.id}" title="Lidni «Yangi lid» bosqichiga qaytarish">${ic('refresh')}<span>Qayta ochish</span></button></div>
      </article>`; }).join('')}</div>`
      : `<div class="ws-empty">${ic('checkCircle')}<b>${d.total ? 'Filtr bo‘yicha lid topilmadi' : 'Yo‘qotilgan lid yo‘q'}</b><p>${d.total ? 'Filtrlarni o‘zgartirib ko‘ring.' : 'Zo‘r natija — bu davrda birorta ham lid yo‘qotilmagan.'}</p></div>`}
  </section>`;

  ctx.bindTabs?.();
  const redraw = () => drawLost(root, ctx, head);
  root.querySelectorAll('[data-ldays]').forEach((b) => (b.onclick = () => { ls.days = Number(b.dataset.ldays); ctx.refresh(); }));
  root.querySelectorAll('[data-lreason]').forEach((b) => (b.onclick = () => { const id = b.dataset.lreason; ls.reason = ls.reason === id ? '' : id; redraw(); }));
  root.querySelectorAll('[data-lback]').forEach((b) => (b.onclick = () => { ls.onlyBack = !ls.onlyBack; redraw(); }));
  const mg = root.querySelector('#ll-mgr'); if (mg) mg.onchange = () => { ls.mgr = mg.value; redraw(); };
  const qi = root.querySelector('#ll-q');
  qi.oninput = debounce(() => { ls.q = qi.value; const pos = qi.selectionStart; redraw(); const n = root.querySelector('#ll-q'); n.focus(); n.setSelectionRange(pos, pos); }, 250);
  root.querySelectorAll('[data-lopen]').forEach((el) => {
    el.onclick = (e) => { if (!e.target.closest('button')) ctx.openLead(Number(el.dataset.lopen)); };
    el.onkeydown = (e) => { if (e.key === 'Enter' && e.target === el) ctx.openLead(Number(el.dataset.lopen)); };
  });
  root.querySelectorAll('[data-lrestore]').forEach((b) => (b.onclick = () => act(b, async () => {
    const id = Number(b.dataset.lrestore);
    await api.patch(`/crm/leads/${id}`, { stage: 'new' });
    toast('Lid «Yangi lid» bosqichiga qaytarildi');
    await ctx.refresh();
  })));
}
