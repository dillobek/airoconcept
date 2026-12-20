// Airo Concept biznes jarayonlari — yagona manba.
// "Lid dan 70% avansgacha — to'liq sotuv jarayoni" (20 qadam), "Sotuvgacha bo'lgan jarayonlar" (11 qadam)
// va "Ishlab chiqarish jarayonlari" (13 qadam) sxemalari asosida.
// Qoida (Trello qoidasi): har bir faol kartada — mas'ul + keyingi harakat + aniq muddat.

const H = 3_600_000;
const D = 24 * H;

// ---------------------------------------------------------------- Lavozimlar (jarayondagi mas'uliyat)
export const POSITIONS = {
  head: 'Rahbar',
  sales: 'Sotuv menejeri',
  smm: 'SMM menejeri',
  project: 'Loyiha menejeri',
  measurer: 'O‘lchovchi',
  designer: 'Dizayner',
  constructor: 'Konstruktor / texnolog',
  calculator: 'Hisobchi (kalkulyator)',
  finance: 'Moliya mas’uli',
  production_head: 'Ishlab chiqarish rahbari',
  supply: 'Ta’minot mas’uli',
  cutter: 'Kesish ustasi',
  edger: 'Kromka ustasi',
  driller: 'Teshish / CNC operatori',
  facade: 'Fasad ustasi',
  assembler: 'Yig‘uvchi usta',
  packer: 'Qadoqlovchi',
  transport: 'Transport mas’uli',
  installer: 'Montaj ustasi',
};

/** Eski "lavozim" matnidan lavozim kodini taxmin qilish (mavjud xodimlar uchun) */
export function guessPosition(title = '', role = '') {
  const t = String(title).toLowerCase();
  const rules = [
    ['o‘lchov', 'measurer'], ['olchov', 'measurer'], ['zamer', 'measurer'], ['dizayn', 'designer'], ['konstrukt', 'constructor'], ['texnolog', 'constructor'],
    ['kalkul', 'calculator'], ['loyiha', 'project'], ['smm', 'smm'], ['ta’minot', 'supply'], ['taminot', 'supply'], ['snab', 'supply'],
    ['kesish', 'cutter'], ['kromka', 'edger'], ['cnc', 'driller'], ['teshish', 'driller'], ['fasad', 'facade'], ['yig‘uv', 'assembler'], ['sex', 'production_head'],
    ['ishlab chiqarish', 'production_head'], ['qadoq', 'packer'], ['haydovchi', 'transport'], ['transport', 'transport'], ['o‘rnatuv', 'installer'], ['montaj', 'installer'],
    ['buxgalter', 'finance'], ['moliya', 'finance'], ['sotuv', 'sales'], ['koordinator', 'project'], ['rahbar', 'head'],
  ];
  for (const [w, p] of rules) if (t.includes(w)) return p;
  return { owner: 'head', sales: 'sales', accountant: 'finance', coordinator: 'project' }[role] || null;
}

