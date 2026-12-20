import { api } from '../api.js';
import { esc, money, mln, ic, act, toast, openModal } from '../ui.js';

export const canSeeBossConnections = (user) => user?.role === 'owner' || user?.permissions?.includes('superadmin');
export const dashboardMeta = { label: 'Dashboard', sub: ['Umumiy ko‘rinish'] };

const ACTION_LABELS = {
  'lead.created': 'yangi lid qo‘shdi', 'lead.stage_changed': 'lid bosqichini o‘zgartirdi', 'lead.updated': 'lidni yangiladi',
  'payment.received': 'to‘lov qabul qildi', 'order.stage_changed': 'ishlab chiqarish bosqichini tasdiqladi',
  'lead.contact': 'mijoz bilan aloqani qayd qildi', 'order.created': 'shartnoma bo‘yicha buyurtma ochdi', 'sale.won': '70% avans — sotuvni yakunladi',
  'order.qc_passed': 'sifat nazoratini o‘tkazdi', 'order.qc_failed': 'sifat nazoratida nuqson topdi', 'order.act_signed': 'qabul hujjatini rasmiylashtirdi',
  'order.reassigned': 'bosqich mas’ulini o‘zgartirdi',
  'cash.income': 'kassaga kirim yozdi', 'cash.expense': 'kassadan chiqim yozdi',
  'purchase.requested': 'xarid so‘rovi yaratdi', 'purchase.approved': 'xaridni tasdiqladi', 'purchase.rejected': 'xaridni rad etdi',
  'task.created': 'vazifa berdi', 'task.done': 'vazifani bajardi', 'task.reopened': 'vazifani qayta ochdi',
  'agent.executed': 'agent tavsiyasini bajardi', 'agent.auto': 'avtomatik bajardi', 'agent.dismissed': 'tavsiyani keyinga qoldirdi',
  'user.password_set': 'kirish ma’lumotlarini yangiladi', 'user.credentials_self': 'login yoki parolini o‘zgartirdi',
  'auth.password_changed': 'o‘z parolini o‘zgartirdi',
  'user.created': 'xodim qo‘shdi', 'user.activated': 'xodimni faollashtirdi', 'user.deactivated': 'xodimni faolsizlantirdi',
  'access.requested': 'kirish so‘rovi yubordi', 'access.approved': 'kirishga ruxsat berdi', 'settings.telegram': 'Telegram sozlamalarini o‘zgartirdi',
  'ai.config': 'AI sozlamalarini o‘zgartirdi', 'demo.filled': 'demo ma’lumotlarni qo‘shdi',
};
const CAT = { xomashyo: 'Xomashyo', ish_haqi: 'Ish haqi', reklama: 'Reklama', xizmat: 'Xizmatlar', ijara: 'Ijara', boshqa: 'Boshqa' };
const CAT_COLORS = ['#0E7C72', '#F2B266', '#2F6FD0', '#8B5CF6', '#DB2777', '#94A3B8'];
const SRC_COLORS = { Instagram: '#C13584', Telegram: '#229ED9', Facebook: '#1877F2', Sayt: '#0E7C72', Tavsiya: '#F2B266', 'Qo‘ng‘iroq': '#8B5CF6' };

const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const WEEK = ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'];
const pad = (n) => String(n).padStart(2, '0');
const hm = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dm = (iso) => { const d = new Date(iso); return `${d.getDate()}-${MONTHS[d.getMonth()].slice(0, 3)}`; };
const pc = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const ago = (iso) => {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'hozirgina'; if (m < 60) return `${m} daq oldin`; if (m < 1440) return `${Math.round(m / 60)} soat oldin`;
  return `${Math.round(m / 1440)} kun oldin`;
};
const delta = (cur, prev) => {
  if (!prev) return '';
  const p = Math.round(((cur - prev) / prev) * 100);
  return `<em class="delta ${p >= 0 ? 'up' : 'down'}">${ic(p >= 0 ? 'up' : 'down')}${Math.abs(p)}%</em>`;
};
const greet = () => { const h = new Date().getHours(); return h < 5 ? 'Xayrli tun' : h < 11 ? 'Xayrli tong' : h < 18 ? 'Xayrli kun' : 'Xayrli kech'; };

let data = null;
let resizeT;
let clockT;

export async function renderDashboard(root, ctx) {
  data = await api.get('/dashboard');
  draw(root, ctx);
  window.removeEventListener('resize', onResize);
  window.addEventListener('resize', onResize);
  function onResize() { clearTimeout(resizeT); resizeT = setTimeout(() => { if (document.getElementById('chart-monthly')) drawMonthly(); }, 150); }
}

/** 30 kunlik tushum — yumshoq chiziqli maydon grafigi (SVG, viewBox bo'yicha cho'ziladi) */
function sparkArea(points, { w = 600, h = 120, cls = 'spark' } = {}) {
  if (!points.length) return '';
  const max = Math.max(1, ...points);
  const step = w / Math.max(1, points.length - 1);
  const xy = points.map((v, i) => [i * step, h - 8 - (v / max) * (h - 20)]);
  let d = `M${xy[0][0]},${xy[0][1]}`;
  for (let i = 1; i < xy.length; i++) {
    const [x0, y0] = xy[i - 1]; const [x1, y1] = xy[i]; const cx = (x0 + x1) / 2;
    d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
  }
  const last = xy[xy.length - 1];
  return `<svg class="${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="${cls}-g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".38"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
    <path d="${d} L${w},${h} L0,${h} Z" fill="url(#${cls}-g)"/>
    <path d="${d}" fill="none" stroke="currentColor" stroke-width="2.4" vector-effect="non-scaling-stroke" stroke-linecap="round"/>
    <circle cx="${last[0]}" cy="${last[1]}" r="4" fill="currentColor" vector-effect="non-scaling-stroke"/>
  </svg>`;
}

