// Demo ma'lumotlar: oxirgi 6 oy tarixi (lidlar, buyurtmalar, kassa, vazifalar, mijozlar, agent faoliyati).
// Mavjud ma'lumotlarga TEGMAYDI — faqat qo'shadi va har bir yozuvni is_demo = 1 bilan belgilaydi.
// clearDemo() faqat shu belgili yozuvlarni o'chiradi.
import { all, get, run, tx, nowIso } from './index.js';

// Takrorlanadigan tasodifiy sonlar (har safar bir xil "tarix")
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const FIRST = ['Aziz', 'Dilnoza', 'Jahongir', 'Madina', 'Sherzod', 'Nilufar', 'Bekzod', 'Gulnoza', 'Otabek', 'Sevara', 'Rustam', 'Zarina', 'Farrux', 'Kamola', 'Javohir', 'Mohira', 'Ulug‘bek', 'Shahnoza', 'Sardor', 'Feruza', 'Doniyor', 'Malika', 'Akmal', 'Lola', 'Temur', 'Nodira', 'Islom', 'Barno', 'Jamshid', 'Hilola'];
const LAST = ['A.', 'B.', 'X.', 'R.', 'S.', 'T.', 'Q.', 'M.', 'N.', 'Y.', 'O.', 'K.', 'U.', 'Z.', 'E.'];
const ITEMS = [
  ['Oshxona mebeli', 28, 52], ['Shkaf-kupe', 12, 24], ['Yotoqxona to‘plami', 22, 40], ['Bolalar xonasi', 16, 30],
  ['Mehmonxona devori', 14, 28], ['Ofis mebeli', 20, 60], ['Dahliz mebeli', 8, 16], ['Garderob xonasi', 18, 36], ['Vannaxona mebeli', 7, 14],
];
const SOURCES = [['Instagram', 0.38], ['Telegram', 0.2], ['Facebook', 0.15], ['Sayt', 0.15], ['Tavsiya', 0.12]];
const MONTH_GROWTH = [0.72, 0.8, 0.86, 0.95, 1.0, 1.08]; // eski -> yangi oylar

export async function isDemoFilled() {
  return !!(await get(`SELECT value FROM settings WHERE key = 'demo_filled_at'`));
}