// ---------------------------------------------------------------- Sotuv voronkasi (lid → 70% avans)
// sla: shu bosqichda turish/keyingi harakatga maksimal vaqt (ms). steps: sxemadagi qadam raqamlari.
const DEFAULT_LEAD_STAGES = [
  {
    id: 'new', name: 'Yangi lid', phase: 1, steps: '1–2', owners: ['sales'], sla: 10 * 60_000, slaText: '10 daqiqa',
    goal: 'Tezkor aloqa o‘rnatish',
    todo: 'Lidga 10 daqiqa ichida qo‘ng‘iroq qiling. Javob bo‘lmasa — xabar yuboring.',
  },
  {
    id: 'contacted', name: 'Ehtiyoj va kvalifikatsiya', phase: 1, steps: '3–4', owners: ['sales'], sla: 48 * H, slaText: '24–48 soat',
    goal: 'Mijozni kvalifikatsiya qilish va o‘lchovga yozish',
    todo: 'Ehtiyoj, joy (hudud), muddat, byudjet va tayyorlikni aniqlang. Jarayon, materiallar va shartlarni tushuntiring.',
  },
  {
    id: 'measure', name: 'O‘lchovga yozildi', phase: 2, steps: '5–6', owners: ['sales', 'measurer'], sla: null, slaText: '1 kun oldin tasdiq',
    goal: 'O‘lchovni o‘tkazish',
    todo: 'O‘lchov sanasi, vaqti va manzili tasdiqlangan. Uchrashuvdan 1 kun oldin mijozga tasdiqlash xabari yuboriladi.',
  },
  {
    id: 'measured', name: 'O‘lchov olindi', phase: 2, steps: '7–8', owners: ['measurer', 'project'], sla: 24 * H, slaText: 'Shu kuni',
    goal: 'To‘liq texnik ma’lumot',
    todo: 'O‘lchamlar, foto/video, xona holati va mijoz istaklari CRM’ga yuklanadi va to‘liq tekshiriladi.',
  },
  {
    id: 'design', name: 'Dizayn va hisob-kitob', phase: 2, steps: '9–12', owners: ['designer', 'constructor', 'calculator'], sla: 3 * D, slaText: '1–3 ish kuni',
    goal: 'Mijoz talabiga mos dizayn va aniq narx',
    todo: 'Dizayn/eskiz, material va komplektatsiya (LDSP/MDF, fasad, furnitura), narx hisobi (4–8 soat) va tijoriy taklif (1 soat).',
  },
  {
    id: 'offer', name: 'Taklif taqdimoti', phase: 3, steps: '13', owners: ['sales', 'project'], sla: 24 * H, slaText: 'Shu kuni',
    goal: 'Tushunarli tijoriy taklif berish',
    todo: 'Dizayn, materiallar, narx va shartlarni mijozga tushuntiring. Taqdimotdan keyin follow-up jadvali avtomatik boshlanadi.',
  },
  {
    id: 'negotiation', name: 'Muzokara va follow-up', phase: 3, steps: '14–15', owners: ['sales'], sla: 14 * D, slaText: '1/3/7/14 kun',
    goal: 'E’tirozlar bilan ishlash',
    todo: '«Qimmat», «o‘ylab ko‘raman», «raqobatchi» kabi e’tirozlarga javob bering. 1, 3, 7, 14-kunlarda qayta bog‘laning.',
  },
  {
    id: 'contract', name: 'Shartnoma', phase: 4, steps: '16–17', owners: ['sales', 'project'], sla: 2 * D, slaText: '1–2 kun',
    goal: 'Shartnoma va 70% avans',
    todo: 'Narx, dizayn, muddat va shartlar bo‘yicha yakuniy kelishuv. Shartnoma imzolanadi, 70% avans 1–2 kunda olinadi.',
  },
  {
    id: 'won', name: '70% avans — sotuv', phase: 4, steps: '18–20', owners: ['sales', 'finance'], sla: null, slaText: 'Darhol',
    goal: 'Buyurtmani ishlab chiqarishga topshirish',
    todo: 'Avans tasdiqlandi — buyurtma paketi (chizma, spetsifikatsiya, to‘lov, muddat) ishlab chiqarishga topshirildi.',
  },
];
// ---------------------------------------------------------------- Kanban ustunlarini sozlash
// Rahbar ustunlarni qayta nomlashi, rang berishi, o'rnini almashtirishi, yashirishi va yangi ustun qo'shishi mumkin.
// Sozlama settings('crm_stages') da saqlanadi. Massivlar JOYIDA yangilanadi — import qilgan modullar ham yangisini ko'radi.
// «Yangi lid» doim birinchi, «Shartnoma» va «70% avans — sotuv» doim oxirida (shartnoma → buyurtma → avans mantig'i).
export const FIXED_LEAD_STAGES = ['new', 'contract', 'won'];
export const DEFAULT_LEAD_STAGE_IDS = DEFAULT_LEAD_STAGES.map((s) => s.id);
export const LEAD_STAGES = [];          // ko'rinadigan ustunlar, tartib bilan
export const LEAD_STAGE_IDS = [];
export const ACTIVE_LEAD_STAGES = [];
export const HIDDEN_LEAD_STAGES = [];   // yashirilgan standart ustunlar (qaytarish mumkin)
const CUSTOM_TEMPLATE = { phase: 2, steps: '', owners: ['sales'], sla: null, slaText: '', goal: '', todo: 'Kelishilgan ishni bajaring va keyingi harakat hamda muddatni belgilang.' };
const cleanName = (v, d) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || d;
const cleanColor = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : null);

