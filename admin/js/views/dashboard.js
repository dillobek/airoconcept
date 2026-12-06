import { api } from '../api.js';
import { esc, money, mln, icons, ic } from '../ui.js';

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
  'user.created': 'xodim qo‘shdi', 'user.activated': 'xodimni faollashtirdi', 'user.deactivated': 'xodimni faolsizlantirdi',
  'access.requested': 'kirish so‘rovi yubordi', 'access.approved': 'kirishga ruxsat berdi', 'settings.telegram': 'Telegram sozlamalarini o‘zgartirdi',
  'ai.config': 'AI sozlamalarini o‘zgartirdi', 'demo.filled': 'demo ma’lumotlarni qo‘shdi',
};
const CAT = { xomashyo: 'Xomashyo', ish_haqi: 'Ish haqi', reklama: 'Reklama', xizmat: 'Xizmatlar', ijara: 'Ijara', boshqa: 'Boshqa' };

const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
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

let data = null;
let resizeT;

export async function renderDashboard(root, ctx) {
  data = await api.get('/dashboard');
  draw(root, ctx);
  window.removeEventListener('resize', onResize);
  window.addEventListener('resize', onResize);
  function onResize() { clearTimeout(resizeT); resizeT = setTimeout(() => { if (document.getElementById('chart-monthly')) drawMonthly(); }, 150); }
}