export async function fillDemo() {
  if (await isDemoFilled()) return { skipped: true };
  const R = rng(20261205);
  const pick = (arr) => arr[Math.floor(R() * arr.length)];
  const between = (a, b) => a + R() * (b - a);
  const weighted = (list) => { let x = R(); for (const [v, w] of list) { if ((x -= w) <= 0) return v; } return list[0][0]; };
  const now = new Date();
  const stats = { leads: 0, orders: 0, transactions: 0, tasks: 0, clients: 0, suggestions: 0 };

  const sales = await all(`SELECT id, name FROM users WHERE role = 'sales' AND active = 1`);
  const workers = await all(`SELECT id, name, title FROM users WHERE role = 'worker' AND active = 1`);
  const owner = await get(`SELECT id, name FROM users WHERE role = 'owner' AND active = 1 ORDER BY id LIMIT 1`);
  const agent = await get(`SELECT id, name FROM users WHERE role = 'agent' LIMIT 1`);
  const usedNumbers = new Set((await all('SELECT number FROM orders')).map((o) => o.number));
  let nextNum = 101;
  const orderNumber = () => { while (usedNumbers.has(`№${nextNum}`)) nextNum++; const n = `№${nextNum++}`; usedNumbers.add(n); return n; };
  const phone = () => `+99890${String(Math.floor(between(1000000, 9999999)))}`;
  const name = () => `${pick(FIRST)} ${pick(LAST)}`;
  const iso = (d) => new Date(Math.min(d.getTime(), now.getTime() - 60_000)).toISOString();

  await tx(async () => {
    // ---------- Telegram mijozlari ----------
    const clients = [];
    for (let i = 0; i < 8; i++) {
      const tg = `99000000${String(i + 1).padStart(2, '0')}`;
      if (await get('SELECT id FROM clients WHERE telegram_id = ?', tg)) continue;
      const { id } = await run(`INSERT INTO clients (telegram_id, name, username, phone, phone_verified, last_seen_at, created_at, is_demo) VALUES (?,?,?,?,1,?,?,1)`,
        tg, name(), null, phone(), iso(new Date(now.getTime() - between(0, 20) * 86400000)), iso(new Date(now.getTime() - between(20, 120) * 86400000)));
      clients.push(id); stats.clients++;
    }

    // ---------- 6 oy: lidlar, buyurtmalar, kirim-chiqim ----------
    for (let mi = 5; mi >= 0; mi--) {
      const mStart = new Date(now.getFullYear(), now.getMonth() - mi, 1, 9);
      const mEnd = mi === 0 ? now : new Date(now.getFullYear(), now.getMonth() - mi + 1, 0, 19);
      const span = mEnd.getTime() - mStart.getTime();
      const dateIn = () => new Date(mStart.getTime() + R() * span);
      const growth = MONTH_GROWTH[5 - mi];
      const leadCount = Math.round((mi === 0 ? 9 : 22) * growth + between(-2, 3));
      let monthIncome = 0;

      for (let k = 0; k < leadCount; k++) {
        const [item, minM, maxM] = pick(ITEMS);
        const sum = Math.round(between(minM, maxM) * 2) * 500_000;
        const created = dateIn();
        const source = weighted(SOURCES);
        // eski oylar: aksariyati yakunlangan (shartnoma yoki yo'qotilgan); yangi oy: voronkada
        let stage;
        const x = R();
        if (mi >= 2) stage = x < 0.3 ? 'contract' : 'lost';
        else if (mi === 1) stage = x < 0.28 ? 'contract' : x < 0.6 ? 'lost' : x < 0.82 ? 'offer' : 'measure';
        else stage = x < 0.15 ? 'contract' : x < 0.3 ? 'offer' : x < 0.5 ? 'measure' : x < 0.75 ? 'contacted' : 'new';
        const mgr = sales.length ? pick(sales).id : null;
        const clientId = source === 'Telegram' && clients.length && R() < 0.6 ? pick(clients) : null;
        const lastContact = stage === 'new' ? null : iso(new Date(created.getTime() + between(1, 48) * 3600000));
        const { id: leadId } = await run(`INSERT INTO leads (name, phone, item, source, temp, stage, sum, manager_id, last_contact_at, created_at, updated_at, client_id, is_demo)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)`,
          name(), phone(), item, source, pick(['hot', 'warm', 'warm', 'cold']), stage, stage === 'new' ? 0 : sum, mgr,
          lastContact, iso(created), iso(created), clientId);
        stats.leads++;

        if (stage !== 'contract') continue;
        // ---------- buyurtma ----------
        const contractAt = new Date(created.getTime() + between(3, 12) * 86400000);
        const ageDays = (now - contractAt) / 86400000;
        const orderStage = ageDays > 45 ? 'closed' : ageDays > 30 ? 'install' : ageDays > 20 ? 'delivery' : ageDays > 8 ? 'production' : 'design';
        const advance = Math.round((sum * 0.3) / 100_000) * 100_000;
        const paid = orderStage === 'closed' ? sum : orderStage === 'install' ? Math.round(sum * 0.7 / 100_000) * 100_000 : advance;
        const due = new Date(contractAt.getTime() + 35 * 86400000);
        const { id: orderId } = await run(`INSERT INTO orders (number, lead_id, client_name, client_phone, item, stage, total, paid, due_date, created_at, is_demo)
          VALUES (?,?,(SELECT name FROM leads WHERE id = ?),(SELECT phone FROM leads WHERE id = ?),?,?,?,?,?,?,1)`,
          orderNumber(), leadId, leadId, leadId, item, orderStage, sum, paid, due.toISOString(), iso(contractAt));
        stats.orders++;
        // to'lovlar
        const pays = [[advance, contractAt, 'Avans']];
        if (paid > advance) pays.push([paid - advance, new Date(contractAt.getTime() + between(20, 40) * 86400000), 'Qoldiq']);
        for (const [amt, at, what] of pays) {
          if (at > now) continue;
          await run(`INSERT INTO transactions (date, title, method, amount, category, order_id, created_by, is_demo) VALUES (?,?,?,?, 'sotuv', ?, ?, 1)`,
            iso(at), `${what} — buyurtma`, R() < 0.6 ? 'karta' : 'naqd', amt, orderId, owner?.id ?? null);
          stats.transactions++;
          if (at >= mStart && at <= mEnd) monthIncome += amt;
        }
        // bajarilgan vazifalar tarixi
        const steps = [['O‘lchov olish', 'lchov'], ['3D loyiha tayyorlash', 'Dizayner'], ['Korpus qismlarini kesish', 'Sex'], ['Yetkazish', 'Haydovchi'], ['O‘rnatish va fotohisobot', 'usta']];
        const doneSteps = { design: 2, production: 3, delivery: 4, install: 5, closed: 5 }[orderStage];
        for (let si = 0; si < doneSteps; si++) {
          const at = new Date(contractAt.getTime() + (si * 7 + between(0, 3)) * 86400000);
          if (at > now) break;
          const w = workers.find((u) => (u.title || '').includes(steps[si][1])) || (workers.length ? pick(workers) : null);
          await run(`INSERT INTO tasks (title, order_id, assignee_id, due_at, hours, done, done_at, created_by, is_demo) VALUES (?,?,?,?,?,1,?,?,1)`,
            steps[si][0], orderId, w?.id ?? null, iso(at), Math.round(between(2, 7)), iso(new Date(at.getTime() - between(0, 6) * 3600000)), owner?.id ?? null);
          stats.tasks++;
        }
      }

      // ---------- oy xarajatlari ----------
      // joriy oy: xarajat o'tgan kunlarga mutanosib
      const elapsed = mi === 0 ? Math.max(0.15, now.getDate() / new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()) : 1;
      const baseIncome = Math.max(monthIncome, 60_000_000 * growth * elapsed);
      const expenses = [
        ['Xomashyo: LDSP, MDF, kromka', 'xomashyo', baseIncome * between(0.3, 0.38), 3],
        ['Furnitura (Blum, Hettich)', 'xomashyo', baseIncome * between(0.06, 0.09), 2],
        ['Ish haqi', 'ish_haqi', between(17, 21) * 1_000_000 * elapsed, 2],
        ['Sex ijarasi', 'ijara', mi === 0 && now.getDate() < 5 ? 0 : 9_000_000, 1],
        ['Meta reklama', 'reklama', between(2.2, 4.2) * 1_000_000 * growth * elapsed, 2],
        ['Fasad bo‘yash / transport xizmati', 'xizmat', between(1.5, 3.5) * 1_000_000 * elapsed, 2],
      ];
      for (const [title, cat, total, parts] of expenses) {
        for (let p = 0; p < parts; p++) {
          const at = dateIn();
          const amt = Math.round(total / parts / 100_000) * 100_000;
          if (!amt) continue;
          await run(`INSERT INTO transactions (date, title, method, amount, category, created_by, is_demo) VALUES (?,?,?,?,?,?,1)`,
            iso(at), title, cat === 'ish_haqi' ? 'naqd' : 'karta', -amt, cat, owner?.id ?? null);
          stats.transactions++;
        }
      }
    }

    // ---------- agent faoliyati tarixi (oxirgi 14 kun) ----------
    const KINDS = [
      ['crm', 'JAVOB KUTILMOQDA', 'red', 'reply_lead', 'Javobsiz lidga javob yuborildi'],
      ['crm', 'ISSIQ LID', 'orange', 'book_measure', 'Issiq lid o‘lchovga yozildi'],
      ['erp', 'QARZDORLIK', 'red', 'remind_debt', 'Qarz eslatish vazifasi ochildi'],
      ['coord', 'KECHIKISH', 'red', 'nudge_task', 'Xodimga eslatma yuborildi'],
      ['crm', 'SHARTNOMA', 'green', 'create_order', 'Shartnomadan buyurtma ochildi'],
    ];
    for (let i = 0; i < 26; i++) {
      const [scope, kind, tone, type, text] = pick(KINDS);
      const at = new Date(now.getTime() - between(0.2, 14) * 86400000);
      const auto = type === 'nudge_task' || R() < 0.25;
      const dismissed = !auto && R() < 0.15;
      await run(`INSERT INTO suggestions (scope, kind, tone, text, action_label, action_type, payload, dedup_key, status, resolved_by, resolved_at, created_at, is_demo)
        VALUES (?,?,?,?,?,?, '{}', ?, ?, ?, ?, ?, 1)`,
        scope, kind, tone, text, 'Bajarish', type, `demo:${i}`, dismissed ? 'dismissed' : 'done',
        auto ? agent?.id ?? null : owner?.id ?? null, iso(new Date(at.getTime() + between(0.1, 5) * 3600000)), iso(at));
      await run(`INSERT INTO audit_log (actor_id, actor_name, action, entity, details, created_at, is_demo) VALUES (?,?,?,?,?,?,1)`,
        auto ? agent?.id ?? null : owner?.id ?? null, auto ? (agent?.name || 'AI agent') : (owner?.name || 'Rahbar'),
        dismissed ? 'agent.dismissed' : auto ? 'agent.auto' : 'agent.executed', 'suggestion', `${type}: ${text}`, iso(new Date(at.getTime() + 3600000)));
      stats.suggestions++;
    }

    await run(`INSERT INTO settings (key, value) VALUES ('demo_filled_at', ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, nowIso());
  });
  return stats;
}

export async function clearDemo() {
  await tx(async () => {
    const demoOrders = `SELECT id FROM orders WHERE is_demo = 1`;
    await run(`DELETE FROM tasks WHERE is_demo = 1 OR order_id IN (${demoOrders})`);
    await run(`DELETE FROM transactions WHERE is_demo = 1 OR order_id IN (${demoOrders})`);
    await run(`DELETE FROM suggestions WHERE is_demo = 1`);
    await run(`DELETE FROM orders WHERE is_demo = 1`);
    await run(`UPDATE orders SET lead_id = NULL WHERE lead_id IN (SELECT id FROM leads WHERE is_demo = 1)`);
    await run(`DELETE FROM leads WHERE is_demo = 1`);
    await run(`UPDATE leads SET client_id = NULL WHERE client_id IN (SELECT id FROM clients WHERE is_demo = 1)`);
    await run(`DELETE FROM clients WHERE is_demo = 1`);
    await run(`DELETE FROM audit_log WHERE is_demo = 1`);
    await run(`DELETE FROM settings WHERE key = 'demo_filled_at'`);
  });
  return { ok: true };
}

// CLI: node src/db/demo-fill.js  (yoki npm run demo)
if (process.argv[1] && process.argv[1].endsWith('demo-fill.js')) {
  const { initSchema, pool } = await import('./index.js');
  await initSchema();
  const r = process.argv.includes('--clear') ? await clearDemo() : await fillDemo();
  console.log(r.skipped ? 'Demo ma’lumotlar allaqachon qo‘shilgan (o‘chirish: npm run demo -- --clear)' : r);
  await pool.end();
}