/** cfg: { stages: [{ id, name, color, hidden }] } — tartib shu ro'yxat bo'yicha. Noto'g'ri qiymatlar e'tiborsiz qoladi. */
export function normalizeLeadStageConfig(cfg) {
  const list = Array.isArray(cfg?.stages) ? cfg.stages : [];
  const seen = new Set();
  const out = [];
  for (const s of list) {
    const id = String(s?.id || '');
    const isDef = DEFAULT_LEAD_STAGE_IDS.includes(id);
    if (!(isDef || /^c_[a-z0-9]{4,16}$/.test(id)) || seen.has(id)) continue;
    seen.add(id);
    const def = DEFAULT_LEAD_STAGES.find((x) => x.id === id);
    out.push({ id, name: cleanName(s.name, def?.name || 'Yangi bosqich'), color: cleanColor(s.color), hidden: isDef && !FIXED_LEAD_STAGES.includes(id) ? !!s.hidden : false, custom: !isDef });
  }
  for (const d of DEFAULT_LEAD_STAGES) if (!seen.has(d.id)) out.push({ id: d.id, name: d.name, color: null, hidden: false, custom: false });
  const mid = out.filter((s) => !FIXED_LEAD_STAGES.includes(s.id));
  const pick = (id) => out.find((s) => s.id === id);
  return { stages: [pick('new'), ...mid, pick('contract'), pick('won')] };
}

let CURRENT_STAGE_CFG = null;
export const leadStageConfig = () => CURRENT_STAGE_CFG;
export function applyLeadStageConfig(cfg) {
  const n = normalizeLeadStageConfig(cfg);
  CURRENT_STAGE_CFG = n;
  const vis = []; const hid = [];
  for (const s of n.stages) {
    const base = DEFAULT_LEAD_STAGES.find((x) => x.id === s.id) || { ...CUSTOM_TEMPLATE, id: s.id };
    const st = { ...base, name: s.name, color: s.color, custom: s.custom };
    (s.hidden ? hid : vis).push(st);
  }
  LEAD_STAGES.splice(0, LEAD_STAGES.length, ...vis);
  HIDDEN_LEAD_STAGES.splice(0, HIDDEN_LEAD_STAGES.length, ...hid);
  LEAD_STAGE_IDS.splice(0, LEAD_STAGE_IDS.length, ...vis.map((s) => s.id));
  ACTIVE_LEAD_STAGES.splice(0, ACTIVE_LEAD_STAGES.length, ...LEAD_STAGE_IDS.filter((s) => s !== 'won'));
  return n;
}
applyLeadStageConfig(null);
export const PHASES = { 1: 'Lid va birinchi aloqa', 2: 'O‘lchov va loyiha', 3: 'Taklif va muzokara', 4: 'Sotuv va topshirish' };
export const leadStage = (id) => LEAD_STAGES.find((s) => s.id === id) || HIDDEN_LEAD_STAGES.find((s) => s.id === id) || (id === 'lost' ? { id: 'lost', name: 'Yo‘qotilgan' } : { id, name: id });

/** Bosqichga o'tishdan oldin to'ldirilishi shart bo'lgan maydonlar */
export const NEED_LABELS = {
  region: 'hudud (manzil)', measure_at: 'o‘lchov sanasi va vaqti', measure_address: 'o‘lchov manzili',
  measure_files: 'o‘lchov fayllari / izoh', sum: 'taklif summasi',
};
// Bosqichga KIRISH uchun kerak bo'lgan maydonlar (keyingi bosqichlar oldingilarini ham talab qiladi)
const ENTER_NEEDS = { measure: ['region', 'measure_at', 'measure_address'], design: ['measure_files'], offer: ['sum'] };
export function missingFor(stageId, lead) {
  const idx = LEAD_STAGE_IDS.indexOf(stageId);
  if (idx < 0) return [];
  const need = LEAD_STAGE_IDS.slice(0, idx + 1).flatMap((id) => ENTER_NEEDS[id] || []);
  return [...new Set(need)].filter((k) => (k === 'sum' ? !(Number(lead.sum) > 0) : !String(lead[k] ?? '').trim()));
}