const ring = (p, size = 132, stroke = 12) => {
  const r = (size - stroke) / 2; const c = 2 * Math.PI * r; const v = Math.min(100, Math.max(0, p));
  return `<svg class="dh-ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="${stroke}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="url(#dh-ring-g)" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="${(c * v) / 100} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <defs><linearGradient id="dh-ring-g" x1="0" x2="1"><stop offset="0" stop-color="#22B5A5"/><stop offset="1" stop-color="#9BF0E0"/></linearGradient></defs>
  </svg>`;
};

function draw(root, ctx) {
  const k = data.kpis;
  const now = new Date();
  const planPct = pc(k.monthIncome, k.plan);
  const dayOfMonth = now.getDate();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const elapsed = Math.round((dayOfMonth / daysInMonth) * 100);
  const forecast = dayOfMonth > 2 ? Math.round((k.monthIncome / dayOfMonth) * daysInMonth) : k.monthIncome;
  const daily = data.daily || [];
  const inc30 = daily.reduce((a, d) => a + d.income, 0);
  const todayInc = daily[daily.length - 1]?.income || 0;
  const cashSplit = data.cashSplit || { naqd: 0, karta: 0 };
  const crm = data.crm || {};
  const inbox = data.inbox || { unread: 0, open: 0, newToday: 0 };
  const purchases = data.purchases || { count: 0, sum: 0 };
  const today = data.today || { measures: [], actions: [], ship: [], tasksDue: 0 };
  const seesAi = ctx.me.permissions.includes('ai');
  const go = (hash, sub) => `data-go="${hash}"${sub !== undefined ? ` data-gosub="${sub}"` : ''}`;

  // Diqqat talab qiladiganlar — muhimlik tartibida
  const alerts = [
    k.lateTasks && { tone: 'red', icon: 'clock', t: `${k.lateTasks} ta vazifa kechikmoqda`, s: 'Koordinator → bugungi nazorat', go: go('#/koordinator', 0) },
    crm.late && { tone: 'red', icon: 'phone', t: `${crm.late} ta lid bilan aloqa muddati o‘tgan`, s: 'Mijoz sovib qolmasin — bugun qo‘ng‘iroq qiling', go: go('#/crm', 0) },
    (data.riskOrders || []).length && { tone: 'orange', icon: 'alert', t: `${data.riskOrders.length} ta buyurtmada kechikish yoki qarz`, s: data.riskOrders.slice(0, 2).map((o) => o.number).join(', '), go: go('#/erp') },
    k.overdue && { tone: 'orange', icon: 'cart', t: `${k.overdue} ta qarzning muddati o‘tgan`, s: `Jami qarz ${mln(k.debt)} so‘m`, go: go('#/erp') },
    purchases.count && { tone: 'blue', icon: 'checkCircle', t: `${purchases.count} ta xarid tasdiq kutmoqda`, s: `${mln(purchases.sum)} so‘m`, go: go('#/erp') },
    inbox.unread && { tone: 'blue', icon: 'chat', t: `${inbox.unread} ta o‘qilmagan xabar`, s: `${inbox.open} ta ochiq suhbat`, go: go('#/yozishmalar') },
    (data.lowStock || []).length && { tone: 'orange', icon: 'layers', t: `${data.lowStock.length} ta material tugab bormoqda`, s: data.lowStock.slice(0, 2).map((x) => x.name).join(', '), go: go('#/erp') },
    data.agent?.pending && { tone: 'teal', icon: 'sparkles', t: `AI agent ${data.agent.pending} ta tavsiya tayyorladi`, s: 'Tasdiqlasangiz o‘zi bajaradi', go: go('#/ai') },
  ].filter(Boolean);

  const agenda = [
    ...today.measures.map((x) => ({ at: x.at, cls: 'measure', icon: 'ruler', t: `O‘lchov: ${x.name}`, s: [x.sub, x.who].filter(Boolean).join(' · '), tag: x.ok ? 'tasdiqlangan' : 'tasdiqlanmagan', tagCls: x.ok ? 'ok' : 'warn' })),
    ...today.ship.map((x) => ({ at: x.at, cls: x.kind, icon: x.kind === 'install' ? 'zap' : 'plane', t: `${x.kind === 'install' ? 'Montaj' : 'Yetkazish'}: ${x.number}`, s: x.name })),
    ...today.actions.map((x) => ({ at: x.at, cls: 'action', icon: 'phone', t: x.name, s: [x.sub, x.who].filter(Boolean).join(' · '), late: new Date(x.at) < now })),
  ].sort((a, b) => (a.at < b.at ? -1 : 1));

  const funnel = data.funnel || [];
  const fTop = Math.max(1, funnel[0]?.count || 1);
  const exp = data.expenseByCat || [];
  const expTotal = exp.reduce((a, c) => a + Number(c.s), 0);
  let accDeg = 0;
  const donut = exp.map((c, i) => { const from = accDeg; accDeg += (Number(c.s) / Math.max(1, expTotal)) * 360; return `${CAT_COLORS[i % CAT_COLORS.length]} ${from}deg ${accDeg}deg`; }).join(', ');
  const srcMax = Math.max(1, ...(data.sources || []).map((s) => s.count));
  const stMax = Math.max(1, ...data.ordersByStage.map((s) => s.count));
  const topMgr = Math.max(1, ...data.managers.map((m) => m.wonSum));

  root.innerHTML = `
  ${ctx.topbar()}
  <section class="dh-hero">
    <div class="dh-hero-main">
      <div class="dh-hello">
        <span class="dh-date">${WEEK[now.getDay()]}, ${now.getDate()}-${MONTHS[now.getMonth()]} ${now.getFullYear()} · <b id="dh-clock">${pad(now.getHours())}:${pad(now.getMinutes())}</b></span>
        <h1>${greet()}, ${esc(String(ctx.me.name || '').split(' ')[0])}</h1>
        <p>${k.lateTasks || crm.late ? `Bugun e’tibor talab qiladigan <b>${alerts.length}</b> ta masala bor.` : 'Hammasi nazorat ostida — kechikishlar yo‘q.'} ${today.measures.length + today.ship.length ? `Bugun ${today.measures.length} ta o‘lchov va ${today.ship.length} ta yetkazish/montaj.` : ''}</p>
      </div>
      <div class="dh-money">
        <div class="dh-ring-wrap">${ring(planPct)}<div class="dh-ring-c"><b>${planPct}%</b><small>oylik reja</small></div></div>
        <div class="dh-money-n">
          <span>Oy kirimi</span>
          <strong>${mln(k.monthIncome)} <small>so‘m</small></strong>
          <div class="dh-money-s">${delta(k.monthIncome, k.prevMonthIncome)}<span>o‘tgan oy ${mln(k.prevMonthIncome)} · reja ${mln(k.plan)}</span></div>
          <div class="dh-plan"><i style="width:${Math.min(100, planPct)}%"></i><em style="left:${elapsed}%" title="Oyning ${elapsed}% o‘tdi"></em></div>
          <small class="dh-plan-l">Oyning ${elapsed}% o‘tdi · prognoz <b class="${forecast >= k.plan ? 'ok' : 'bad'}">${mln(forecast)}</b></small>
        </div>
      </div>
    </div>
    <div class="dh-hero-side">
      <div class="dh-spark-card">
        <div class="dh-spark-h"><span>Tushum · 30 kun</span><b>${mln(inc30)}</b></div>
        ${sparkArea(daily.map((d) => d.income), { cls: 'dh-spark' })}
        <div class="dh-spark-f"><span>${daily[0] ? dm(daily[0].date) : ''}</span><span>bugun +${mln(todayInc)}</span></div>
      </div>
      <div class="dh-mini">
        <div><small>Kassa qoldig‘i</small><b>${mln(k.cash)}</b><span>naqd ${mln(cashSplit.naqd)} · karta ${mln(cashSplit.karta)}</span></div>
        <div><small>Oy natijasi</small><b class="${k.monthProfit < 0 ? 'bad' : 'ok'}">${k.monthProfit < 0 ? '−' : '+'}${mln(Math.abs(k.monthProfit))}</b><span>chiqim ${mln(k.monthExpense)}</span></div>
      </div>
    </div>
  </section>

  <div class="dh-kpis">
    <button type="button" class="dh-kpi" ${go('#/crm', 0)}><span class="dh-ki t-teal">${ic('userPlus')}</span><small>Yangi lidlar · 30 kun</small><b>${k.leads30}${delta(k.leads30, k.leadsPrev30)}</b><span class="dh-ks">bugun ${crm.newToday ?? 0} · faol ${crm.active ?? 0}</span></button>
    <button type="button" class="dh-kpi" ${go('#/crm', 2)}><span class="dh-ki t-violet">${ic('funnel')}</span><small>Konversiya · 90 kun</small><b>${String(k.conversion).replace('.', ',')}%</b><span class="dh-ks">o‘rtacha chek ${mln(k.avgCheck)}</span></button>
    <button type="button" class="dh-kpi" ${go('#/crm', 0)}><span class="dh-ki t-amber">${ic('flame')}</span><small>Voronkada</small><b>${mln(crm.pipeline || 0)}</b><span class="dh-ks">${crm.hot ?? 0} ta issiq lid</span></button>
    <button type="button" class="dh-kpi" ${go('#/erp')}><span class="dh-ki t-blue">${ic('layers')}</span><small>Faol buyurtmalar</small><b>${k.activeOrders}</b><span class="dh-ks ${(data.riskOrders || []).length ? 'bad' : ''}">${(data.riskOrders || []).length ? `${data.riskOrders.length} tasida xavf` : 'hammasi jadvalda'}</span></button>
    <button type="button" class="dh-kpi" ${go('#/erp')}><span class="dh-ki t-red">${ic('cart')}</span><small>Mijozlar qarzi</small><b>${mln(k.debt)}</b><span class="dh-ks ${k.overdue ? 'bad' : ''}">${k.overdue ? `${k.overdue} ta muddati o‘tgan` : 'muddati o‘tgan yo‘q'}</span></button>
    <button type="button" class="dh-kpi" ${go('#/koordinator', 0)}><span class="dh-ki t-green">${ic('tasks')}</span><small>Vazifalar</small><b>${k.openTasks}</b><span class="dh-ks ${k.lateTasks ? 'bad' : ''}">${k.lateTasks ? `${k.lateTasks} kechikkan` : 'kechikish yo‘q'} · bugun ✓${k.doneToday}</span></button>
    <button type="button" class="dh-kpi" ${go('#/yozishmalar')}><span class="dh-ki t-pink">${ic('chat')}</span><small>Yozishmalar</small><b>${inbox.unread}</b><span class="dh-ks">o‘qilmagan · bugun ${inbox.newToday} yangi</span></button>
  </div>

  <div class="dh-row dh-row-today">
    <section class="card dh-card dh-alerts">
      <div class="card-head"><h2>${ic('alert')}Diqqat talab qiladi</h2><span class="dh-count ${alerts.length ? 'bad' : 'ok'}">${alerts.length}</span></div>
      ${alerts.length ? `<div class="dh-alist">${alerts.map((a, i) => `<button type="button" class="dh-alert a-${a.tone}${i > 4 ? ' dh-more' : ''}" ${a.go}>
        <span class="dh-ai">${ic(a.icon)}</span><span class="dh-at"><b>${esc(a.t)}</b><small>${esc(a.s || '')}</small></span>${ic('arrowRight')}</button>`).join('')}</div>${alerts.length > 5 ? `<button type="button" class="card-link dh-alist-more" data-amore>Yana ${alerts.length - 5} ta ko‘rsatish</button>` : ''}`
        : `<div class="dh-allgood">${ic('checkCircle')}<b>Hammasi joyida</b><small>Kechikish, qarz yoki tasdiq kutayotgan ish yo‘q</small></div>`}
    </section>
    <section class="card dh-card dh-agenda">
      <div class="card-head"><h2>${ic('calendarCheck')}Bugungi reja</h2><span class="muted dh-hint">${agenda.length} ta · vazifalar ${today.tasksDue}</span></div>
      ${agenda.length ? `<ul class="dh-tl">${agenda.slice(0, 7).map((e) => `<li class="tl-${e.cls} ${e.late ? 'late' : ''}">
        <time>${hm(e.at)}</time><span class="dh-tl-dot">${ic(e.icon)}</span>
        <div><b>${esc(e.t)}</b>${e.s ? `<small>${esc(e.s)}</small>` : ''}</div>${e.tag ? `<span class="dh-tag ${e.tagCls}">${e.tag}</span>` : e.late ? '<span class="dh-tag bad">o‘tdi</span>' : ''}</li>`).join('')}</ul>
        ${agenda.length > 7 ? `<button type="button" class="card-link" ${go('#/crm', 4)}>Yana ${agenda.length - 7} ta — kalendarda</button>` : ''}`
        : `<div class="dh-allgood muted">${ic('calendarCheck')}<b>Bugun uchun reja yo‘q</b><small>O‘lchov, qo‘ng‘iroq va montajlar shu yerda ko‘rinadi</small></div>`}
    </section>
    <section class="card dh-card dh-due">
      <div class="card-head"><h2>${ic('contract')}Topshirish muddatlari</h2><span class="muted dh-hint">7 kun ichida</span></div>
      ${(data.dueWeek || []).length ? `<ul class="dh-due-l">${data.dueWeek.map((o) => `<li class="${o.late ? 'late' : ''}"><a href="#/erp?order=${o.id}">
        <span class="dh-due-d"><b>${new Date(o.due).getDate()}</b>${MONTHS[new Date(o.due).getMonth()].slice(0, 3)}</span>
        <span class="dh-due-b"><b>${esc(o.number)} · ${esc(o.name || '')}</b><small>${esc(o.item || '')} · ${esc(o.stageName)}</small></span>
        <span class="dh-due-r">${o.late ? '<span class="dh-tag bad">kechikdi</span>' : ''}${o.rest > 0 ? `<small>qarz ${mln(o.rest)}</small>` : ''}</span></a></li>`).join('')}</ul>`
        : `<div class="dh-allgood muted">${ic('contract')}<b>Yaqin kunlarda topshirish yo‘q</b></div>`}
    </section>
  </div>

  <div class="dh-row dh-row-charts">
    <section class="card dh-card dh-chart-card">
      <div class="card-head"><div><h2>Kirim va chiqim</h2><span class="muted dh-hint">oxirgi 6 oy, mln so‘m</span></div>
        <div class="legend"><span><i style="background:var(--c-income)"></i>Kirim</span><span><i style="background:var(--c-expense)"></i>Chiqim</span></div>
      </div>
      <div class="chart" id="chart-monthly" role="img" aria-label="Oxirgi 6 oy kirim va chiqim"></div>
      <details class="table-toggle"><summary>Jadval ko‘rinishi</summary>
        <table><thead><tr><th>Oy</th><th class="num">Kirim</th><th class="num">Chiqim</th><th class="num">Natija</th></tr></thead>
        <tbody>${data.monthly.map((m) => `<tr><td>${m.label}</td><td class="num">${money(m.income)}</td><td class="num">${money(m.expense)}</td><td class="num ${m.income - m.expense < 0 ? 'text-red' : ''}">${money(m.income - m.expense)}</td></tr>`).join('')}</tbody></table>
      </details>
    </section>
    <section class="card dh-card dh-funnel">
      <div class="card-head"><div><h2>Sotuv voronkasi</h2><span class="muted dh-hint">90 kunlik lidlar</span></div><button class="btn sm" type="button" ${go('#/crm', 2)}>${ic('chart')}<span>Tahlil</span></button></div>
      <div class="dh-fn">${funnel.map((f, i) => `<div class="dh-fn-row" style="--w:${Math.max(8, (f.count / fTop) * 100)}%;--i:${i}">
        <span class="dh-fn-bar"><b>${f.count}</b></span><span class="dh-fn-l">${esc(f.name)}</span><em>${i ? `${pc(f.count, fTop)}%` : ''}</em></div>`).join('')}</div>
      ${(data.lostReasonsTop || data.lostReasons || []).length ? `<div class="dh-lost"><span>Yo‘qotildi: <b>${data.lost}</b></span>${(data.lostReasonsTop || data.lostReasons).slice(0, 3).map((r) => `<span class="dh-chip">${esc(r.name)} · ${r.count}</span>`).join('')}<button type="button" class="card-link" ${go('#/crm', 8)}>Batafsil</button></div>` : ''}
    </section>
  </div>

  <div class="dh-row dh-row-3">
    <section class="card dh-card">
      <div class="card-head"><h2>Ishlab chiqarish</h2><button type="button" class="card-link" ${go('#/erp')}>ERP →</button></div>
      <div class="dh-prod">${data.ordersByStage.map((s) => `<div class="dh-prod-r ${s.late ? 'late' : ''} ${s.count ? '' : 'zero'}">
        <span class="dh-prod-l">${esc(s.name)}</span><span class="dh-prod-t"><i style="width:${(s.count / stMax) * 100}%"></i></span>
        <b>${s.count}</b>${s.late ? `<em>${s.late} kech</em>` : '<em></em>'}</div>`).join('')}</div>
      ${(data.lowStock || []).length ? `<div class="dh-stock">${ic('layers')}<span>Tugayapti: ${data.lowStock.map((x) => `<b>${esc(x.name)}</b> (${x.qty} ${esc(x.unit)})`).join(', ')}</span></div>` : ''}
    </section>
    <section class="card dh-card">
      <div class="card-head"><h2>Xarajatlar tarkibi</h2><span class="muted dh-hint">shu oy</span></div>
      ${exp.length ? `<div class="dh-donut-w"><div class="dh-donut" style="background:conic-gradient(${donut})"><div><b>${mln(expTotal)}</b><small>jami chiqim</small></div></div>
        <ul class="dh-legend">${exp.map((c, i) => `<li><i style="background:${CAT_COLORS[i % CAT_COLORS.length]}"></i><span>${esc(CAT[c.category] || c.category)}</span><b>${mln(c.s)}</b><em>${pc(Number(c.s), expTotal)}%</em></li>`).join('')}</ul></div>`
        : '<p class="muted">Bu oy xarajat yo‘q</p>'}
    </section>
    <section class="card dh-card">
      <div class="card-head"><h2>Lid manbalari</h2><span class="muted dh-hint">90 kun</span></div>
      <div class="dh-src">${(data.sources || []).slice(0, 7).map((s) => `<div class="dh-src-r" style="--c:${SRC_COLORS[s.source] || '#94A3B8'}">
        <span class="dh-src-l"><i></i>${esc(s.source || 'Noma’lum')}</span><span class="dh-src-t"><b style="width:${(s.count / srcMax) * 100}%"></b></span>
        <span class="dh-src-v"><b>${s.count}</b><small>${s.won} sotuv · ${pc(s.won, s.count)}%</small></span></div>`).join('') || '<p class="muted">Ma’lumot yo‘q</p>'}</div>
    </section>
  </div>

  <div class="dh-row dh-row-3">
    <section class="card dh-card">
      <div class="card-head"><h2>${ic('trophy')}Menejerlar reytingi</h2><button type="button" class="card-link" ${go('#/crm', 6)}>Reja →</button></div>
      <div class="dh-mgr">${data.managers.map((m, i) => `<div class="dh-mgr-r">
        <span class="pl-rank ${i < 3 ? `r${i + 1}` : ''}">${i + 1}</span><span class="avatar sm">${esc(initials(m.name))}</span>
        <div class="dh-mgr-b"><div><b>${esc(m.name)}</b><span>${mln(m.wonSum)}</span></div><div class="pl-bar"><i style="width:${(m.wonSum / topMgr) * 100}%"></i></div><small>${m.leads} lid · ${m.won} sotuv · konv. ${pc(m.won, m.leads)}%</small></div>
      </div>`).join('') || '<p class="muted">Sotuv menejeri yo‘q</p>'}</div>
    </section>
    <section class="dh-ai-card">
      <div class="dh-ai-h"><span class="dh-orb">${ic('sparkles')}</span><div><b>AI agent</b><small>avtomatik nazorat va tavsiyalar</small></div>${seesAi ? `<a class="dh-ai-link" href="#/ai">Ochish ${ic('arrowRight')}</a>` : ''}</div>
      <div class="dh-ai-s">
        <div><b>${data.agent.done7}</b><small>7 kunda bajardi</small></div>
        <div><b>${data.agent.auto7}</b><small>avtomatik</small></div>
        <div><b class="${data.agent.pending ? 'warn' : ''}">${data.agent.pending}</b><small>tasdiq kutmoqda</small></div>
      </div>
      <p>${data.agent.pending ? `${data.agent.pending} ta tavsiya tasdiqingizni kutmoqda — bir bosishda bajariladi.` : 'Barcha tavsiyalar ko‘rib chiqilgan. Agent lidlar, vazifalar va kassani kuzatib boradi.'}</p>
    </section>
    <section class="card dh-card dh-feed-card">
      <div class="card-head"><h2>So‘nggi faoliyat</h2><span class="dh-live"><i></i>jonli</span></div>
      <ul class="dh-feed">${data.activity.slice(0, 8).map((a) => { const isAi = /AI agent/i.test(a.actor_name || ''); return `<li><span class="avatar xs ${isAi ? 'ai' : ''}">${isAi ? 'AI' : esc(initials(a.actor_name))}</span>
        <div><b>${esc(a.actor_name || 'Tizim')}</b> ${esc(ACTION_LABELS[a.action] || a.action)}${a.details && a.action.startsWith('agent') ? `<small>${esc(String(a.details).split(': ').slice(1).join(': ') || a.details)}</small>` : ''}</div>
        <time>${ago(a.created_at)}</time></li>`; }).join('') || '<li class="muted">Hozircha faoliyat yo‘q</li>'}</ul>
    </section>
  </div>

  ${canSeeBossConnections(ctx.me) ? '<section class="card boss-conn" id="boss-conn"><div class="card-head"><h2>Rahbar boti ulanishlari</h2></div><p class="muted">Yuklanmoqda…</p></section>' : ''}`;

  drawMonthly();
  root.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => {
    if (b.dataset.gosub !== undefined) {
      const route = b.dataset.go.replace('#/', '').split('?')[0];
      sessionStorage.setItem(`sub:${route}`, b.dataset.gosub);
    }
    location.hash = b.dataset.go;
  }));
  root.querySelector('[data-amore]')?.addEventListener('click', (e) => { root.querySelector('.dh-alerts').classList.add('open'); e.currentTarget.remove(); });
  clearInterval(clockT);
  clockT = setInterval(() => {
    const el = document.getElementById('dh-clock');
    if (!el) { clearInterval(clockT); return; }
    const d = new Date(); el.textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }, 15000);
  const bc = root.querySelector('#boss-conn');
  if (bc) loadBossConn(bc);
}