function draw(root, ctx) {
  const k = data.kpis;
  const planPct = k.plan ? Math.round((k.monthIncome / k.plan) * 100) : 0;
  const seesAi = ctx.me.permissions.includes('ai');

  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head">
    <div><h1>Dashboard</h1><p>Biznesning umumiy holati · ${new Date().getDate()}-${MONTHS[new Date().getMonth()]}, ${new Date().getFullYear()}</p></div>
  </div>

  <div class="kpis kpis-8">
    <div class="kpi"><span>Oy kirimi</span><strong>${mln(k.monthIncome)}</strong><small>Reja ${planPct}% · o‘tgan oy ${mln(k.prevMonthIncome)}</small><div class="bar"><i style="width:${Math.min(100, planPct)}%"></i></div></div>
    <div class="kpi"><span>Oy natijasi (kirim − chiqim)</span><strong class="${k.monthProfit < 0 ? 'text-red' : ''}">${mln(k.monthProfit)}</strong><small class="muted">Chiqim ${mln(k.monthExpense)}</small></div>
    <div class="kpi"><span>Kassa qoldig‘i</span><strong>${mln(k.cash)}</strong><small class="muted">Naqd + karta</small></div>
    <div class="kpi"><span>Mijozlar qarzi</span><strong>${mln(k.debt)}</strong><small class="${k.overdue ? 'text-red' : 'muted'}">${k.overdue ? `${k.overdue} ta muddati o‘tgan` : 'Muddati o‘tgan yo‘q'}</small></div>
    <div class="kpi"><span>Yangi lidlar (30 kun)</span><strong>${k.leads30} ${delta(k.leads30, k.leadsPrev30)}</strong><small class="muted">Oldingi 30 kun: ${k.leadsPrev30}</small></div>
    <div class="kpi"><span>Konversiya (90 kun)</span><strong>${String(k.conversion).replace('.', ',')}%</strong><small class="muted">Yopilgan lidlardan 70% avansli sotuvga</small></div>
    <div class="kpi"><span>Faol buyurtmalar</span><strong>${k.activeOrders}</strong><small class="muted">O‘rtacha chek ${mln(k.avgCheck)}</small></div>
    <div class="kpi"><span>Vazifalar</span><strong>${k.openTasks}</strong><small class="${k.lateTasks ? 'text-red' : 'muted'}">${k.lateTasks ? `${k.lateTasks} ta kechikkan` : 'Kechikish yo‘q'} · bugun ${k.doneToday} ta bajarildi</small></div>
  </div>

  <div class="dash-grid">
    <section class="card span-2">
      <div class="card-head"><h2>Kirim va chiqim (6 oy)</h2>
        <div class="legend"><span><i style="background:var(--c-income)"></i>Kirim (sotuv)</span><span><i style="background:var(--c-expense)"></i>Chiqim</span></div>
      </div>
      <div class="chart" id="chart-monthly" role="img" aria-label="Oxirgi 6 oy kirim va chiqim"></div>
      <details class="table-toggle"><summary>Jadval ko‘rinishi</summary>
        <table><thead><tr><th>Oy</th><th class="num">Kirim</th><th class="num">Chiqim</th><th class="num">Natija</th></tr></thead>
        <tbody>${data.monthly.map((m) => `<tr><td>${m.label}</td><td class="num">${money(m.income)}</td><td class="num">${money(m.expense)}</td><td class="num ${m.income - m.expense < 0 ? 'text-red' : ''}">${money(m.income - m.expense)}</td></tr>`).join('')}</tbody></table>
      </details>
    </section>

    <section class="card">
      <div class="card-head"><h2>AI agent</h2>${seesAi ? '<a class="card-link" href="#/ai">Ochish →</a>' : ''}</div>
      <div class="ai-mini">
        <div class="ai-orb">${icons.spark}</div>
        <div><b>${data.agent.done7}</b><small>7 kunda bajarilgan ish</small></div>
        <div><b>${data.agent.auto7}</b><small>shundan avtomatik</small></div>
        <div><b>${data.agent.pending}</b><small>tasdiq kutmoqda</small></div>
      </div>
      <h3 class="mini-h">Ishlab chiqarish bosqichlarida</h3>
      ${hbars(data.ordersByStage.filter((s) => s.count).map((s) => ({ label: s.name, value: s.count, text: `${s.count}${s.late ? ` · ${s.late} kech` : ''}` })), 'var(--c-income)')}
    </section>

    <section class="card">
      <div class="card-head"><h2>Lidlar manbalari (90 kun)</h2></div>
      ${hbars(data.sources.map((s) => ({ label: s.source, value: s.count, text: `${s.count} · ${s.count ? Math.round((s.won / s.count) * 100) : 0}% shartnoma` })), 'var(--c-income)')}
    </section>

    <section class="card">
      <div class="card-head"><h2>Sotuv voronkasi (90 kun)</h2></div>
      ${funnel()}
    </section>

    <section class="card">
      <div class="card-head"><h2>Yo‘qotilgan lid sabablari (90 kun)</h2></div>
      ${data.lostReasons?.length ? hbars(data.lostReasons.map((r) => ({ label: r.name, value: r.count, text: `${r.count}` })), 'var(--c-expense)') : '<p class="muted">Yo‘qotilgan lid yo‘q</p>'}
    </section>

    <section class="card">
      <div class="card-head"><h2>Oy xarajatlari tarkibi</h2></div>
      ${data.expenseByCat.length ? hbars(data.expenseByCat.map((c) => ({ label: CAT[c.category] || c.category, value: c.s, text: mln(c.s) })), 'var(--c-expense)') : '<p class="muted">Bu oy xarajat yo‘q</p>'}
    </section>

    <section class="card">
      <div class="card-head"><h2>Sotuv menejerlari (90 kun)</h2></div>
      <div class="table-wrap"><table class="compact">
        <thead><tr><th>Menejer</th><th class="num">Lidlar</th><th class="num">Shartnoma</th><th class="num">Summa</th></tr></thead>
        <tbody>${data.managers.map((m, i) => `<tr><td>${i === 0 ? ic('trophy', 'gold') : ''}${esc(m.name)}</td><td class="num">${m.leads}</td><td class="num">${m.won}</td><td class="num">${mln(m.wonSum)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Menejer yo‘q</td></tr>'}</tbody>
      </table></div>
    </section>

    <section class="card span-2-md">
      <div class="card-head"><h2>So‘nggi faoliyat</h2></div>
      <ul class="feed">${data.activity.map((a) => `<li><span class="avatar sm ${/AI agent/i.test(a.actor_name || '') ? 'ai' : ''}">${/AI agent/i.test(a.actor_name || '') ? 'AI' : esc(initials(a.actor_name))}</span>
        <div><b>${esc(a.actor_name || 'Tizim')}</b> ${esc(ACTION_LABELS[a.action] || a.action)}${a.details && a.action.startsWith('agent') ? `<small>${esc(String(a.details).split(': ').slice(1).join(': ') || a.details)}</small>` : ''}</div>
        <time>${ago(a.created_at)}</time></li>`).join('') || '<li class="muted">Hozircha faoliyat yo‘q</li>'}</ul>
    </section>
  </div>`;

  drawMonthly();
}

/** Gorizontal ustunlar (bitta qator — bitta rang, qiymat matn rangida) */
function hbars(rows, color) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return `<div class="hbars">${rows.map((r) => `
    <div class="hbar" title="${esc(r.label)}: ${esc(r.text)}">
      <span class="hl">${esc(r.label)}</span>
      <span class="ht"><i style="width:${Math.max(2, (r.value / max) * 100)}%;background:${color}"></i></span>
      <span class="hv">${esc(r.text)}</span>
    </div>`).join('')}</div>`;
}

/** Voronka: har bosqichga yetib kelgan lidlar (yo'qotilganlar "Aloqa"gacha yetgan deb hisoblanadi) */
function funnel() {
  const total = data.funnel[0]?.count || 0;
  const reached = data.funnel.map((f) => [f.name, f.count]);
  return `<div class="funnel">${reached.map(([label, n], i) => `
    <div class="fstep">
      <div class="fbar" style="width:${total ? Math.max(8, (n / total) * 100) : 8}%"><span>${n}</span></div>
      <div class="flabel">${label}${i ? `<em>${total ? Math.round((n / total) * 100) : 0}%</em>` : ''}</div>
    </div>`).join('')}</div>`;
}

/** 6 oylik guruhli ustunli grafik (SVG) + hover tooltip */
function drawMonthly() {
  const el = document.getElementById('chart-monthly');
  if (!el) return;
  const W = Math.max(280, el.clientWidth);
  const H = 240;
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