// ---------------------------------------------------------------- Yo'qotilgan lid sabablari
export const LOST_REASONS = {
  price: 'Narx qimmat',
  budget: 'Byudjeti yetmaydi',
  competitor: 'Boshqa kompaniyani tanladi',
  not_ready: 'Remont tayyor emas',
  timing: 'Muddat mos kelmadi',
  design: 'Dizayn yoqmadi',
  no_answer: 'Javob bermadi',
  price_only: 'Faqat narx o‘rganayotgan edi',
  region: 'Hudud tashqarisida',
  other: 'Boshqa sabab',
};

// ---------------------------------------------------------------- Real holatlar va muqobil yo'llar
export const PLAYBOOK = [
  { id: 'no_answer', when: 'Telefon ko‘tarmadi', then: '3–4 urinish + xabar → follow-up', stages: ['new', 'contacted', 'negotiation'] },
  { id: 'price_only', when: 'Faqat narx so‘raydi', then: 'Narxni ko‘rmasdan aniq bermaslik → o‘lchovga olib borish', stages: ['new', 'contacted'] },
  { id: 'not_ready', when: 'Remont tayyor emas', then: '«Keyinga qoldirildi» → 30/60/90 kundan keyin aloqa', stages: ['contacted', 'measure'] },
  { id: 'measure_skip', when: 'O‘lchovga chiqmaydi', then: 'Qayta sana kelishish → 2-marta tasdiqlash', stages: ['measure'] },
  { id: 'design_slow', when: 'Dizaynni uzoq tanlaydi', then: 'Aniq muddat qo‘yish → variantlar bilan yordam berish', stages: ['design', 'offer'] },
  { id: 'offer_silent', when: 'Taklifdan keyin javob yo‘q', then: '1/3/7/14 kun follow-up', stages: ['offer', 'negotiation'] },
  { id: 'competitor', when: 'Raqobatchi tanladi', then: 'Sababni aniqlash → keyingi loyihalarda qayta aloqa', stages: ['negotiation', 'contract'] },
];

/** Aloqa natijalari (har bir qo'ng'iroq/xabar qayd qilinadi) */
export const OUTCOMES = {
  talked: 'Gaplashildi',
  no_answer: 'Ko‘tarmadi',
  message: 'Xabar yuborildi',
  postponed: 'Keyinga qoldirildi',
  meeting: 'Uchrashuv bo‘ldi',
  note: 'Izoh',
};
export const FOLLOWUP_DAYS = [1, 3, 7, 14];
export const MAX_CALL_ATTEMPTS = 4;
export const POSTPONE_DAYS = [30, 60, 90];