// ---------------------------------------------------------------- Rahbar boti ulanishlari
const BLOCK_OPTS = [['24h', '24 soat'], ['7d', '7 kun'], ['30d', '30 kun'], ['forever', 'Muddatsiz']];
const fmtDT = (iso) => (iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const untilTxt = (b) => (b.until ? `${fmtDT(b.until)} gacha` : 'muddatsiz');
const tgLabel = (x) => (x.username ? `@${esc(x.username)}` : `<code>${esc(x.telegramId)}</code>`);

export async function loadBossConn(el) {
  let d;
  try { d = await api.get('/boss-connections'); } catch (e) { el.innerHTML = `<div class="card-head"><h2>Rahbar boti ulanishlari</h2></div><p class="muted">${esc(e.message)}</p>`; return; }
  const m = d.canManage;
  const blockSel = (tg) => `<select class="bc-dur" data-dur="${esc(tg)}" aria-label="Blok muddati">${BLOCK_OPTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;
  const blockBadge = (b) => (b?.blocked ? `<span class="pill p-late" title="${esc(b.reason || '')}">${ic('lock')} Blok · ${untilTxt(b)}${b.manual ? '' : ' (rad etilgan)'}</span>` : '');

  el.innerHTML = `
    <div class="card-head"><div><h2>Rahbar boti ulanishlari</h2>
      <p class="muted" style="margin:4px 0 0;font-size:13px">${d.connected.length} ta ulangan · ${d.pending.length} ta so‘rov · ${d.blocked.length} ta bloklangan${m ? '' : ' · boshqarish faqat rahbarda'}</p></div>
      <button class="btn sm" type="button" data-bc-refresh>${ic('refresh')}<span>Yangilash</span></button></div>

    ${d.pending.length ? `<h3 class="mini-h">Kirish so‘rovlari</h3>
    <div class="table-wrap"><table class="compact">
      <thead><tr><th>Ism</th><th>Telegram</th><th>Yuborilgan</th>${m ? '<th class="num">Amal</th>' : ''}</tr></thead>
      <tbody>${d.pending.map((r) => `<tr><td>${esc(r.name)}</td><td>${tgLabel(r)}</td><td>${fmtDT(r.createdAt)}</td>
        ${m ? `<td class="num"><span class="row-btns">
          <button class="btn sm primary" type="button" data-bc-approve="${r.id}" data-name="${esc(r.name)}">${ic('check')} Ruxsat</button>
          <button class="btn sm" type="button" data-bc-reject="${r.id}" title="Rad etiladi va 24 soat bloklanadi">Rad etish</button>
          ${blockSel(r.telegramId)}<button class="btn sm danger" type="button" data-bc-block="${esc(r.telegramId)}">${ic('lock')} Bloklash</button>
        </span></td>` : ''}</tr>`).join('')}</tbody></table></div>` : ''}

    <h3 class="mini-h">Ulanganlar</h3>
    <div class="table-wrap"><table class="compact">
      <thead><tr><th>Ism</th><th>Rol</th><th>Telegram</th><th>Holat</th><th>Oxirgi kirish</th>${m ? '<th class="num">Amal</th>' : ''}</tr></thead>
      <tbody>${d.connected.map((u) => `<tr class="${u.active ? '' : 'muted'}">
        <td><b>${esc(u.name)}</b>${u.isSelf ? ' <small class="muted">(siz)</small>' : ''}${u.title ? `<small class="muted" style="display:block">${esc(u.title)}</small>` : ''}</td>
        <td>${esc(u.roleName)}${u.isOwner ? '' : ' · super admin'}${u.botCredentials ? '<small class="muted" style="display:block">Botda login va parol boshqaruvi</small>' : ''}</td>
        <td>${tgLabel(u)}</td>
        <td>${u.block?.blocked ? blockBadge(u.block) : u.active ? '<span class="pill p-ok">Faol</span>' : '<span class="pill">Faolsiz</span>'}</td>
        <td>${u.lastLoginAt ? fmtDT(u.lastLoginAt) : '—'}</td>
        ${m ? `<td class="num"><span class="row-btns">
          <button class="btn sm" type="button" data-bc-edit="${u.id}">${ic('edit')} Tahrirlash</button>
          ${u.isOwner ? '' : u.block?.blocked
    ? `<button class="btn sm" type="button" data-bc-unblock="${esc(u.telegramId)}">${ic('unlock')} Blokdan chiqarish</button>`
    : `${blockSel(u.telegramId)}<button class="btn sm danger" type="button" data-bc-block="${esc(u.telegramId)}">${ic('lock')} Bloklash</button>`}
          ${u.isOwner ? '' : `<button class="btn sm danger" type="button" data-bc-disc="${u.id}" data-name="${esc(u.name)}" title="Super admin huquqi olinadi">Uzish</button>`}
        </span></td>` : ''}</tr>`).join('') || `<tr><td colspan="${m ? 6 : 5}" class="muted">Hali hech kim ulanmagan</td></tr>`}</tbody>
    </table></div>

    <h3 class="mini-h">Bloklanganlar</h3>
    <div class="table-wrap"><table class="compact">
      <thead><tr><th>Ism</th><th>Telegram</th><th>Blok</th><th>Sabab</th>${m ? '<th class="num">Amal</th>' : ''}</tr></thead>
      <tbody>${d.blocked.map((b) => `<tr><td>${esc(b.name)}</td><td>${tgLabel(b)}</td>
        <td>${b.manual ? 'Qo‘lda' : 'Avtomatik (rad etilgan)'} · ${untilTxt(b)}</td><td>${esc(b.reason || '—')}</td>
        ${m ? `<td class="num"><span class="row-btns">
          <button class="btn sm" type="button" data-bc-unblock="${esc(b.telegramId)}">${ic('unlock')} Blokdan chiqarish</button>
          ${b.manual ? '' : `${blockSel(b.telegramId)}<button class="btn sm danger" type="button" data-bc-block="${esc(b.telegramId)}">${ic('lock')} Uzaytirish</button>`}
        </span></td>` : ''}</tr>`).join('') || `<tr><td colspan="${m ? 5 : 4}" class="muted">Bloklangan yo‘q</td></tr>`}</tbody>
    </table></div>
    ${m ? `<details class="conn-more"><summary>Telegram ID bo‘yicha bloklash</summary>
      <div class="row-btns" style="margin-top:8px"><input class="bc-manual-id" inputmode="numeric" placeholder="Telegram ID, masalan 123456789" aria-label="Telegram ID">
        ${blockSel('manual')}<button class="btn sm danger" type="button" data-bc-block="manual">${ic('lock')} Bloklash</button></div></details>` : ''}`;

  const reload = () => loadBossConn(el);
  el.querySelector('[data-bc-refresh]').onclick = reload;
  if (!m) return;
  const durOf = (tg) => el.querySelector(`[data-dur="${CSS.escape(tg)}"]`)?.value || '24h';

  el.querySelectorAll('[data-bc-block]').forEach((b) => (b.onclick = () => {
    let tg = b.dataset.bcBlock;
    const dur = durOf(tg);
    if (tg === 'manual') tg = el.querySelector('.bc-manual-id').value.trim();
    if (!/^\d{3,20}$/.test(tg)) return toast('Telegram ID faqat raqamlardan iborat bo‘lsin');
    const reason = window.prompt(`Bloklash (${BLOCK_OPTS.find(([v]) => v === dur)[1]}). Sabab (ixtiyoriy):`, '');
    if (reason === null) return;
    act(b, async () => { await api.post('/boss-connections/block', { telegramId: tg, duration: dur, reason }); toast('Bloklandi'); reload(); });
  }));
  el.querySelectorAll('[data-bc-unblock]').forEach((b) => (b.onclick = () => act(b, async () => {
    await api.post('/boss-connections/unblock', { telegramId: b.dataset.bcUnblock }); toast('Blokdan chiqarildi'); reload();
  })));
  el.querySelectorAll('[data-bc-reject]').forEach((b) => (b.onclick = () => {
    if (!window.confirm('So‘rov rad etilsinmi? Bu kishi 24 soat qayta so‘rov yubora olmaydi (keyin blokdan chiqarish mumkin).')) return;
    act(b, async () => { await api.post(`/boss-connections/requests/${b.dataset.bcReject}/reject`, {}); toast('Rad etildi'); reload(); });
  }));
  el.querySelectorAll('[data-bc-approve]').forEach((b) => (b.onclick = () => openModal({
    title: 'Rahbar botiga ruxsat berish',
    fields: [
      { name: 'userId', label: 'Mavjud xodimga bog‘lash (yoki yangi yaratish)', type: 'select', value: '', options: [{ value: '', label: '— Yangi super admin yaratish —' }, ...d.staff.map((s) => ({ value: s.id, label: `${s.name} (${s.roleName})` }))] },
      { name: 'name', label: 'Yangi bo‘lsa — ismi', value: b.dataset.name, half: true },
      { name: 'role', label: 'Yangi bo‘lsa — roli', type: 'select', value: 'coordinator', half: true, options: Object.entries(d.roles).filter(([k]) => k !== 'owner').map(([value, label]) => ({ value, label })) },
      { name: 'botCredentials', label: 'Login va parolni bot orqali o‘zgartirish', type: 'select', value: '0', options: [{ value: '0', label: 'Ruxsat yo‘q' }, { value: '1', label: 'Ruxsat berish' }] },
    ],
    submitText: 'Ruxsat berish',
    onSubmit: async (v) => {
      await api.post(`/boss-connections/requests/${b.dataset.bcApprove}/approve`, (v.userId ? { userId: Number(v.userId), botCredentials: v.botCredentials === '1' } : { name: v.name, role: v.role, botCredentials: v.botCredentials === '1' }));
      toast('Ruxsat berildi'); reload();
    },
  })));
  el.querySelectorAll('[data-bc-edit]').forEach((b) => (b.onclick = () => {
    const u = d.connected.find((x) => String(x.id) === b.dataset.bcEdit);
    openModal({
      title: `Tahrirlash — ${u.name}`,
      fields: [
        { name: 'name', label: 'Ism', value: u.name, required: true },
        { name: 'title', label: 'Lavozim', value: u.title, half: true },
        { name: 'phone', label: 'Telefon', value: u.phone, half: true },
        ...(u.isOwner || u.isSelf ? [] : [
          { name: 'botCredentials', label: 'Login va parolni bot orqali o‘zgartirish', type: 'select', value: u.botCredentials ? '1' : '0', options: [{ value: '0', label: 'Ruxsat yo‘q' }, { value: '1', label: 'Ruxsat berish' }] },
          { name: 'role', label: 'Rol', type: 'select', value: u.role, half: true, options: Object.entries(d.roles).map(([value, label]) => ({ value, label })) },
          { name: 'active', label: 'Holat', type: 'select', value: u.active ? '1' : '0', half: true, options: [{ value: '1', label: 'Faol' }, { value: '0', label: 'Faolsiz' }] },
        ]),
      ],
      onSubmit: async (v) => {
        const body = { name: v.name, title: v.title, phone: v.phone };
        if (v.role) body.role = v.role;
        if (v.active !== undefined) body.active = v.active === '1';
        if (v.botCredentials !== undefined) body.botCredentials = v.botCredentials === '1';
        await api.put(`/boss-connections/users/${u.id}`, body);
        toast('Saqlandi'); reload();
      },
    });
  }));
  el.querySelectorAll('[data-bc-disc]').forEach((b) => (b.onclick = () => {
    if (!window.confirm(`${b.dataset.name} rahbar botidan uzilsinmi? Super admin huquqi olinadi, xodim hisobi saqlanadi.`)) return;
    act(b, async () => { await api.post(`/boss-connections/users/${b.dataset.bcDisc}/disconnect`, {}); toast('Uzildi'); reload(); });
  }));
}

/** 6 oylik guruhli ustunli grafik (SVG) + hover tooltip */
function drawMonthly() {
  const el = document.getElementById('chart-monthly');
  if (!el) return;
  el.innerHTML = '';
  const W = Math.max(280, el.clientWidth);
  const H = Math.max(240, Math.min(420, el.clientHeight - 4));
  const pad = { l: 44, r: 8, t: 26, b: 28 };
  const months = data.monthly;
  const max = Math.max(1, ...months.flatMap((m) => [m.income, m.expense]));
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const iw = W - pad.l - pad.r; const ih = H - pad.t - pad.b;
  const gw = iw / months.length;
  const bw = Math.min(26, (gw - 14) / 2);
  const y = (v) => pad.t + ih - (v / top) * ih;
  let g = '';
  for (let v = 0; v <= top + 1; v += step) {
    g += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" class="grid"/>`
      + `<text x="${pad.l - 8}" y="${y(v) + 4}" class="axis" text-anchor="end">${Math.round(v / 1e6)}</text>`;
  }
  const bar = (x, v, cls) => {
    const h = Math.max(0, ih - (y(v) - pad.t));
    const r = Math.min(4, bw / 2, h);
    const yy = y(v);
    // faqat yuqori burchaklar yumaloq
    return `<path class="${cls}" d="M${x},${yy + h} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + bw - r} Q${x + bw},${yy} ${x + bw},${yy + r} V${yy + h} Z"/>`;
  };
  months.forEach((m, i) => {
    const cx = pad.l + gw * i + gw / 2;
    g += bar(cx - bw - 1, m.income, 'b-inc') + bar(cx + 1, m.expense, 'b-exp');
    g += `<text x="${cx}" y="${H - 8}" class="axis" text-anchor="middle">${m.label}</text>`;
    g += `<rect x="${pad.l + gw * i}" y="${pad.t}" width="${gw}" height="${ih}" class="hit" data-i="${i}"/>`;
  });
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><text x="${pad.l - 8}" y="11" class="axis" text-anchor="end">mln so‘m</text>${g}</svg><div class="tip" hidden></div>`;
  const tip = el.querySelector('.tip');
  el.querySelectorAll('.hit').forEach((h) => {
    const show = () => {
      const m = months[+h.dataset.i];
      el.querySelectorAll('.hit').forEach((x) => x.classList.toggle('on', x === h));
      tip.hidden = false;
      tip.innerHTML = `<b>${m.label}</b><span><i style="background:var(--c-income)"></i>Kirim<em>${money(m.income)}</em></span><span><i style="background:var(--c-expense)"></i>Chiqim<em>${money(m.expense)}</em></span><span>Natija<em class="${m.income - m.expense < 0 ? 'text-red' : ''}">${money(m.income - m.expense)}</em></span>`;
      const x = +h.getAttribute('x') + +h.getAttribute('width') / 2;
      tip.style.left = `${Math.min(W - 190, Math.max(0, x - 95))}px`;
    };
    h.addEventListener('mouseenter', show);
    h.addEventListener('click', show);
  });
  el.addEventListener('mouseleave', () => { tip.hidden = true; el.querySelectorAll('.hit').forEach((x) => x.classList.remove('on')); });
}

function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
