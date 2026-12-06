// Demo ma'lumotlarni bazaga yozish:  npm run seed
// Faqat bo'sh bazaga demo ma'lumot yozadi; mavjud ma'lumotlarni o'chirmaydi.
import bcrypt from 'bcryptjs';
import { get, run, tx, initSchema } from './index.js';
import { startOfToday, startOfMonth } from '../rules/domain.js';

const DAY = 86_400_000;
const PASSWORD = 'demo1234';

/** bugundan n kun oldin/keyin, soat h:m (mahalliy vaqt) */
const at = (dayOffset, h = 10, m = 0) => {
  const d = startOfToday(); d.setDate(d.getDate() + dayOffset); d.setHours(h, m, 0, 0); return d.toISOString();
};
/** joriy oy ichida qolishi uchun: n kun oldin, lekin oy boshidan oldin emas */
const inMonth = (daysAgo, h = 11) => {
  const d = new Date(Math.max(startOfMonth().getTime() + 9 * 3_600_000, new Date(at(-daysAgo, h)).getTime()));
  return d.toISOString();
};

async function seed() {
  await initSchema();
  if (await get('SELECT id FROM users LIMIT 1')) throw new Error('Demo seed requires an empty database');
  const hash = bcrypt.hashSync(PASSWORD, 10);

  await tx(async () => {
    // ---------- Foydalanuvchilar ----------
    const U = {};
    const user = async (key, name, role, title, initials, email, phone) => {
      U[key] = (await run(`INSERT INTO users (name, email, phone, password_hash, role, title, initials) VALUES (?,?,?,?,?,?,?)`,
        name, email, phone, email ? hash : null, role, title, initials)).id;
    };
    await user('owner', 'Anvar Karimov', 'owner', 'Rahbar', 'AK', 'ega@airoconcept.uz', '+998901000001');
    await user('sales', 'Dilshod A.', 'sales', 'Sotuv menejeri', 'DA', 'sotuv@airoconcept.uz', '+998901000002');
    await user('sales2', 'Nigora S.', 'sales', 'Sotuv menejeri', 'NS', 'sotuv2@airoconcept.uz', '+998901000003');
    await user('acc', 'Gulchehra H.', 'accountant', 'Buxgalter', 'GH', 'hisob@airoconcept.uz', '+998901000004');
    await user('coord', 'Farhod R.', 'coordinator', 'Koordinator', 'FR', 'koordinator@airoconcept.uz', '+998901000005');
    await user('bobur', 'Bobur', 'worker', 'Sex ustasi', 'BO', 'bobur', '+998901000011');
    await user('madina', 'Madina', 'worker', 'Dizayner', 'MA', null, '+998901000012');
    await user('ravshan', 'Ravshan', 'worker', 'O‘rnatuvchi usta', 'RA', null, '+998901000013');
    await user('akmal', 'Akmal', 'worker', 'O‘lchovchi', 'AK', null, '+998901000014');
    await user('sherzod', 'Sherzod', 'worker', 'Haydovchi', 'SH', null, '+998901000015');
    await user('agent', 'AI agent', 'agent', 'AI agent', 'AI', null, null);
    // ishdan ketgan xodim — faolsizlantirilgan (kira olmaydi)
    await user('old', 'Jahongir T.', 'sales', 'Sotuv menejeri', 'JT', 'jahongir', '+998901000020');
    await run('UPDATE users SET active = 0 WHERE id = ?', U.old);

    // ---------- Lidlar ----------
    const L = {};
    const lead = async (key, name, phone, item, source, temp, stage, sum, mgr, createdDaysAgo, lastContactDaysAgo) => {
      L[key] = (await run(`INSERT INTO leads (name, phone, item, source, temp, stage, sum, manager_id, created_at, updated_at, last_contact_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        name, phone, item, source, temp, stage, sum, U[mgr], at(-createdDaysAgo, 9), at(-createdDaysAgo, 9),
        lastContactDaysAgo == null ? null : at(-lastContactDaysAgo, 12))).id;
    };
    await lead('malika', 'Malika R.', '+998901234567', 'Oshxona mebeli, 3,2 m', 'Instagram', 'hot', 'new', 0, 'sales', 2, null);
    await lead('bekzod', 'Bekzod N.', '+998935551122', 'Shkaf-kupe', 'Telegram', 'cold', 'new', 0, 'sales2', 0, null);
    await lead('gulnora', 'Gulnora X.', '+998974102030', 'Dahliz mebeli', 'Facebook', 'warm', 'new', 0, 'sales2', 1, null);
    await lead('jasur', 'Jasur T.', '+998998007060', 'Yotoqxona to‘plami', 'Facebook', 'hot', 'contacted', 28_000_000, 'sales', 3, 0);
    await lead('nodira', 'Nodira S.', '+998912223344', 'Ofis stollari ×6', 'Sayt', 'warm', 'contacted', 19_000_000, 'sales2', 4, 0);
    await lead('sardor', 'Sardor K.', '+998907778899', 'Oshxona + orolcha', 'Instagram', 'warm', 'won', 41_000_000, 'sales', 30, 5);
    await lead('lola', 'Lola U.', '+998953004050', 'Mehmonxona devori', 'Telegram', 'cold', 'contacted', 22_000_000, 'sales2', 6, 1);
    await lead('aziza', 'Aziza M.', '+998946001020', 'Bolalar xonasi', 'Telegram', 'warm', 'won', 24_500_000, 'sales', 25, 2);
    await lead('rustam', 'Rustam Q.', '+998881112233', 'Garderob', 'Instagram', 'cold', 'offer', 17_000_000, 'sales2', 8, 2);
    await lead('timur', 'Timur O.', '+998905556677', 'Oshxona mebeli, 4 m', 'Tavsiya', 'warm', 'offer', 36_000_000, 'sales', 7, 1);
    await lead('shahlo', 'Shahlo B.', '+998909090807', 'Mehmonxona mebeli', 'Tavsiya', 'hot', 'contract', 33_000_000, 'sales', 10, 0);
    await lead('kamola', 'Kamola Y.', '+998937776655', 'Shkaf-kupe', 'Instagram', 'warm', 'won', 17_000_000, 'sales2', 40, 10);

    // ---------- Buyurtmalar ----------
    const O = {};
    const order = async (key, number, leadKey, client, phone, item, stage, total, paid, dueOffset) => {
      O[key] = (await run(`INSERT INTO orders (number, lead_id, client_name, client_phone, item, stage, total, paid, due_date, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        number, leadKey ? L[leadKey] : null, client, phone, item, stage, total, paid, at(dueOffset, 18), at(-20, 10))).id;
    };
    await order('o209', '№209', 'sardor', 'Sardor K.', '+998907778899', 'Oshxona + orolcha', 'cutting', 41_000_000, 28_700_000, 4);
    await order('o205', '№205', 'aziza', 'Aziza M.', '+998946001020', 'Bolalar xonasi', 'delivery', 24_500_000, 17_150_000, 1);
    await order('o198', '№198', 'kamola', 'Kamola Y.', '+998937776655', 'Shkaf-kupe', 'install', 17_000_000, 11_900_000, -2);
    await order('o196', '№196', null, 'Farrux E.', '+998977001122', 'Oshxona mebeli', 'install', 29_000_000, 20_300_000, -5);
    await order('o211', '№211', null, 'Iroda N.', '+998903332211', 'Yotoqxona shkafi', 'edging', 21_000_000, 14_700_000, 7);
    await order('o212', '№212', null, 'Bahodir S.', '+998906665544', 'Ofis qabulxonasi', 'drawings', 26_000_000, 18_200_000, 18);
    await order('o213', '№213', null, 'Zuhra A.', '+998931114455', 'Dahliz + oyna shkaf', 'accepted', 14_000_000, 4_200_000, 25);
    await order('o191', '№191', null, 'Otabek D.', '+998935550099', 'Ofis mebeli', 'closed', 38_000_000, 38_000_000, -10);

    // ---------- Kassa (tranzaksiyalar) ----------
    const t = async (date, title, method, amount, category, orderKey = null, by = 'acc') =>
      await run(`INSERT INTO transactions (date, title, method, amount, category, order_id, created_by) VALUES (?,?,?,?,?,?,?)`,
        date, title, method, amount, category, orderKey ? O[orderKey] : null, U[by]);
    const monthStart = new Date(startOfMonth().getTime() + 8 * 3_600_000).toISOString();
    await t(new Date(startOfMonth().getTime() - DAY).toISOString(), 'Oldingi oydan qoldiq', 'karta', 48_000_000, 'boshlangich');
    await t(new Date(startOfMonth().getTime() - DAY).toISOString(), 'Oldingi oydan qoldiq', 'naqd', 22_000_000, 'boshlangich');
    await t(monthStart, 'Sex ijarasi', 'karta', -9_000_000, 'ijara');
    await t(inMonth(4), 'Avans — №212 Bahodir S.', 'karta', 7_800_000, 'sotuv', 'o212');
    await t(inMonth(4), 'LDSP va kromka xaridi', 'karta', -18_400_000, 'xomashyo');
    await t(inMonth(3), 'Qoldiq — №191 Otabek D.', 'karta', 11_400_000, 'sotuv', 'o191');
    await t(inMonth(3), 'Fasad bo‘yash xizmati', 'naqd', -3_200_000, 'xizmat');
    await t(inMonth(3), 'Meta reklama', 'karta', -2_600_000, 'reklama');
    await t(inMonth(2), 'Avans — №213 Zuhra A.', 'naqd', 4_200_000, 'sotuv', 'o213');
    await t(inMonth(2), 'Ish haqi avansi (sex)', 'naqd', -8_500_000, 'ish_haqi');
    await t(inMonth(2), 'To‘lov — №205 Aziza M.', 'karta', 9_800_000, 'sotuv', 'o205');
    await t(inMonth(1), 'Furnitura (Blum)', 'karta', -6_300_000, 'xomashyo');
    await t(inMonth(1), 'To‘lov — №209 Sardor K.', 'karta', 8_200_000, 'sotuv', 'o209');
    await t(inMonth(0, 9), 'Avans — №211 Iroda N.', 'naqd', 10_500_000, 'sotuv', 'o211');

    // ---------- Ombor ----------
    const stock = async (name, unit, qty, min, max, price, supplier) =>
      await run(`INSERT INTO stock_items (name, unit, qty, min_qty, max_qty, unit_price, supplier) VALUES (?,?,?,?,?,?,?)`, name, unit, qty, min, max, price, supplier);
    await stock('LDSP oq, 16 mm', 'list', 12, 25, 52, 310_000, 'Mebel Plyus');
    await stock('MDF bo‘yoqli fasad', 'm²', 34, 30, 90, 420_000, 'Fasad Servis');
    await stock('Blum petlya', 'dona', 120, 100, 260, 38_000, 'Blum Uzbekistan');
    await stock('Kromka 2 mm', 'm', 640, 200, 900, 2_500, 'Mebel Plyus');
    await stock('Tortma yo‘naltiruvchi', 'juft', 46, 20, 80, 95_000, 'Blum Uzbekistan');

    // ---------- Vazifalar ----------
    const task = async (title, orderKey, who, due, hours, done) =>
      await run(`INSERT INTO tasks (title, order_id, assignee_id, due_at, hours, done, done_at, created_by) VALUES (?,?,?,?,?,?,?,?)`,
        title, orderKey ? O[orderKey] : null, U[who], due, hours, done ? 1 : 0, done ? due : null, U.coord);
    await task('O‘lchov olish — Jasur T., Yunusobod 14-kv.', null, 'akmal', at(0, 10), 2, true);
    await task('3D loyiha tayyorlash — Shahlo B.', null, 'madina', at(0, 12), 4, true);
    await task('Korpus qismlarini kesish', 'o209', 'bobur', at(-1, 18), 6, false);
    await task('Yetkazish va yuk tushirish', 'o205', 'sherzod', at(0, 16), 3, false);
    await task('O‘rnatish va fotohisobot', 'o198', 'ravshan', at(0, 18), 5, false);
    await task('Qoldiq to‘lovni eslatish', 'o198', 'sales', at(-2, 17), 1, false);
    await task('Fasadlarni bo‘yashga berish', 'o211', 'bobur', at(0, 15), 2, false);
    await task('Loyihani mijoz bilan kelishish', 'o212', 'madina', at(1, 11), 2, false);
    await task('O‘lchov olish — Zuhra A.', 'o213', 'akmal', at(1, 10), 2, false);
    await task('Furnitura yig‘ish', 'o211', 'ravshan', at(1, 14), 4, false);

    // ---------- Sozlamalar ----------
    await run(`INSERT INTO settings (key, value) VALUES ('month_plan', '250000000'), ('company', 'Airoconcept')`);
    await run(`INSERT INTO audit_log (actor_name, action, details) VALUES ('tizim', 'seed', 'Demo ma’lumotlar yuklandi')`);
  });
}

await seed();
await (await import('../modules/crm/sales.js')).migrateProcess();

// Agent birinchi ko'rikni qiladi (tavsiyalar va xarid so'rovlari bazaga yoziladi)
const { scan } = await import('../modules/ai/brain.js');
const n = await scan();

const { fillDemo } = await import('./demo-fill.js');
const hist = await fillDemo();
console.log(`✔ 6 oylik tarix qo‘shildi: ${hist.leads} lid, ${hist.orders} buyurtma, ${hist.transactions} kassa yozuvi`);
console.log(`✔ Demo ma'lumotlar bazaga yozildi. Agent ${n} ta tavsiya/so‘rov yaratdi.`);
console.log('  Kirish (parol hammasida: demo1234):');
console.log('   ega@airoconcept.uz          — Rahbar (hamma panellar)');
console.log('   sotuv@airoconcept.uz        — Sotuv menejeri (CRM)');
console.log('   hisob@airoconcept.uz        — Buxgalter (ERP)');
console.log('   koordinator@airoconcept.uz  — Koordinator');
console.log('   bobur                       — Ishchi (Mening vazifalarim)');
process.exit(0);
