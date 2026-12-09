// Demo ma'lumotlar: oxirgi 6 oy tarixi (lidlar, buyurtmalar, kassa, vazifalar, mijozlar, agent faoliyati).
// Mavjud ma'lumotlarga TEGMAYDI — faqat qo'shadi va har bir yozuvni is_demo = 1 bilan belgilaydi.
// clearDemo() faqat shu belgili yozuvlarni o'chiradi.
import { all, get, run, tx, nowIso } from './index.js';
import { ORDER_STAGES, POSITIONS, LOST_REASONS, addWorkDays } from '../rules/process.js';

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

// Demo versiyasi: jarayon o'zgarganda eski demo avtomatik yangisiga almashtiriladi
export const DEMO_VERSION = '3';

// Jarayondagi har bir lavozim uchun demo xodim (agar haqiqiy xodim bo'lmasa). Login-paroli yo'q — tizimga kira olmaydi.
const DEMO_STAFF = [
  ['sales', 'Dilshod A.', 'sales'], ['sales', 'Nigora S.', 'sales'], ['project', 'Bobur T.', 'coordinator'], ['measurer', 'Akmal O‘.', 'worker'],
  ['designer', 'Madina Y.', 'worker'], ['constructor', 'Sanjar K.', 'worker'], ['calculator', 'Dilfuza H.', 'worker'], ['finance', 'Gulchehra H.', 'accountant'],
  ['production_head', 'Rustam A.', 'worker'], ['supply', 'Oybek M.', 'worker'], ['cutter', 'Shuhrat N.', 'worker'], ['edger', 'Anvar Q.', 'worker'],
  ['driller', 'Ilhom S.', 'worker'], ['facade', 'Jasur R.', 'worker'], ['assembler', 'Murod E.', 'worker'], ['packer', 'Sardor U.', 'worker'],
  ['transport', 'Sherzod H.', 'worker'], ['installer', 'Ravshan B.', 'worker'],
];
const REGIONS = ['Andijon sh., Bobur shoh ko‘chasi', 'Andijon sh., Navoiy shoh ko‘chasi', 'Asaka', 'Xonobod', 'Shahrixon', 'Qo‘rg‘ontepa', 'Marhamat', 'Baliqchi', 'Oltinko‘l', 'Andijon tumani', 'Paxtaobod', 'Izboskan'];
const LOST_W = [['price', 0.2], ['budget', 0.12], ['competitor', 0.14], ['not_ready', 0.1], ['timing', 0.07], ['design', 0.05], ['no_answer', 0.15], ['price_only', 0.1], ['region', 0.04], ['other', 0.03]];
const LOST_FROM = { price: ['offer', 'negotiation'], budget: ['offer', 'negotiation', 'contacted'], competitor: ['negotiation', 'offer'], not_ready: ['contacted', 'measure'],
  timing: ['negotiation', 'contacted'], design: ['design', 'offer'], no_answer: ['new', 'contacted', 'negotiation'], price_only: ['contacted', 'new'], region: ['contacted'], other: ['contacted', 'offer'] };
const OBJECTIONS = ['«Qimmat» — material variantlari bilan arzonroq yechim ko‘rsatildi', '«O‘ylab ko‘raman» — 3 kundan keyin qayta qo‘ng‘iroq kelishildi', 'Raqobatchi narxi aytildi — furnitura farqi tushuntirildi', 'Muddat bo‘yicha savol — 25 ish kuni kafolatlandi'];

async function ensureDemoStaff() {
  const by = Object.create(null);
  for (const pos of [...new Set(DEMO_STAFF.map((x) => x[0]))]) {
    const real = await all(`SELECT id, name FROM users WHERE active = 1 AND is_demo = 0 AND position = ? AND role != 'agent'`, pos);
    if (real.length) { by[pos] = real; continue; }
    by[pos] = [];
    for (const [, nm, role] of DEMO_STAFF.filter((x) => x[0] === pos)) {
      const ex = await get('SELECT id, name FROM users WHERE is_demo = 1 AND name = ?', nm);
      const id = ex?.id || (await run(`INSERT INTO users (name, role, title, initials, position, permissions, is_demo) VALUES (?,?,?,?,?,?,1)`,
        nm, role, POSITIONS[pos], nm.split(/\s+/).map((w) => w[0]).join('').toUpperCase().slice(0, 2), pos,
        JSON.stringify(role === 'sales' ? ['crm', 'inbox', 'tasks'] : role === 'accountant' ? ['erp', 'tasks'] : role === 'coordinator' ? ['coord', 'tasks'] : ['tasks']))).id;
      by[pos].push({ id, name: nm });
    }
  }
  return by;
}