// ---------------------------------------------------------------- Ishlab chiqarish (13 bosqich)
// days: odatiy davomiylik (ish kuni). gate: keyingi bosqichga o'tish sharti.
export const ORDER_STAGES = [
  { id: 'accepted', n: 1, name: 'Qabul qilish', owners: ['project', 'production_head'], days: 1, todo: 'Shartnoma, tasdiqlangan loyiha va 70% avans tekshiriladi.', gate: 'advance' },
  { id: 'drawings', n: 2, name: 'Ishchi chizmalar', owners: ['constructor'], days: 2, todo: 'O‘lchamlar, kesish, kromka, teshik va furnitura kartalari tuziladi.' },
  { id: 'planning', n: 3, name: 'Rejalashtirish', owners: ['production_head'], days: 1, todo: 'Ishlar navbati, ustalar, tayyorlash va montaj sanalari belgilanadi.' },
  { id: 'materials', n: 4, name: 'Material xaridi', owners: ['supply', 'production_head'], days: 3, todo: 'Ombor qoldig‘i, xarid, miqdor, rang va material sifati tekshiriladi.' },
  { id: 'cutting', n: 5, name: 'Kesish va belgilash', owners: ['cutter'], days: 1, todo: 'Detallar kesish kartasi bo‘yicha kesiladi va raqamlanadi.' },
  { id: 'edging', n: 6, name: 'Kromka', owners: ['edger'], days: 1, todo: 'Belgilangan qirralarga kromka yopishtiriladi va sifati tekshiriladi.' },
  { id: 'drilling', n: 7, name: 'Teshish va ishlov', owners: ['driller'], days: 1, todo: 'Petlya, biriktirgich va yo‘naltirgich joylari chizmaga mos ochiladi.' },
  { id: 'facade', n: 8, name: 'Fasad va maxsus qismlar', owners: ['facade', 'supply'], days: 3, todo: 'Fasad, oyna va stoleshnitsa loyiha bo‘yicha tayyorlanadi (korpus bilan parallel).' },
  { id: 'qc', n: 9, name: 'Sinov yig‘uvi va sifat', owners: ['assembler', 'production_head'], days: 1, todo: 'O‘lcham, komplekt, fasad va mexanizmlar tekshiriladi; nuqson tuzatiladi.', gate: 'qc' },
  { id: 'packing', n: 10, name: 'Qadoqlash', owners: ['packer', 'assembler'], days: 1, todo: 'Detallar himoyalanadi, belgilanadi va komplekt ro‘yxati tuziladi.' },
  { id: 'delivery', n: 11, name: 'Yetkazib berish', owners: ['project', 'transport'], days: 1, todo: 'Obyekt, kirish yo‘li va sana tasdiqlanib, mebel yetkaziladi.' },
  { id: 'install', n: 12, name: 'Montaj va sozlash', owners: ['installer', 'project'], days: 2, todo: 'Mebel mahkamlanadi, fasadlar va mexanizmlar sozlanadi.' },
  { id: 'handover', n: 13, name: 'Topshirish va yopish', owners: ['project', 'finance'], days: 1, todo: 'Qabul hujjati, kafolat, yo‘riqnoma va yakuniy 30% to‘lov tekshiriladi.', gate: 'final' },
  { id: 'closed', n: 14, name: 'Yopildi', owners: [], days: 0, todo: 'Loyiha yopildi.' },
];
export const ORDER_STAGE_IDS = ORDER_STAGES.map((s) => s.id);
export const orderStage = (id) => ORDER_STAGES.find((s) => s.id === id) || { id, name: id, owners: [] };
export const QC_CHECKS = { size: 'O‘lchamlar chizmaga mos', kit: 'Komplekt to‘liq', facade: 'Fasadlar nuqsonsiz', mechanisms: 'Mexanizmlar ishlaydi' };
export const ADVANCE_SHARE = 0.7;

/** Mijozga ko'rinadigan 6 qadam (ichki 13 bosqich guruhlangan) */
export const CLIENT_STEPS = [
  { name: 'Qabul qilindi', stages: ['accepted', 'drawings', 'planning'] },
  { name: 'Material', stages: ['materials'] },
  { name: 'Ishlab chiqarish', stages: ['cutting', 'edging', 'drilling', 'facade'] },
  { name: 'Sifat nazorati', stages: ['qc', 'packing'] },
  { name: 'Yetkazish va montaj', stages: ['delivery', 'install'] },
  { name: 'Topshirildi', stages: ['handover', 'closed'] },
];
export const clientStepIndex = (stage) => Math.max(0, CLIENT_STEPS.findIndex((s) => s.stages.includes(stage)));

/** Eski bosqich nomlarini yangisiga ko'chirish (mavjud bazalar uchun) */
export const LEGACY_ORDER_STAGE = { measure: 'accepted', design: 'drawings', production: 'cutting' };

/** Ish kunlari bo'yicha muddat (yakshanba dam olish), soat 18:00 */
export function addWorkDays(from, days) {
  const d = new Date(from);
  let left = Math.max(0, Math.ceil(days));
  while (left > 0) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0) left--; }
  if (days > 0) d.setHours(18, 0, 0, 0);
  return d;
}
