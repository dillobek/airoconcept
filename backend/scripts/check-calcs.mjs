// Hisob-kitoblar bir-biriga mosligini tekshirish (faqat O'QIYDI, hech narsa o'zgartirmaydi).
// Ishlatish:  AIRO_URL=https://my.airoconcept.uz AIRO_EMAIL=... AIRO_PASSWORD=... npm run check -w backend
// Lokal:      npm run check -w backend   (standart: http://localhost:$PORT, demo rahbar)
import assert from 'node:assert/strict';
import { dayKey, period, parseDay, conversion } from '../src/rules/metrics.js';

const BASE = (process.env.AIRO_URL || `http://localhost:${process.env.PORT || 4000}`).replace(/\/$/, '');
const EMAIL = process.env.AIRO_EMAIL || 'ega@airoconcept.uz';
const PASSWORD = process.env.AIRO_PASSWORD || 'demo1234';
let ok = 0; const fails = [];
const check = (name, fn) => { try { fn(); ok++; console.log(`  ✓ ${name}`); } catch (e) { fails.push(name); console.log(`  ✗ ${name}\n      ${e.message.split('\n')[0]}`); } };

console.log('1) Vaqt va formulalar (server mintaqasidan qat’i nazar Toshkent vaqti)');
check('TZ = Asia/Tashkent', () => assert.equal(process.env.TZ, 'Asia/Tashkent'));
check('UTC 20:00 → Toshkentda ertasi kun', () => assert.equal(dayKey('2026-12-06T20:00:00Z'), '2026-12-07'));
check('UTC 18:59 → shu kun', () => assert.equal(dayKey('2026-12-06T18:59:00Z'), '2026-12-06'));
check('Davr: 01–31 dekabr = 31 kun, Toshkent yarim tunidan', () => {
  const p = period({ from: '2026-12-01', to: '2026-12-31' });
  assert.equal(p.days, 31); assert.equal(p.from.toISOString(), '2026-11-30T19:00:00.000Z');
});
check('Davr: oxirgi 30 kun bugunni ham o‘z ichiga oladi', () => { const p = period({ days: 30 }); assert.equal(p.days, 30); assert.equal(dayKey(p.to), dayKey(new Date())); });
check('Konversiya: 1/3 = 33,3%', () => assert.equal(conversion(1, 3), 33.3));
check('Noto‘g‘ri sana → null', () => assert.equal(parseDay('2026-13'), null));

console.log(`\n2) API ko‘rsatkichlari bir-biriga mosligi (${BASE})`);
const login = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) }).then((r) => r.json());
if (!login.token) { console.log(`  ✗ Kirib bo‘lmadi: ${login.error || 'token yo‘q'}`); process.exit(1); }
const api = (p) => fetch(`${BASE}/api${p}`, { headers: { authorization: `Bearer ${login.token}` } }).then(async (r) => { if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`); return r.json(); });
const [board, dash, f90, erp, links, ads] = await Promise.all([
  api('/crm/board'), api('/dashboard').catch(() => null), api('/crm/funnel?days=90'), api('/erp/overview').catch(() => null), api('/ads/links'), api('/ads').catch(() => null),
]);
check('Konversiya: CRM = Voronka (90 kun)', () => assert.equal(board.kpis.conversion, f90.totals.conv));
if (dash) check('Konversiya: Dashboard = Voronka (90 kun)', () => assert.equal(dash.kpis.conversion, f90.totals.conv));
if (dash) check('O‘rtacha chek: Dashboard = Voronka (90 kun)', () => assert.equal(dash.kpis.avgCheck, f90.totals.avgCheck));
check('Voronka 1-bosqich = jami lidlar', () => assert.equal(f90.funnel[0].count, f90.totals.leads));
check('Voronka: har bosqich oldingisidan oshmaydi', () => f90.funnel.forEach((x, i) => i && assert.ok(x.count <= f90.funnel[i - 1].count, `${x.name}: ${x.count} > ${f90.funnel[i - 1].count}`)));
check('Voronka oxiri = sotuvlar', () => assert.equal(f90.funnel[f90.funnel.length - 1].count, f90.totals.won));
check('Lid = sotuv + yo‘qotilgan + ochiq', () => assert.equal(f90.totals.leads, f90.totals.won + f90.totals.lost + f90.totals.open));
for (const g of ['source', 'manager', 'link', 'campaign', 'region']) {
  const t = await api(`/crm/funnel?days=90&group=${g}`);
  check(`Kesim «${g}»: lidlar, sotuvlar va summa jamiga teng`, () => {
    assert.equal(t.table.reduce((a, r) => a + r.leads, 0), t.totals.leads);
    assert.equal(t.table.reduce((a, r) => a + r.won, 0), t.totals.won);
    assert.equal(t.table.reduce((a, r) => a + r.revenue, 0), t.totals.revenue);
  });
}
check('Kunlik grafik: lidlar yig‘indisi = jami', () => assert.equal(f90.series.reduce((a, x) => a + x.leads, 0), f90.totals.leads));
if (dash && erp) check('Mijozlar qarzi: Dashboard = ERP', () => assert.equal(dash.kpis.debt, erp.debt.total));
check('Havolalar: sotuvlar ≤ lidlar, lid ≥ 0', () => links.links.forEach((l) => assert.ok(l.won <= l.leads && l.leads >= 0, l.name)));
check('Havolalar: jami = qatorlar yig‘indisi', () => {
  assert.equal(links.links.reduce((a, l) => a + l.leads, 0), links.totals.leads);
  assert.equal(links.links.reduce((a, l) => a + l.revenue, 0), links.totals.revenue);
});
if (ads) check('Reklama: shartnomalar ≥ sotuvlar (har kampaniyada)', () => [...ads.meta, ...ads.telegram].forEach((c) => assert.ok(c.contracts >= c.won, c.name)));
if (erp) check('Buyurtmalar: to‘langan ≤ summa, qoldiq ≥ 0', () => erp.orders.forEach((o) => assert.ok(o.paid <= o.total && o.rest >= 0, o.number)));

console.log(`\n${fails.length ? `✗ ${fails.length} ta tekshiruv o‘tmadi` : '✓ Hammasi mos'} (${ok} ta o‘tdi)`);
process.exit(fails.length ? 1 : 0);