export async function fillDemo() {
  const ver = (await get(`SELECT value FROM settings WHERE key = 'demo_version'`))?.value;
  if (await isDemoFilled()) {
    if (ver === DEMO_VERSION) { const m = await fillMarketingDemo(); return { skipped: !m.campaigns, ...m }; }
    await clearDemo(); // eski jarayon bo'yicha qilingan demo — yangisiga almashtiriladi
  }
  const R = rng(20261205);
  const pick = (arr) => arr[Math.floor(R() * arr.length)];
  const between = (a, b) => a + R() * (b - a);
  const weighted = (list) => { let x = R(); for (const [v, w] of list) { if ((x -= w) <= 0) return v; } return list[0][0]; };
  const now = new Date();
  const NOW = now.getTime();
  const H = 3_600_000; const DAY = 24 * H;
  const stats = { leads: 0, orders: 0, transactions: 0, tasks: 0, clients: 0, suggestions: 0, staff: 0 };

  const staff = await ensureDemoStaff();
  stats.staff = Object.values(staff).flat().length;
  const who = (pos) => (staff[pos]?.length ? pick(staff[pos]) : null);
  const owner = await get(`SELECT id, name FROM users WHERE role = 'owner' AND active = 1 ORDER BY id LIMIT 1`);
  const agent = await get(`SELECT id, name FROM users WHERE role = 'agent' LIMIT 1`);
  const usedNumbers = new Set((await all('SELECT number FROM orders')).map((o) => o.number));
  let nextNum = 101;
  const orderNumber = () => { while (usedNumbers.has(`№${nextNum}`)) nextNum++; const n = `№${nextNum++}`; usedNumbers.add(n); return n; };
  const phone = () => `+99890${String(Math.floor(between(1000000, 9999999)))}`;
  const name = () => `${pick(FIRST)} ${pick(LAST)}`;
  const clampT = (t) => Math.min(t, NOW - 60_000);
  const iso = (t) => new Date(typeof t === 'number' ? clampT(t) : clampT(t.getTime())).toISOString();
  const isoF = (t) => new Date(t).toISOString(); // kelajak sanasi ham bo'lishi mumkin
  const at18 = (t) => { const d = new Date(t); d.setHours(18, 0, 0, 0); return d.getTime(); };

  const act = async (leadId, userId, kind, outcome, text, t) => {
    await run('INSERT INTO lead_activities (lead_id, user_id, kind, outcome, text, created_at, is_demo) VALUES (?,?,?,?,?,?,1)', leadId, userId, kind, outcome, text, iso(t));
  };
  const task = async (o) => {
    await run(`INSERT INTO tasks (title, order_id, lead_id, stage, assignee_id, due_at, hours, done, done_at, created_by, is_demo) VALUES (?,?,?,?,?,?,?,?,?,?,1)`,
      o.title, o.orderId || null, o.leadId || null, o.stage || null, o.assigneeId ?? null, isoF(o.due), o.hours || 2, o.done ? 1 : 0, o.done ? iso(o.doneAt || o.due) : null, owner?.id ?? null);
    stats.tasks++;
  };
  const pay = async (orderId, amount, t, what) => {
    if (amount <= 0 || t > NOW) return 0;
    await run(`INSERT INTO transactions (date, title, method, amount, category, order_id, created_by, is_demo) VALUES (?,?,?,?, 'sotuv', ?, ?, 1)`,
      iso(t), what, R() < 0.6 ? 'karta' : 'naqd', amount, orderId, owner?.id ?? null);
    stats.transactions++;
    return amount;
  };

  /** Buyurtma: 13 bosqich bo'yicha tarix (won bo'lgan lid uchun) */
  const productionHistory = async (orderId, num, client, total, wonAt) => {
    let t = wonAt; let current = 'closed'; let curStart = t; let curDue = null; let curOwner = null; let paid = 0;
    for (const st of ORDER_STAGES.filter((x) => x.id !== 'closed')) {
      const owner1 = who(st.owners[0]) || who(st.owners[1] || st.owners[0]);
      const due = addWorkDays(new Date(t), st.days).getTime();
      const end = t + st.days * between(0.9, 1.7) * DAY + between(1, 6) * H;
      if (end < NOW) {
        await run('INSERT INTO order_stage_log (order_id, stage, owner_id, started_at, due_at, done_at, done_by, note) VALUES (?,?,?,?,?,?,?,?)',
          orderId, st.id, owner1?.id ?? null, iso(t), isoF(due), iso(end), owner1?.id ?? null, st.id === 'qc' ? 'Hammasi tekshirildi' : null);
        await task({ title: `${st.n}. ${st.name} — ${num} ${client}`, orderId, stage: st.id, assigneeId: owner1?.id, due, done: true, doneAt: end, hours: Math.max(2, st.days * 4) });
        t = end;
        continue;
      }
      current = st.id; curStart = t; curDue = due; curOwner = owner1;
      await run('INSERT INTO order_stage_log (order_id, stage, owner_id, started_at, due_at) VALUES (?,?,?,?,?)', orderId, st.id, owner1?.id ?? null, iso(t), isoF(due));
      await task({ title: `${st.n}. ${st.name} — ${num} ${client}`, orderId, stage: st.id, assigneeId: owner1?.id, due, done: false, hours: Math.max(2, st.days * 4) });
      break;
    }
    const idx = ORDER_STAGES.findIndex((x) => x.id === current);
    const qcIdx = ORDER_STAGES.findIndex((x) => x.id === 'qc');
    const set = { stage: current, stage_owner_id: curOwner?.id ?? null, stage_started_at: iso(curStart), stage_due_at: curDue ? isoF(curDue) : null,
      qc_passed_at: idx > qcIdx ? iso(curStart - between(3, 6) * DAY) : null, act_signed_at: current === 'closed' ? iso(t) : null };
    if (current === 'closed') set.stage_owner_id = null;
    // yakuniy 30%: topshirishda (yopilganlarda to'liq, topshirish bosqichida — ba'zilarida hali yo'q)
    if (current === 'closed') paid += await pay(orderId, total - Math.round(total * 0.7), t - between(0, 1) * DAY, `Yakuniy 30% — ${num} ${client}`);
    else if (current === 'handover' && R() < 0.4) paid += await pay(orderId, total - Math.round(total * 0.7), NOW - between(1, 10) * H, `Yakuniy 30% — ${num} ${client}`);
    if (current === 'handover' && R() < 0.5) set.act_signed_at = iso(NOW - between(1, 20) * H);
    const cols = Object.keys(set);
    await run(`UPDATE orders SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => set[c]), orderId);
    return paid;
  };

  await tx(async () => {
    // ---------- Telegram mijozlari ----------
    const clients = [];
    for (let i = 0; i < 8; i++) {
      const tg = `99000000${String(i + 1).padStart(2, '0')}`;
      if (await get('SELECT id FROM clients WHERE telegram_id = ?', tg)) continue;
      const { id } = await run(`INSERT INTO clients (telegram_id, name, username, phone, phone_verified, last_seen_at, created_at, is_demo) VALUES (?,?,?,?,1,?,?,1)`,
        tg, name(), null, phone(), iso(NOW - between(0, 20) * DAY), iso(NOW - between(20, 120) * DAY));
      clients.push(id); stats.clients++;
    }

    // ---------- 6 oy: lidlar → sotuv → ishlab chiqarish, kirim-chiqim ----------
    for (let mi = 5; mi >= 0; mi--) {
      const mStart = new Date(now.getFullYear(), now.getMonth() - mi, 1, 9);
      const mEnd = mi === 0 ? now : new Date(now.getFullYear(), now.getMonth() - mi + 1, 0, 19);
      const span = mEnd.getTime() - mStart.getTime();
      const growth = MONTH_GROWTH[5 - mi];
      const leadCount = mi === 0 ? 19 + Math.round(between(0, 3)) : Math.round(22 * growth + between(-2, 3));
      let monthIncome = 0;

      for (let k = 0; k < leadCount; k++) {
        const [item, minM, maxM] = pick(ITEMS);
        const sum = Math.round(between(minM, maxM) * 2) * 500_000;
        const source = weighted(SOURCES);
        const x = R();
        // yakuniy holat: eski oylarda — sotuv yoki yo'qotilgan; joriy oyda — voronkaning barcha bosqichlari
        let target;
        if (mi >= 2) target = x < 0.32 ? 'won' : 'lost';
        else if (mi === 1) target = x < 0.3 ? 'won' : x < 0.6 ? 'lost' : x < 0.72 ? 'negotiation' : x < 0.82 ? 'contract' : x < 0.92 ? 'offer' : 'design';
        else target = ['new', 'new', 'contacted', 'contacted', 'measure', 'measure', 'measured', 'design', 'design', 'offer', 'negotiation', 'negotiation', 'contract', 'won', 'lost', 'won', 'contract', 'won', 'lost'][k % 19];
        const reason = target === 'lost' ? weighted(LOST_W) : null;
        const lostFrom = reason ? pick(LOST_FROM[reason]) : null;
        const finalStage = target === 'lost' ? lostFrom : target;
        const order = ['new', 'contacted', 'measure', 'measured', 'design', 'offer', 'negotiation', 'contract', 'won'];
        const reach = order.indexOf(finalStage);

        // vaqt jadvali (oldinga), keyin "hozir"dan oshmasligi uchun boshlanishini siljitamiz
        const gaps = [between(3, 40) / 60, between(10, 40), between(24, 72), between(2, 20), between(24, 72), between(24, 60), between(30, 200), between(24, 72)];
        const offsets = [0]; for (let i = 1; i <= reach; i++) offsets.push(offsets[i - 1] + gaps[i - 1] * H);
        let created = mStart.getTime() + R() * span;
        const lastOff = offsets[reach] + (finalStage === 'new' ? between(2, 70) * 60_000 : between(2, 30) * H);
        if (created + lastOff > NOW) created = NOW - lastOff;
        const T = offsets.map((o) => created + o);
        const mgr = who('sales');
        const nm = name();
        const tel = phone();
        const region = target === 'lost' && reason === 'region' ? 'Farg‘ona viloyati (hudud tashqarisida)' : pick(REGIONS);
        const clientId = source === 'Telegram' && clients.length && R() < 0.6 ? pick(clients) : null;
        const measurer = reach >= 2 ? who('measurer') : null;
        const designer = reach >= 4 ? who('designer') : null;
        let measureAt = reach >= 2 ? T[2] + between(18, 60) * H : null;
        if (finalStage === 'measure' && target !== 'lost') measureAt = NOW + between(4, 70) * H; // kelgusi o'lchov
        const stageAt = T[reach];
        const contacted = reach >= 1 || (finalStage === 'new' && R() < 0.3);

        // keyingi harakat (faol lidlar): ~25% muddati o'tgan
        let nextAction = null; let nextAt = null;
        const late = R() < 0.25;
        const fut = (h1, h2) => (late ? NOW - between(2, 30) * H : NOW + between(h1, h2) * H);
        if (target !== 'won' && target !== 'lost') {
          ({
            new: () => { nextAction = 'Birinchi qo‘ng‘iroq (10 daqiqa ichida)'; nextAt = created + 10 * 60_000; },
            contacted: () => { nextAction = 'O‘lchovga yozish (sana, vaqt, manzil)'; nextAt = fut(3, 30); },
            measure: () => { nextAction = 'O‘lchovni mijoz bilan tasdiqlash (1 kun oldin)'; nextAt = Math.max(NOW + 30 * 60_000, measureAt - DAY); },
            measured: () => { nextAction = 'O‘lchov fayllarini CRM’ga yuklash va tekshirish'; nextAt = fut(2, 8); },
            design: () => { nextAction = 'Dizayn, hisob-kitob va tijoriy taklif tayyorligini tekshirish'; nextAt = fut(10, 60); },
            offer: () => { nextAction = 'Follow-up #1 — taklif bo‘yicha fikrini bilish'; nextAt = fut(4, 24); },
            negotiation: () => { nextAction = `Follow-up #${1 + Math.floor(R() * 3)}`; nextAt = fut(6, 72); },
            contract: () => { nextAction = '70% avansni olish'; nextAt = fut(5, 40); },
          })[finalStage]?.();
        } else if (target === 'won') { nextAction = 'Ishlab chiqarish jarayonini kuzatish'; nextAt = at18(NOW + between(1, 7) * DAY); }
        else if (reason === 'competitor') { nextAction = 'Keyingi loyiha bo‘yicha qayta aloqa'; nextAt = at18(T[reach] + 180 * DAY); }
        else if (reason === 'not_ready') { nextAction = 'Remont tugadimi — qayta aloqa'; nextAt = at18(T[reach] + 60 * DAY); }

        const leadSum = reach >= 4 && finalStage !== 'design' ? sum : reach >= 4 && R() < 0.5 ? sum : 0;
        const followups = ['negotiation', 'contract', 'won'].includes(finalStage) ? Math.floor(between(1, 4)) : 0;
        const { id: leadId } = await run(`INSERT INTO leads (name, phone, item, source, temp, stage, sum, manager_id, last_contact_at, created_at, updated_at, client_id,
            region, budget, readiness, next_action, next_action_at, stage_at, measure_at, measure_address, measurer_id, measure_confirmed, measure_files, designer_id,
            offer_sent_at, followups, attempts, lost_reason, lost_note, lost_from, won_at, is_demo)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?, ?,?,?,?,?,?,?,?,?,?,?,?, ?,?,?,?,?,?,?,1)`,
          nm, tel, item, source, pick(['hot', 'warm', 'warm', 'cold']), target === 'lost' ? 'lost' : finalStage, target === 'lost' && reach < 4 ? 0 : leadSum, mgr?.id ?? null,
          contacted ? iso(T[Math.min(1, reach)] || created + between(3, 9) * 60_000) : null, iso(created), iso(stageAt), clientId,
          reach >= 1 ? region : null, reach >= 1 && R() < 0.7 ? Math.round(sum * between(0.7, 1.2) / 1_000_000) * 1_000_000 : null,
          reach >= 1 ? (reason === 'not_ready' ? 'not_ready' : pick(['ready', 'ready', 'repair'])) : null,
          nextAction, nextAt ? isoF(nextAt) : null, iso(stageAt), measureAt ? isoF(measureAt) : null, reach >= 2 ? `${region}, ${Math.floor(between(1, 80))}-uy` : null,
          measurer?.id ?? null, reach >= 3 || (finalStage === 'measure' && R() < 0.4) ? 1 : 0,
          reach >= 3 ? `Xona ${between(2.6, 4.8).toFixed(1)}×${between(2.4, 4).toFixed(1)} m, shift ${Math.round(between(260, 300))} sm. Foto/video: 6 ta. Rozetkalar va quvurlar belgilandi.` : null,
          designer?.id ?? null, reach >= 5 ? iso(T[5]) : null, followups, finalStage === 'new' && contacted ? Math.floor(between(1, 3)) : 0,
          reason, reason && R() < 0.5 ? pick(['Qo‘shni kompaniya 15% arzon dedi', 'Keyingi yil uy qurib bitadi', 'Telefoni o‘chiq', 'Faqat narx so‘radi']) : null, lostFrom,
          target === 'won' ? iso(T[8]) : null);
        stats.leads++;

        // ---------- lid tarixi ----------
        await act(leadId, null, 'system', null, `Lid qo‘shildi (${source})`, created);
        const SNAME = { contacted: 'Ehtiyoj va kvalifikatsiya', measure: 'O‘lchovga yozildi', measured: 'O‘lchov olindi', design: 'Dizayn va hisob-kitob', offer: 'Taklif taqdimoti', negotiation: 'Muzokara va follow-up', contract: 'Shartnoma', won: '70% avans — sotuv' };
        const PREV = { contacted: 'Yangi lid', measure: 'Ehtiyoj va kvalifikatsiya', measured: 'O‘lchovga yozildi', design: 'O‘lchov olindi', offer: 'Dizayn va hisob-kitob', negotiation: 'Taklif taqdimoti', contract: 'Muzokara va follow-up', won: 'Shartnoma' };
        if (contacted && R() < 0.3) await act(leadId, mgr?.id, 'outcome', 'no_answer', '1-urinish javobsiz', created + between(3, 8) * 60_000);
        for (let i = 1; i <= reach; i++) {
          const sid = order[i];
          if (sid === 'contacted') await act(leadId, mgr?.id, 'outcome', 'talked', `Ehtiyoj aniqlandi: ${item}, ${region}`, T[1]);
          if (sid === 'negotiation') await act(leadId, mgr?.id, 'outcome', 'talked', pick(OBJECTIONS), T[i]);
          await act(leadId, sid === 'won' ? owner?.id : mgr?.id, 'stage', sid, `«${PREV[sid]}» → «${SNAME[sid]}»`, T[i]);
        }
        if (target === 'lost') await act(leadId, mgr?.id, 'stage', 'lost', `Yo‘qotildi: ${LOST_REASONS[reason]}`, T[reach] + between(2, 72) * H);
        if (finalStage === 'measure' && target !== 'lost') await task({ title: `O‘lchov — ${nm}: ${region}`, leadId, assigneeId: measurer?.id, due: measureAt, done: false });
        if (finalStage === 'design' && target !== 'lost') await task({ title: `Dizayn/eskiz va komplektatsiya — ${nm} (${item})`, leadId, assigneeId: designer?.id, due: addWorkDays(new Date(T[4]), 2).getTime(), hours: 6 });
        if (nextAt && nextAt < NOW && target !== 'lost' && target !== 'won' && R() < 0.5) {
          await task({ title: `${nextAction} — ${nm}`, leadId, assigneeId: mgr?.id, due: nextAt, hours: 1 });
        }

        if (!['contract', 'won'].includes(finalStage) || target === 'lost') continue;
        // ---------- buyurtma (shartnoma → 70% avans → ishlab chiqarish) ----------
        const contractAt = T[7];
        const num = orderNumber();
        const due = addWorkDays(new Date(contractAt), 30);
        const { id: orderId } = await run(`INSERT INTO orders (number, lead_id, client_name, client_phone, item, stage, total, paid, due_date, created_at, stage_started_at, is_demo)
          VALUES (?,?,?,?,?,'accepted',?,0,?,?,?,1)`, num, leadId, nm, tel, item, sum, due.toISOString(), iso(contractAt), iso(contractAt));
        stats.orders++;
        let paid = 0;
        if (finalStage === 'contract') {
          // avans hali to'liq emas: ba'zilarida qisman
          if (R() < 0.4) paid += await pay(orderId, Math.round(sum * 0.3 / 100_000) * 100_000, contractAt + between(2, 20) * H, `Avans (qisman) — ${num} ${nm}`);
        } else {
          const wonAt = T[8];
          paid += await pay(orderId, Math.round(sum * 0.7), wonAt, `Avans 70% — ${num} ${nm}`);
          paid += await productionHistory(orderId, num, nm, sum, wonAt);
          await act(leadId, owner?.id, 'system', null, `70% avans tushdi — sotuv amalga oshdi, ${num} ishlab chiqarishga topshirildi`, wonAt + 60_000);
        }
        await run('UPDATE orders SET paid = ? WHERE id = ?', paid, orderId);
        const monthPaid = await get(`SELECT COALESCE(SUM(amount),0) s FROM transactions WHERE order_id = ? AND date >= ? AND date <= ?`, orderId, mStart.toISOString(), mEnd.toISOString());
        monthIncome += Number(monthPaid.s);
      }

      // ---------- oy xarajatlari ----------
      const dateIn = () => new Date(mStart.getTime() + R() * span);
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
      ['crm', '10 DAQIQA O‘TDI', 'red', 'lead_task', 'Yangi lidga qo‘ng‘iroq vazifasi berildi'],
      ['crm', 'FOLLOW-UP #2', 'orange', 'lead_task', 'Taklif bo‘yicha follow-up vazifasi berildi'],
      ['crm', 'O‘LCHOV TASDIG‘I', 'orange', 'confirm_measure', 'Mijozga o‘lchov tasdig‘i so‘raldi'],
      ['crm', '70% AVANS', 'red', 'lead_task', 'Avans olish vazifasi berildi'],
      ['erp', 'BOSQICH KECHIKMOQDA', 'red', 'create_task', 'Kesish ustasiga eslatma vazifasi ochildi'],
      ['erp', 'QARZDORLIK', 'red', 'remind_debt', 'Yakuniy 30% bo‘yicha eslatma ochildi'],
      ['coord', 'KECHIKISH', 'red', 'nudge_task', 'Xodimga eslatma yuborildi'],
    ];
    for (let i = 0; i < 26; i++) {
      const [scope, kind, tone, type, text] = pick(KINDS);
      const at = NOW - between(0.2, 14) * DAY;
      const auto = type === 'nudge_task' || R() < 0.25;
      const dismissed = !auto && R() < 0.15;
      await run(`INSERT INTO suggestions (scope, kind, tone, text, action_label, action_type, payload, dedup_key, status, resolved_by, resolved_at, created_at, is_demo)
        VALUES (?,?,?,?,?,?, '{}', ?, ?, ?, ?, ?, 1)`,
        scope, kind, tone, text, 'Bajarish', type, `demo:${i}`, dismissed ? 'dismissed' : 'done',
        auto ? agent?.id ?? null : owner?.id ?? null, iso(at + between(0.1, 5) * H), iso(at));
      await run(`INSERT INTO audit_log (actor_id, actor_name, action, entity, details, created_at, is_demo) VALUES (?,?,?,?,?,?,1)`,
        auto ? agent?.id ?? null : owner?.id ?? null, auto ? (agent?.name || 'AI agent') : (owner?.name || 'Rahbar'),
        dismissed ? 'agent.dismissed' : auto ? 'agent.auto' : 'agent.executed', 'suggestion', `${type}: ${text}`, iso(at + H));
      stats.suggestions++;
    }

    await run(`INSERT INTO settings (key, value) VALUES ('demo_filled_at', ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, nowIso());
    await run(`INSERT INTO settings (key, value) VALUES ('demo_version', ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, DEMO_VERSION);
  });
  Object.assign(stats, await fillMarketingDemo());
  return stats;
}

// ---------- Reklama kampaniyalari va yozishmalar (alohida: eski demo ustiga ham qo'shiladi) ----------
const META_CAMPAIGNS = [
  ['Oshxona — Andijon, 25-45 yosh', 'OUTCOME_LEADS', 180_000, 4_350_000, 61_200, 1_480, 'Instagram'],
  ['Shkaf-kupe — Reels', 'OUTCOME_ENGAGEMENT', 120_000, 2_910_000, 48_900, 1_120, 'Instagram'],
  ['Lead Ads forma — Yotoqxona', 'OUTCOME_LEADS', 150_000, 3_600_000, 39_400, 690, 'Facebook'],
  ['Retarget — saytga kirganlar', 'OUTCOME_TRAFFIC', 70_000, 1_640_000, 22_800, 410, 'Instagram'],
  ['Ofis mebeli — B2B', 'OUTCOME_LEADS', 90_000, 1_980_000, 15_300, 260, 'Facebook'],
];
const TG_CAMPAIGNS = [
  ['tg_uy_kanal', '«Uy-joy Andijon» kanali', 2_400_000, 38_000, 412],
  ['tg_ads_mebel', 'Telegram Ads — mebel kanallari', 3_100_000, 92_000, 655],
];
const DIALOGS = [
  ['instagram', 'Assalomu alaykum, oshxona mebeli narxi qancha?', 'auto', 'Narx o‘lcham, material va furnituraga bog‘liq. Bepul o‘lchovga yozib qo‘yaylikmi? Telefon raqamingizni qoldiring 🙌', '+998 90 123 45 67', 'Rahmat! Raqamingizni oldik, menejerimiz tez orada qo‘ng‘iroq qiladi ✅', true],
  ['instagram', 'Shkaf-kupe 2.4 metrga necha kunda tayyor bo‘ladi?', 'ai', 'Odatda 12–15 ish kunida tayyor bo‘ladi 😊 Aniq muddat va narx o‘lchovdan keyin aytiladi. O‘lchovchini qachon yuboraylik?', 'Shanba kuni tushdan keyin bo‘ladimi?', null, false],
  ['facebook', 'Ofis uchun 6 ta ish stoli kerak edi', 'operator', 'Assalomu alaykum! Albatta, ofis mebelini ham buyurtma asosida qilamiz. Ofisingiz qaysi tumanda?', 'Asaka, markaz', null, false],
  ['telegram', 'Salom, bolalar xonasiga mebel qilasizlarmi?', 'auto', 'Assalomu alaykum! Airo Concept’ga yozganingiz uchun rahmat 😊 Qanday mebel kerak? Xona o‘lchami va telefon raqamingizni qoldirsangiz, menejerimiz tez orada bog‘lanadi.', 'Xona 3x4, raqam 93 555 12 12', 'Rahmat! Raqamingizni oldik, menejerimiz tez orada qo‘ng‘iroq qiladi ✅', true],
  ['instagram', 'Manzilingiz qayerda? Showroom bormi?', 'auto', 'Showroom’imiz Andijonda. Aniq manzil va mo‘ljalni menejerimiz yuboradi — telefon raqamingizni qoldiring.', null, null, true],
  ['telegram', 'Yotoqxona to‘plami katalogini yubora olasizmi?', 'operator', 'Albatta! Hozir katalog va so‘nggi ishlarimizdan rasmlar yuboraman 👇', 'Rahmat, ko‘rib chiqaman', null, false],
  ['instagram', 'Dahliz uchun kichik shkaf kerak, 1.2 m', 'ai', 'Ajoyib, 1.2 metrli dahliz shkafini ko‘zgu bilan ham qilish mumkin. Bepul o‘lchov uchun telefon raqamingizni qoldirasizmi?', null, null, false],
  ['facebook', 'Narxlar qanaqa? Oshxona 3 metr', 'auto', 'Narx o‘lcham, material va furnituraga bog‘liq. Bepul o‘lchovga yozib qo‘yaylikmi? Telefon raqamingizni qoldiring 🙌', '97 700 30 30', 'Rahmat! Raqamingizni oldik, menejerimiz tez orada qo‘ng‘iroq qiladi ✅', false],
];

export async function fillMarketingDemo() {
  if (await get('SELECT id FROM ad_campaigns WHERE is_demo = 1 LIMIT 1')) return { campaigns: 0, conversations: 0 };
  const R = rng(5122026);
  const pick = (arr) => arr[Math.floor(R() * arr.length)];
  const now = Date.now();
  const iso = (ms) => new Date(Math.min(ms, now - 60_000)).toISOString();
  const out = { campaigns: 0, conversations: 0, messages: 0 };
  const sales = await all(`SELECT id, name FROM users WHERE role = 'sales' AND active = 1`);

  await tx(async () => {
    const metaIds = { Instagram: [], Facebook: [] };
    for (const [i, [nm, obj, budget, spend, imp, clicks, src]] of META_CAMPAIGNS.entries()) {
      const status = i === 4 ? 'ACTIVE' : i === 3 ? 'PAUSED' : 'ACTIVE';
      const { id } = await run(`INSERT INTO ad_campaigns (platform, external_id, name, status, objective, daily_budget, spend, impressions, clicks, platform_leads, currency, synced_at, is_demo)
        VALUES ('meta',?,?,?,?,?,?,?,?,0,'UZS',?,1)`, `demo_${120210000000 + i}`, nm, status, obj, budget, spend, imp, clicks, iso(now - 2 * 3600_000));
      metaIds[src].push(id); out.campaigns++;
    }
    const tgIds = [];
    for (const [code, nm, spend, imp, clicks] of TG_CAMPAIGNS) {
      const exists = await get('SELECT id FROM ad_campaigns WHERE code = ?', code);
      if (exists) continue;
      const { id } = await run(`INSERT INTO ad_campaigns (platform, code, name, status, spend, impressions, clicks, currency, notes, is_demo) VALUES ('telegram',?,?,'ACTIVE',?,?,?,'UZS',?,1)`,
        code, nm, spend, imp, clicks, 'Xarajat qo‘lda kiritilgan (demo)');
      tgIds.push(id); out.campaigns++;
    }
    // Oxirgi 30 kundagi demo lidlarni manbasiga qarab kampaniyalarga bog'lash
    const since = new Date(now - 30 * 86400000).toISOString();
    const recent = await all(`SELECT id, source FROM leads WHERE is_demo = 1 AND created_at >= ? AND campaign_id IS NULL`, since);
    for (const l of recent) {
      if (R() < 0.25) continue; // bir qismi organik
      // "Ofis mebeli — B2B" (oxirgi) kampaniyasi ataylab natijasiz: agent uni to'xtatishni taklif qiladi
      const pool = l.source === 'Telegram' ? tgIds : (metaIds[l.source] || []).filter((x) => x !== metaIds.Facebook[1]);
      if (pool.length) await run('UPDATE leads SET campaign_id = ? WHERE id = ?', pick(pool), l.id);
    }
    await run(`UPDATE ad_campaigns a SET platform_leads = (SELECT COUNT(*) FROM leads l WHERE l.campaign_id = a.id) + 2 WHERE a.is_demo = 1 AND a.platform = 'meta' AND a.id <> ?`, metaIds.Facebook[1] || 0);

    // ---------- Yozishmalar ----------
    for (const [i, [channel, first, replyBy, reply, second, third, unreadLast]] of DIALOGS.entries()) {
      const start = now - (i * 5 + 1) * 3600_000 - R() * 3600_000;
      const nm = `${pick(FIRST)} ${pick(LAST)}`;
      const ext = channel === 'telegram' ? `99100000${String(i).padStart(2, '0')}` : `demo_${channel}_${1000 + i}`;
      const src = channel === 'instagram' ? 'Instagram' : channel === 'facebook' ? 'Facebook' : 'Telegram';
      const camp = channel === 'telegram' ? tgIds[0] : metaIds[src]?.[0];
      const { id: leadId } = await run(`INSERT INTO leads (name, phone, item, source, temp, stage, note, campaign_id, last_contact_at, created_at, updated_at, stage_at, next_action, next_action_at, manager_id, is_demo)
        VALUES (?,?,?,?, 'warm', ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT id FROM users WHERE position = 'sales' AND active = 1 ORDER BY is_demo, id LIMIT 1), 1)`, nm, null, 'Yozishmadan (aniqlanmoqda)', src, replyBy === 'operator' ? 'contacted' : 'new',
        `Birinchi xabar: ${first}`, R() < 0.7 ? camp || null : null, replyBy === 'operator' ? iso(start + 14 * 60_000) : null, iso(start), iso(start), iso(start),
        replyBy === 'operator' ? 'O‘lchovga yozish (sana, vaqt, manzil)' : 'Telefon raqamini olish va qo‘ng‘iroq qilish', iso(start + (replyBy === 'operator' ? 26 : 2) * 3_600_000));
      await run('INSERT INTO lead_activities (lead_id, kind, text, created_at, is_demo) VALUES (?,?,?,?,1)', leadId, 'system', `${src} orqali yozdi: «${first}»`, iso(start));
      const { id: convId } = await run(`INSERT INTO conversations (channel, external_id, name, username, lead_id, status, unread, created_at, is_demo) VALUES (?,?,?,?,?, 'open', 0, ?, 1)`,
        channel, ext, nm, channel === 'instagram' ? nm.split(' ')[0].toLowerCase().replace(/[^a-z]/g, '') + `_${10 + i}` : null, leadId, iso(start));
      const op = sales.length ? pick(sales) : null;
      const msgs = [['in', 'client', first, 0], [ 'out', replyBy === 'operator' ? (op?.name || 'Menejer') : replyBy, reply, replyBy === 'operator' ? 14 : 0.2]];
      if (second) msgs.push(['in', 'client', second, 25]);
      if (third) msgs.push(['out', 'auto', third, 25.1]);
      let unread = 0; let last = null;
      for (const [dir, sender, text, min] of msgs) {
        const at = iso(start + min * 60_000);
        await run(`INSERT INTO messages (conversation_id, direction, sender, user_id, text, status, created_at) VALUES (?,?,?,?,?,?,?)`,
          convId, dir, sender, dir === 'out' && !['auto', 'ai'].includes(sender) ? op?.id ?? null : null, text, dir === 'in' ? 'received' : 'sent', at);
        unread = dir === 'in' ? unread + 1 : 0; last = { text, at }; out.messages++;
      }
      const phoneM = (second || '').match(/\d[\d\s]{7,}/);
      if (phoneM) await run('UPDATE leads SET phone = ? WHERE id = ?', `+998${phoneM[0].replace(/\D/g, '').slice(-9)}`, leadId);
      await run('UPDATE conversations SET last_text = ?, last_message_at = ?, unread = ?, last_human_at = ? WHERE id = ?',
        last.text.slice(0, 200), last.at, unreadLast ? Math.max(unread, 1) : unread, replyBy === 'operator' ? iso(start + 14 * 60_000) : null, convId);
      out.conversations++;
    }
  });
  return out;
}

export async function clearDemo() {
  await tx(async () => {
    const demoOrders = `SELECT id FROM orders WHERE is_demo = 1`;
    const demoLeads = `SELECT id FROM leads WHERE is_demo = 1`;
    await run(`DELETE FROM tasks WHERE is_demo = 1 OR order_id IN (${demoOrders}) OR lead_id IN (${demoLeads})`);
    await run(`DELETE FROM order_stage_log WHERE order_id IN (${demoOrders})`);
    await run(`DELETE FROM lead_activities WHERE is_demo = 1 OR lead_id IN (${demoLeads})`);
    await run(`DELETE FROM transactions WHERE is_demo = 1 OR order_id IN (${demoOrders})`);
    await run(`DELETE FROM suggestions WHERE is_demo = 1`);
    await run(`DELETE FROM orders WHERE is_demo = 1`);
    await run(`DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE is_demo = 1)`);
    await run(`DELETE FROM conversations WHERE is_demo = 1`);
    await run(`UPDATE conversations SET lead_id = NULL WHERE lead_id IN (SELECT id FROM leads WHERE is_demo = 1)`);
    await run(`UPDATE leads SET campaign_id = NULL WHERE campaign_id IN (SELECT id FROM ad_campaigns WHERE is_demo = 1)`);
    await run(`UPDATE clients SET campaign_id = NULL WHERE campaign_id IN (SELECT id FROM ad_campaigns WHERE is_demo = 1)`);
    await run(`DELETE FROM ad_campaigns WHERE is_demo = 1`);
    await run(`UPDATE orders SET lead_id = NULL WHERE lead_id IN (SELECT id FROM leads WHERE is_demo = 1)`);
    await run(`DELETE FROM leads WHERE is_demo = 1`);
    await run(`UPDATE leads SET client_id = NULL WHERE client_id IN (SELECT id FROM clients WHERE is_demo = 1)`);
    await run(`DELETE FROM clients WHERE is_demo = 1`);
    await run(`DELETE FROM audit_log WHERE is_demo = 1`);
    // demo xodimlar: ularga bog'langan havolalar bo'shatiladi, keyin o'chiriladi
    const du = `SELECT id FROM users WHERE is_demo = 1`;
    for (const [t, c] of [['leads', 'manager_id'], ['leads', 'measurer_id'], ['leads', 'designer_id'], ['orders', 'stage_owner_id'], ['orders', 'qc_by'],
      ['order_stage_log', 'owner_id'], ['order_stage_log', 'done_by'], ['tasks', 'assignee_id'], ['tasks', 'created_by'], ['transactions', 'created_by'],
      ['purchase_requests', 'created_by'], ['purchase_requests', 'decided_by'], ['suggestions', 'resolved_by'], ['access_requests', 'user_id'],
      ['access_requests', 'decided_by'], ['tg_blocks', 'created_by'], ['messages', 'user_id'], ['lead_activities', 'user_id'], ['users', 'created_by']]) {
      await run(`UPDATE ${t} SET ${c} = NULL WHERE ${c} IN (${du})`);
    }
    await run(`DELETE FROM ai_messages WHERE user_id IN (${du})`);
    await run(`DELETE FROM users WHERE is_demo = 1`);
    await run(`DELETE FROM settings WHERE key IN ('demo_filled_at', 'demo_version')`);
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
