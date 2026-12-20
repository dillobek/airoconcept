// RAHBAR BOTI — xodimlar/mijozlar botidan alohida, o'z tokeni bilan (Sozlamalar → Rahbar boti).
// Faqat rahbar va super adminlar foydalanadi. Backend ichida ishlaydi va funksiyalarni to'g'ridan-to'g'ri chaqiradi.
// Bo'limlar: AI (ssenariy, video montaj, g'oyalar, hisobotlar, suhbat), tasdiqlashlar, xodimlar, sozlamalar,
// ogohlantirishlar, super adminlar. Tasdiqlash so'rovlari va o'zgarishlar ogohlantirish bo'lib keladi (notify.js).
import { Bot, Keyboard, InlineKeyboard } from 'grammy';
import * as S from './service.js';
import { ROLES, PERMISSIONS, userPerms } from '../../core/auth.js';
import { audit } from '../../core/events.js';
import { bossGenerate, chat as aiChat, opusMode } from '../ai/ai.js';
import { codexLoggedIn } from '../ai/codex-sub.js';
import { enqueueMontage, enqueueTalk, enqueueMotion, enqueueAiVideo, enqueueStory, ffmpegReady, musicAction, awaitingOwnMusic, musicOwnFile } from '../ai/video.js';
import { ttsReady } from '../ai/tts.js';
import { videoGenReady } from '../ai/video-gen.js';
import { blockInfo, untilText } from './connections.js';
import { mln } from '../../rules/domain.js';
import { get } from '../../db/index.js';
import { bossRequestCard } from './notify.js';

export const BOSS_COMMANDS = [
  { command: 'start', description: 'Menyu' },
  { command: 'tasdiq', description: 'Tasdiq kutayotganlar' },
  { command: 'xodimlar', description: 'Xodimlarni boshqarish' },
  { command: 'sozlamalar', description: 'Tizim sozlamalari' },
  { command: 'bekor', description: 'Joriy amalni bekor qilish' },
];

const B = {
  scenario: '🎬 Ssenariy', video: '🎥 Video yasash', ideas: '💡 G‘oyalar', report: '📊 Umumiy hisobot', meta: '📈 Meta hisobot',
  chat: '🤖 AI bilan suhbat', approvals: '📥 Tasdiqlashlar', staff: '👥 Xodimlar', settings: '⚙️ Sozlamalar', notify: '🔔 Ogohlantirishlar',
  supers: '👑 Super adminlar',
};
const ALL_BTNS = Object.values(B);

const menu = () => new Keyboard()
  .text(B.scenario).text(B.video).row()
  .text(B.ideas).text(B.report).row()
  .text(B.meta).text(B.chat).row()
  .text(B.approvals).text(B.staff).row()
  .text(B.settings).text(B.notify).row()
  .text(B.supers)
  .resized().persistent();

export function createBossBot({ token, apiRoot }) {
  const bot = new Bot(token, apiRoot && apiRoot !== 'https://api.telegram.org' ? { client: { apiRoot } } : undefined);

  // ---- dialog holati (chat bo'yicha) ----
  const dialogs = new Map();
  const ttl = (d) => (['aichat', 'video'].includes(d.step) ? 30 : 10) * 60_000;
  const getDialog = (id) => { const d = dialogs.get(id); if (d && Date.now() - d.ts > ttl(d)) { dialogs.delete(id); return null; } return d || null; };
  const setDialog = (id, d) => dialogs.set(id, { ...d, ts: Date.now() });

  // Faqat shaxsiy chat; har bir yangilanishda kimligini tekshiramiz (huquq olib qo'yilsa darhol ishlamaydi)
  bot.use(async (ctx, next) => {
    if (ctx.chat?.type !== 'private' || !ctx.from) return;
    // Rahbar qo'lda bloklagan bo'lsa — hech narsa ishlamaydi (Dashboard → Rahbar boti ulanishlari)
    const blk = await blockInfo(ctx.from.id);
    if (blk.blocked && blk.manual) {
      const msg = `⛔ Rahbar botidan foydalanish bloklangan (${untilText(blk.until)}).`;
      return ctx.callbackQuery ? ctx.answerCallbackQuery({ text: msg, show_alert: true }) : ctx.reply(msg);
    }
    ctx.boss = await S.bossByTg(ctx.from.id);
    if (ctx.boss) return next();
    if (/^\/start\b/.test(ctx.message?.text || '')) return next();
    if (ctx.callbackQuery) return ctx.answerCallbackQuery({ text: 'Ruxsat yo‘q. /start bosib so‘rov yuboring.', show_alert: true });
    return ctx.reply('⛔ Bu bot faqat rahbar va super adminlar uchun.\n/start bosing — rahbarga kirish so‘rovi yuboriladi.');
  });

  // ================================================================ Kirish (login-parolsiz: Telegram ID + rahbar ruxsati)
  bot.command('start', async (ctx) => {
    dialogs.delete(ctx.chat.id);
    if (!ctx.boss) {
      const r = await S.requestBossAccess(ctx.from).catch((e) => { console.error('[boss-bot] so‘rov:', e.message); return null; });
      if (!r) return ctx.reply('⚠️ So‘rovni yuborib bo‘lmadi, birozdan keyin qayta urinib ko‘ring.');
      if (r.status === 'rejected') return ctx.reply(`❌ So‘rovingiz rad etilgan. Qayta so‘rov: ${untilText(r.until)}${r.until ? ' kuting' : ' — rahbar blokdan chiqarmaguncha'}.`);
      return ctx.reply(r.isNew
        ? '👋 Airoconcept — rahbar boti.\n\n📨 Kirish so‘rovingiz rahbarga yuborildi. Ruxsat berilgach shu yerga xabar keladi.'
        : '⏳ So‘rovingiz rahbar ko‘rib chiqishini kutmoqda. Ruxsat berilgach xabar keladi.');
    }
    await ctx.reply(`Assalomu alaykum, ${ctx.boss.name}! 👋\n\nBu — rahbar boti. Bu yerdan:\n• AI bilan ssenariy, video montaj, g‘oyalar va hisobotlar;\n• tasdiqlashlar (xarid, agent tavsiyalari, yangi xodimlar);\n• xodimlar, ruxsatlar va sozlamalarni o‘zgartirish;\n• tizimdagi o‘zgarishlar haqida ogohlantirishlar.\n\nPastdagi menyudan tanlang.`, { reply_markup: menu() });
  });

  bot.command('bekor', async (ctx) => { dialogs.delete(ctx.chat.id); await ctx.reply('Bekor qilindi.', ctx.boss ? { reply_markup: menu() } : undefined); });

  // ================================================================ Yordamchilar
  async function replyLong(ctx, text, extra) {
    const parts = [];
    let rest = String(text || '');
    while (rest.length > 3900) {
      let cut = rest.lastIndexOf('\n', 3900);
      if (cut < 1000) cut = 3900;
      parts.push(rest.slice(0, cut));
      rest = rest.slice(cut).replace(/^\n+/, '');
    }
    if (rest) parts.push(rest);
    for (let i = 0; i < parts.length; i++) await ctx.reply(parts[i], i === parts.length - 1 ? extra : undefined);
  }

  // AI ishi bir necha daqiqa olishi mumkin — fonda bajariladi, bot boshqa xabarlarga javob beraveradi
  const busy = new Set();
  function background(ctx, waitText, job) {
    const chatId = ctx.chat.id;
    if (busy.has(chatId)) return ctx.reply('⏳ Oldingi so‘rov hali tayyorlanmoqda, biroz kuting.');
    busy.add(chatId);
    const typing = setInterval(() => ctx.api.sendChatAction(chatId, 'typing').catch(() => {}), 4500);
    ctx.api.sendChatAction(chatId, 'typing').catch(() => {});
    void (async () => {
      try { if (waitText) await ctx.reply(waitText); await job(); } catch (e) { await ctx.reply(`❌ ${e.message}`).catch(() => {}); } finally { clearInterval(typing); busy.delete(chatId); }
    })();
  }

  const safe = (fn) => async (ctx) => {
    try { await fn(ctx); } catch (e) {
      if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: e.message.slice(0, 190), show_alert: true }).catch(() => {});
      else await ctx.reply(`❌ ${e.message}`);
    }
  };
  const answer = (ctx, text) => ctx.answerCallbackQuery(text ? { text } : undefined).catch(() => {});
  const edit = (ctx, text, reply_markup, parse_mode) => ctx.editMessageText(text, { ...(reply_markup ? { reply_markup } : {}), ...(parse_mode ? { parse_mode } : {}) }).catch(() => {});

  // ================================================================ AI bo'limlari (Claude Opus 5.5)
  const WAIT = { scenario: '🎬 Claude Opus 5.5 ssenariy yozmoqda…', ideas: '💡 G‘oyalar tayyorlanmoqda…', report: '📊 Umumiy hisobot tayyorlanmoqda…', meta: '📈 Meta ma’lumotlari yig‘ilmoqda…' };
  function runAi(ctx, kind, topic = '') {
    const boss = ctx.boss;
    return background(ctx, WAIT[kind], async () => {
      const text = await bossGenerate(kind, topic);
      audit(boss, 'ai.bot', 'ai', null, `${kind} (rahbar boti)`);
      await replyLong(ctx, text, ['scenario', 'ideas'].includes(kind) ? { reply_markup: new InlineKeyboard().text('🔁 Yana', `ai:${kind}`) } : undefined);
    });
  }
  async function askTopic(ctx, kind) {
    setDialog(ctx.chat.id, { step: 'topic', kind });
    if (kind === 'ideas') {
      return ctx.reply('💡 Qaysi yo‘nalishda g‘oya kerak? Mavzuni yozing («Instagram kontent», «sotuvni oshirish»…) yoki umumiy g‘oyalar uchun tugmani bosing.',
        { reply_markup: new InlineKeyboard().text('⚡ Umumiy g‘oyalar', 'ai:ideas-now') });
    }
    return ctx.reply('🎬 Qaysi mavzuda video ssenariy kerak?\nMasalan: «Oq rangli zamonaviy oshxona — oldin/keyin», «Shkaf-kupe ichki tartibi».\n\nBekor qilish: /bekor');
  }
  bot.hears(B.scenario, (ctx) => askTopic(ctx, 'scenario'));
  bot.hears(B.ideas, (ctx) => askTopic(ctx, 'ideas'));
  bot.hears(B.report, (ctx) => { dialogs.delete(ctx.chat.id); return runAi(ctx, 'report'); });
  bot.hears(B.meta, (ctx) => { dialogs.delete(ctx.chat.id); return runAi(ctx, 'meta'); });
  bot.callbackQuery(/^ai:(scenario|ideas|ideas-now)$/, async (ctx) => {
    await answer(ctx);
    if (ctx.match[1] === 'ideas-now') { dialogs.delete(ctx.chat.id); await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {}); return runAi(ctx, 'ideas'); }
    return askTopic(ctx, ctx.match[1]);
  });

  // ---- AI suhbat: agent taklif qilgan amallar tasdiqlash tugmasi bilan chiqadi ----
  bot.hears(B.chat, async (ctx) => {
    setDialog(ctx.chat.id, { step: 'aichat' });
    await ctx.reply('🤖 AI agent bilan suhbat yoqildi. Savol yoki topshiriq yozing:\n«Bugun biznes qanday?», «Kim kechikmoqda?», «Dilshodga ertaga o‘lchov vazifasini ber».\n\nAgent tizimdagi o‘zgarishni taklif qiladi — siz «✅» bilan tasdiqlaysiz.\nYakunlash: /bekor');
  });
  function runChat(ctx, text) {
    const boss = ctx.boss;
    return background(ctx, null, async () => {
      const r = await aiChat(boss, text);
      await replyLong(ctx, r.reply);
      for (const p of r.proposals.filter((x) => x.status === 'pending')) {
        await ctx.reply(`📝 ${p.text}`, { reply_markup: new InlineKeyboard().text(`✅ ${p.action_label || 'Tasdiqlash'}`, `ap:sug:${p.id}:ok`).text('✖️ Bekor', `ap:sug:${p.id}:no`) });
      }
    });
  }

  // ---- Video montaj ----
  const MAX_CLIPS = 10, MAX_CLIP_MB = 20;
  const MAX_PHOTOS = 12;
  const VOICE_LABEL = { none: '🎙 Diktor: yo‘q', female: '🎙 Diktor: Madina (ayol)', male: '🎙 Diktor: Sardor (erkak)' };
  const VOICE_NEXT = { none: 'female', female: 'male', male: 'none' };
  const vidKb = (mode = 'clips', voice = 'none') => {
    const k = new InlineKeyboard();
    if (mode === 'clips' || mode === 'motion' || isStory(mode)) k.text(VOICE_LABEL[voice] || VOICE_LABEL.none, 'vid:voice').row();
    return k.text(mode === 'clips' || mode === 'talk' ? '✅ Montaj qilish' : '✅ Video yasash', 'vid:go').text('✖️ Bekor', 'vid:cancel');
  };
  const isStory = (m) => m === 'story' || m === 'storyanim';
  const MODE_INFO = {
    storyanim: `🎬 Animatsion hikoya — kadrlar harakatlanadi, diktor hikoya qilib beradi\n\n1️⃣ Mavzu yoki diktor matnini yozing — masalan: «Shkafimizning 5 ta sirli funksiyasi» yoki «Oshxona qanday ishlaydi».\n2️⃣ Rasm — ixtiyoriy (yuborsangiz uslubi shunga moslanadi).\n3️⃣ 🎵 Fon musiqasi — ixtiyoriy.\n4️⃣ «🎙 Diktor» — Madina yoki Sardor.\n5️⃣ «✅ Video yasash» ni bosing.\n\nNatija: kadrlarni OpenAI chizadi va ular harakatlanadi — shkaf eshiklari ochiladi, tortmalar chiqadi, kiyim lifti tushadi, ichki yoritish yonadi. Hikoyani GPT Astra yozadi, diktor o‘qiydi, so‘zma-so‘z subtitr, logotip va chaqiriq. Google «AI video» kaliti ulangan bo‘lsa — harakatlar haqiqiy AI video bo‘ladi; aks holda «yopiq → ochiq» kalit kadrlar orasida silliq animatsiya.`,
    story: `🎞 Hikoya Reels — diktor + so‘zma-so‘z subtitr (namuna uslubi)\n\n1️⃣ Rasm/video — ixtiyoriy: yubormasangiz, kadrlarni o‘zim yarataman (OpenAI rasm generatori); yuborsangiz — sizning mebelingiz ishlatiladi, yetmaganini yarataman.\n2️⃣ Mavzu yoki tayyor diktor matnini yozing — masalan: «Mebel sifatini 3 soniyada qanday bilish mumkin», yoki o‘z matningizni to‘liq yozing.\n3️⃣ 🎵 Fon musiqasi (mp3) — ixtiyoriy, aks holda sokin premium musiqa namunalarini yuboraman.\n4️⃣ «🎙 Diktor» — Madina yoki Sardor ovozi.\n5️⃣ «✅ Video yasash» ni bosing.\n\nNatija: boshida muqova (sarlavha + sariq plashka), har gapga yangi kadr sekin yaqinlashish bilan, markazda katta serif subtitr — so‘zlar diktor aytgan sari chiqadi, aytilayotgan so‘z oltin rangda yonadi, burchakda logotip, oxirida logotip yorishib paydo bo‘ladi va chaqiriq. Muqova alohida rasm qilib ham yuboriladi.`,
    clips: `✂️ Gapirmasdan olingan kliplardan premium montaj (GPT Astra)\n\n1️⃣ Kliplarni yuboring — ${MAX_CLIPS} tagacha, har biri ${MAX_CLIP_MB} MB gacha (ishlab chiqarish, mahsulot, interyer).\n2️⃣ 🎵 Fon musiqasi (mp3) — ixtiyoriy: yubormasangiz, mos musiqa namunalarini yuboraman — eshitib tanlaysiz, kesishlar shu musiqa ritmiga moslanadi.\n3️⃣ Ko‘rsatma yozing («Ishlab chiqarish tarixi kabi obzor») — bir necha xabar bo‘lsa ham hammasi saqlanadi.\n4️⃣ Xohlasangiz «🎙 Diktor» tugmasi bilan o‘zbekcha diktor ovozini yoqing.\n5️⃣ «✅ Montaj qilish» ni bosing.\n\nClaude har sahnani ko‘rib eng yaxshi kadrlarni tanlaydi va jarayon tartibida joylaydi. Titroq kadrlar barqarorlashtiriladi, brend rangi beriladi, animatsiyali intro va chaqiriq kartochkasi qo‘shiladi.`,
    talk: `🗣 Gapirib olingan video (GPT Astra)\n\n1️⃣ Gapirayotgan videoni yuboring (usta, menejer, mijoz fikri) — ${MAX_CLIPS} tagacha, har biri ${MAX_CLIP_MB} MB gacha.\n2️⃣ Xohlasangiz qo‘shimcha kadrlar (mahsulot, jarayon) ham yuboring — gap mavzusiga mos joylarga qo‘yiladi.\n3️⃣ 🎵 Fon musiqasi (mp3) — ixtiyoriy, aks holda namunalar yuboraman.\n4️⃣ Ko‘rsatma yozing («30 soniyalik, oshxona afzalliklari haqida»).\n5️⃣ «✅ Montaj qilish» ni bosing.\n\nNutq so‘zma-so‘z o‘qiladi: pauzalar, «ee»lar va qayta aytilgan joylar kesiladi, ovoz shovqindan tozalanadi, karaoke-subtitr va chaqiriq kartochkasi qo‘yiladi.`,
    motion: `✨ Animatsion video (Claude Opus 5.5 animatsiyani o‘zi yozadi)\n\n1️⃣ Ssenariy yoki ko‘rsatma yozing — masalan: «Oshxona buyurtma qilish 4 qadamda: o‘lchov, dizayn, ishlab chiqarish, o‘rnatish. 3 yil kafolat. Premium uslub, 25 soniya».\n2️⃣ Rasmlar — ixtiyoriy (${MAX_PHOTOS} tagacha): yuborsangiz, sizning mebelingiz ko‘rinadi; yubormasangiz, Claude videoni harakatlanuvchi matn va grafik illyustratsiyalar bilan chizadi.\n3️⃣ 🎵 Fon musiqasi (mp3) — ixtiyoriy, aks holda namunalar yuboraman.\n4️⃣ Xohlasangiz «🎙 Diktor» ni yoqing.\n5️⃣ «✅ Video yasash» ni bosing.\n\nClaude har bir sahnani o‘zi chizadi: harakatlanuvchi sarlavhalar, chiziladigan illyustratsiyalar, parallaks, detal kartochkalari, afzalliklar va chaqiriq. Bepul — Gemini ishlatilmaydi.`,
    ai: `🤖 AI video generatsiya (GPT Astra + Gemini Omni)\n\n1️⃣ Nima kerakligini yozing («Oq zamonaviy oshxona, ertalabki quyosh nuri, kamera sekin yaqinlashadi»).\n2️⃣ Xohlasangiz mahsulot rasmlarini yuboring — AI aynan shu mebelni jonlantiradi.\n3️⃣ 🎵 Fon musiqasi (mp3) — ixtiyoriy: yubormasangiz, video tayyorlangach mos musiqa namunalarini yuboraman — eshitib tanlaysiz.\n4️⃣ «✅ Video yasash» ni bosing.\n\nClaude ssenariy va promptlarni yozadi, Gemini Omni ${3} tagacha kadrni yaratadi (har kadr pullik, bir necha daqiqa oladi).`,
  };
  bot.hears(B.video, async (ctx) => {
    dialogs.delete(ctx.chat.id);
    const kb = new InlineKeyboard()
      .text('🎞 Hikoya Reels — diktor + subtitr', 'vmode:story').row()
      .text('🎬 Animatsion hikoya — harakatli kadrlar', 'vmode:storyanim').row()
      .text('✂️ Kliplardan montaj (gapirmasdan)', 'vmode:clips').row()
      .text('🗣 Gapirib olingan video', 'vmode:talk').row()
      .text('✨ Animatsion video — Claude', 'vmode:motion');
    // Gemini (pullik) rejimi faqat kalit ulangan bo'lsa ko'rinadi — asosiy animatsiyani Claude o'zi yozadi
    if (await videoGenReady().catch(() => false)) kb.row().text('🤖 AI video — Gemini (pullik)', 'vmode:ai');
    await ctx.reply('🎥 Qanday video kerak?', { reply_markup: kb });
  });
  // Diktor: yo'q → Madina (ayol) → Sardor (erkak) → yo'q
  bot.callbackQuery('vid:voice', safe(async (ctx) => {
    const d = getDialog(ctx.chat.id);
    if (d?.step !== 'video') return answer(ctx, 'Video oynasi yopilgan');
    let next = VOICE_NEXT[d.voice || 'none'];
    if (isStory(d.mode) && next === 'none') next = 'female'; // hikoya diktorsiz bo'lmaydi
    if (next !== 'none' && !(await ttsReady())) return answer(ctx, 'Diktor o‘rnatilmagan: serverda deploy/install-video-tools.sh ni ishga tushiring');
    d.voice = next; d.ts = Date.now();
    await answer(ctx, VOICE_LABEL[next]);
    await ctx.editMessageReplyMarkup({ reply_markup: vidKb(d.mode, d.voice) }).catch(() => {});
  }));
  bot.callbackQuery(/^vmode:(storyanim|story|clips|talk|motion|ai)$/, safe(async (ctx) => {
    await answer(ctx);
    const mode = ctx.match[1];
    if (mode === 'ai' && !(await videoGenReady())) {
      return edit(ctx, '🤖 «AI video — Gemini» ulanmagan (bu pullik, ixtiyoriy rejim).\n\nAnimatsiya uchun «🎥 Video yasash» → «✨ Animatsion video — Claude» ni tanlang: uni Claude o‘zi yozadi, bepul.');
    }
    if (isStory(mode) && !(await ttsReady())) {
      return edit(ctx, '🎞 Hikoya Reels uchun diktor kerak — serverda: sudo bash /opt/airoconcept/deploy/install-video-tools.sh');
    }
    const voice = isStory(mode) ? 'female' : 'none';
    setDialog(ctx.chat.id, { step: 'video', mode, clips: [], photos: [], topic: '', voice });
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    await ctx.reply(MODE_INFO[mode], { reply_markup: vidKb(mode, voice) });
  }));
  // Musiqa tanlovi: tayyor videoga namunalardan birini tanlash / boshqa variantlar / o'z musiqasi / musiqasiz
  bot.callbackQuery(/^mus:([0-9a-f]{8}):(pick|more|own|none|change|done)(?::(\d+))?$/, safe(async (ctx) => {
    const text = await musicAction(ctx.chat.id, ctx.match[1], ctx.match[2], ctx.match[3]);
    await answer(ctx, text);
  }));
  bot.on(['message:audio', 'message:voice', 'message:document'], async (ctx, next) => {
    const m = ctx.message;
    const a = m.audio || m.voice || (m.document?.mime_type?.startsWith('audio/') ? m.document : null);
    if (!a || getDialog(ctx.chat.id)?.step === 'video' || !awaitingOwnMusic(ctx.chat.id)) return next();
    if (a.file_size && a.file_size > MAX_CLIP_MB * 1024 * 1024) return ctx.reply(`❗ Audio ${MAX_CLIP_MB} MB dan katta.`);
    try {
      await ctx.reply(`🎵 ${await musicOwnFile(ctx.chat.id, a.file_id, a.title || a.file_name || '')}`);
    } catch (e) { await ctx.reply(`❗ ${e.message}`); }
  });
  bot.on(['message:video', 'message:document', 'message:animation', 'message:audio', 'message:voice', 'message:photo'], async (ctx, next) => {
    const d = getDialog(ctx.chat.id);
    if (d?.step !== 'video') return next();
    const m = ctx.message;
    if (m.caption) d.topic = [d.topic, m.caption].filter(Boolean).join('\n').slice(0, 3000);
    // Rasm (motion va AI rejimlarida)
    const photo = m.photo?.length ? m.photo[m.photo.length - 1] : (m.document?.mime_type?.startsWith('image/') ? m.document : null);
    const isClips = d.mode === 'clips' || d.mode === 'talk';
    if (photo) {
      if (isClips) return ctx.reply('❗ Bu rejimda video klip kerak. Rasmlar uchun «🎥 Video yasash» → «✨ Rasmlardan motion video» ni tanlang.');
      if (d.photos.length >= MAX_PHOTOS) return ctx.reply(`❗ Ko‘pi bilan ${MAX_PHOTOS} ta rasm.`);
      d.photos.push({ fileId: photo.file_id }); d.ts = Date.now();
      return ctx.reply(`🖼 ${d.photos.length}-rasm qabul qilindi.`, { reply_markup: vidKb(d.mode, d.voice) });
    }
    // Fon musiqasi
    const a = m.audio || m.voice || (m.document?.mime_type?.startsWith('audio/') ? m.document : null);
    if (a) {
      if (a.file_size && a.file_size > MAX_CLIP_MB * 1024 * 1024) return ctx.reply(`❗ Audio ${MAX_CLIP_MB} MB dan katta.`);
      d.music = { fileId: a.file_id }; d.ts = Date.now();
      return ctx.reply(`🎵 Fon musiqasi qabul qilindi${a.title ? `: ${a.title}` : ''}.`, { reply_markup: vidKb(d.mode, d.voice) });
    }
    const v = m.video || m.animation || (m.document?.mime_type?.startsWith('video/') ? m.document : null);
    if (!v) return ctx.reply('❗ Bu fayl turi qabul qilinmaydi. Video, rasm yoki musiqa (audio) yuboring.');
    if (!isClips && !isStory(d.mode)) return ctx.reply('❗ Bu rejimda rasm kerak. Kliplar uchun «🎥 Video yasash» → «✂️ Kliplardan montaj» ni tanlang.');
    if (v.file_size && v.file_size > MAX_CLIP_MB * 1024 * 1024) return ctx.reply(`❗ Klip ${MAX_CLIP_MB} MB dan katta — Telegram botga bunday faylni bermaydi. Qisqartirib yuboring.`);
    if (d.clips.length >= MAX_CLIPS) return ctx.reply(`❗ Ko‘pi bilan ${MAX_CLIPS} ta klip. «✅ Montaj qilish» ni bosing.`);
    d.clips.push({ fileId: v.file_id }); d.ts = Date.now();
    await ctx.reply(`✅ ${d.clips.length}-klip qabul qilindi${v.duration ? ` (${v.duration} s)` : ''}.`, { reply_markup: vidKb(d.mode, d.voice) });
  });
  bot.callbackQuery(/^vid:(go|cancel)$/, safe(async (ctx) => {
    await answer(ctx);
    const d = getDialog(ctx.chat.id);
    if (ctx.match[1] === 'cancel') { if (d?.step === 'video') dialogs.delete(ctx.chat.id); return edit(ctx, 'Video yasash bekor qilindi.'); }
    if (d?.step !== 'video') return ctx.reply('Video oynasi yopilgan. Qaytadan «🎥 Video yasash» ni bosing.');
    const mode = d.mode || 'clips';
    if ((mode === 'clips' || mode === 'talk') && !d.clips.length) return ctx.reply('❗ Avval kamida bitta video klip yuboring.');
    if (mode === 'motion' && !d.photos.length && !d.topic) return ctx.reply('❗ Ssenariy yoki ko‘rsatma yozing (rasm ixtiyoriy).');
    if (mode === 'ai' && !d.photos.length && !d.topic) return ctx.reply('❗ Avval qanday video kerakligini yozing (yoki rasm yuboring).');
    if (isStory(mode) && !d.clips.length && !d.photos.length && !d.topic) return ctx.reply('❗ Mavzu yoki diktor matnini yozing — kadrlarni o‘zim yarataman (rasm ixtiyoriy).');
    if (!(await opusMode()) && !codexLoggedIn()) throw S.err('AI ulanmagan: Adminka → Sozlamalar → AI ulanishlarida «Codex obuna» (ChatGPT Plus) yoki Claude ni ulang');
    if (!(await ffmpegReady())) throw S.err('Serverda ffmpeg o‘rnatilmagan (apt install ffmpeg fonts-dejavu-core)');
    if (mode === 'ai' && !(await videoGenReady())) throw S.err('AI video kaliti ulanmagan: Adminka → Sozlamalar → AI ulanishlari → «AI video»');
    const voice = d.voice && d.voice !== 'none' ? d.voice : null;
    const args = { chatId: ctx.chat.id, topic: d.topic, music: d.music || null };
    const { position } = isStory(mode) ? enqueueStory({ ...args, clips: d.clips, photos: d.photos, voice, animated: mode === 'storyanim' })
      : mode === 'motion' ? enqueueMotion({ ...args, photos: d.photos, voice })
      : mode === 'ai' ? enqueueAiVideo({ ...args, photos: d.photos })
        : mode === 'talk' ? enqueueTalk({ ...args, clips: d.clips })
          : enqueueMontage({ ...args, clips: d.clips, voice });
    const what = isStory(mode) ? `${mode === 'storyanim' ? 'animatsion hikoya' : 'hikoya Reels'}, ${d.photos.length} ta rasm, ${d.clips.length} ta video` : mode === 'motion' ? `motion video, ${d.photos.length} ta rasm` : mode === 'ai' ? `AI video, ${d.photos.length} ta rasm`
      : mode === 'talk' ? `gapirilgan video, ${d.clips.length} ta klip` : `${d.clips.length} ta klip`;
    audit(ctx.boss, 'ai.video', 'ai', null, `${what}${voice ? ', diktor' : ''} (rahbar boti)`);
    dialogs.delete(ctx.chat.id);
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    const label = mode === 'storyanim' ? 'Animatsion hikoya' : isStory(mode) ? 'Hikoya Reels' : mode === 'ai' ? 'AI video yaratish' : mode === 'motion' ? 'Animatsion video' : mode === 'talk' ? 'Gapirilgan video montaji' : 'Montaj';
    await ctx.reply(`🎬 ${label} boshlandi${position > 1 ? ` (navbatda ${position}-o‘rin)` : ''}. ${mode === 'ai' || mode === 'talk' ? 'Bu 5–15 daqiqa olishi mumkin' : 'Bir necha daqiqada'} — tayyor video shu yerga keladi.`);
  }));

  // ================================================================ Tasdiqlashlar
  async function showApprovals(ctx) {
    dialogs.delete(ctx.chat.id);
    const { purchases, suggestions, requests } = await S.pendingApprovals();
    if (!purchases.length && !suggestions.length && !requests.length) return ctx.reply('✅ Tasdiq kutayotgan narsa yo‘q.');
    await ctx.reply(`📥 Tasdiq kutmoqda: ${purchases.length} ta xarid, ${requests.length} ta kirish so‘rovi, ${suggestions.length} ta agent tavsiyasi.`);
    for (const p of purchases) {
      await ctx.reply(`🧾 Xarid: ${p.title}\n${p.text || ''}\n💰 ${mln(p.sum)} so‘m`, { reply_markup: new InlineKeyboard().text('✅ Tasdiqlash', `ap:pur:${p.id}:ok`).text('✖️ Rad etish', `ap:pur:${p.id}:no`) });
    }
    for (const r of requests) {
      if (r.kind === 'boss') {
        if (ctx.boss.role !== 'owner') continue;
        const c = bossRequestCard(r);
        await ctx.reply(c.text, { parse_mode: 'HTML', reply_markup: { inline_keyboard: c.rows } });
        continue;
      }
      const k = new InlineKeyboard();
      Object.entries(ROLES).filter(([x]) => x !== 'owner').forEach(([x, v], i) => { k.text(`➕ ${v}`, `ap:acc:${r.id}:${x}`); if (i % 2) k.row(); });
      k.row().text('✖️ Rad etish', `ap:acc:${r.id}:no`);
      await ctx.reply(`🔔 Kirish so‘rovi: ${[r.first_name, r.last_name].filter(Boolean).join(' ') || 'Noma’lum'}${r.username ? ` (@${r.username})` : ''}${r.phone ? `\n📱 ${r.phone}` : ''}\nRolni tanlang:`, { reply_markup: k });
    }
    for (const s of suggestions.slice(0, 10)) {
      await ctx.reply(`🤖 ${s.kind || 'Tavsiya'}\n${s.text}`, { reply_markup: new InlineKeyboard().text(`✅ ${s.action_label || 'Bajarish'}`, `ap:sug:${s.id}:ok`).text('✖️ Bekor', `ap:sug:${s.id}:no`) });
    }
    if (suggestions.length > 10) await ctx.reply(`…yana ${suggestions.length - 10} ta tavsiya adminkada (AI agent bo‘limi).`);
  }
  bot.hears(B.approvals, safe(showApprovals));
  bot.command('tasdiq', safe(showApprovals));

  bot.callbackQuery(/^ap:(pur|sug|acc):(\d+):(\w+)$/, safe(async (ctx) => {
    const [, type, id, val] = ctx.match;
    let result;
    if (type === 'pur') result = await S.decidePurchase(ctx.boss, id, val === 'ok');
    else if (type === 'sug') result = await S.decideSuggestion(ctx.boss, id, val === 'ok');
    else result = (await S.decideAccess(ctx.boss, Number(id), val === 'no' ? null : val)).text;
    await answer(ctx, result.slice(0, 190));
    const ok = !/rad|bekor/i.test(result);
    await edit(ctx, `${ctx.callbackQuery.message?.text || ''}\n\n${ok ? '✅' : '✖️'} ${result} — ${ctx.boss.name}`);
  }));

  // Rahbar boti so'rovi: bq:<id>:pick:<sahifa> | bq:<id>:u:<userId> | bq:<id>:new | bq:<id>:no | bq:<id>:back
  bot.callbackQuery(/^bq:(\d+):(pick|u|new|no|back)(?::(\d+))?$/, safe(async (ctx) => {
    const [, id, act, arg] = ctx.match;
    if (ctx.boss.role !== 'owner') return answer(ctx, 'Faqat rahbar ruxsat beradi');
    if (act === 'back' || act === 'pick') {
      const r = await get(`SELECT * FROM access_requests WHERE id = ? AND kind = 'boss' AND status = 'pending'`, Number(id));
      if (!r) { await answer(ctx, 'So‘rov allaqachon hal qilingan'); return ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {}); }
      await answer(ctx);
      const c = bossRequestCard(r);
      if (act === 'back') return edit(ctx, c.text, { inline_keyboard: c.rows }, 'HTML');
      const list = (await S.staffList()).filter((u) => u.active);
      const per = 8;
      const pages = Math.max(1, Math.ceil(list.length / per));
      const page = Math.min(Number(arg || 0), pages - 1);
      const k = new InlineKeyboard();
      for (const u of list.slice(page * per, page * per + per)) k.text(`${u.name} — ${ROLES[u.role] || u.role}${u.telegram_id ? ' 📱' : ''}`, `bq:${id}:u:${u.id}`).row();
      if (pages > 1) {
        if (page > 0) k.text('⬅️', `bq:${id}:pick:${page - 1}`);
        k.text(`${page + 1}/${pages}`, 'st:noop');
        if (page < pages - 1) k.text('➡️', `bq:${id}:pick:${page + 1}`);
        k.row();
      }
      k.text('⬅️ Orqaga', `bq:${id}:back`);
      return edit(ctx, `${c.text}\n\n🔗 Qaysi xodim? (📱 — boshqa Telegram ulangan, u shu hisobga almashtiriladi)`, k, 'HTML');
    }
    const target = act === 'no' ? null : act === 'new' ? {} : { userId: Number(arg) };
    const res = await S.decideBossRequest(ctx.boss, Number(id), target);
    await answer(ctx, res.text.slice(0, 190));
    await edit(ctx, `${ctx.callbackQuery.message?.text || ''}\n\n${target ? '✅' : '✖️'} ${res.text} — ${ctx.boss.name}`);
  }));

  // ================================================================ Xodimlar
  const PAGE = 8;
  async function staffListView(page = 0) {
    const list = await S.staffList();
    const pages = Math.max(1, Math.ceil(list.length / PAGE));
    page = Math.min(Math.max(0, page), pages - 1);
    const k = new InlineKeyboard();
    for (const u of list.slice(page * PAGE, page * PAGE + PAGE)) {
      const sup = u.role !== 'owner' && userPerms(u).includes('superadmin') ? ' 👑' : '';
      k.text(`${u.active ? '🟢' : '⚪️'} ${u.name} — ${ROLES[u.role] || u.role}${sup}`, `st:open:${u.id}`).row();
    }
    if (pages > 1) {
      if (page > 0) k.text('⬅️', `st:list:${page - 1}`);
      k.text(`${page + 1}/${pages}`, 'st:noop');
      if (page < pages - 1) k.text('➡️', `st:list:${page + 1}`);
    }
    return { text: `👥 Xodimlar (${list.filter((u) => u.active).length} faol / ${list.length})\nXodimni tanlang:`, kb: k };
  }
  function staffKb(u, actor) {
    const k = new InlineKeyboard()
      .text(u.active ? '⛔ Faolsizlantirish' : '✅ Faollashtirish', `st:act:${u.id}:${u.active ? 0 : 1}`).row()
      .text('🎭 Rol', `st:roles:${u.id}`).text('🔑 Ruxsatlar', `st:perms:${u.id}`).row()
    if (S.canManageCredentials(actor, u)) k.text('🔐 Login va parol', `st:pw:${u.id}`).row();
    return k.text('⬅️ Ro‘yxat', 'st:list:0');
  }
  const showStaff = safe(async (ctx) => { dialogs.delete(ctx.chat.id); const v = await staffListView(0); await ctx.reply(v.text, { reply_markup: v.kb }); });
  bot.hears(B.staff, showStaff);
  bot.command('xodimlar', showStaff);
  bot.command('loginparol', safe(async (ctx) => {
    if (ctx.boss.role !== 'owner') return ctx.reply('Bu buyruq faqat rahbar hisobi uchun.');
    dialogs.delete(ctx.chat.id);
    await ctx.reply(`Rahbar logini: ${ctx.boss.email || 'hali belgilanmagan'}\nYangi parol yaratilganda eski parol va sessiyalar bekor bo‘ladi.`, {
      reply_markup: new InlineKeyboard().text('Yangi parol yaratish', `st:pwok:${ctx.boss.id}`),
    });
  }));
  bot.callbackQuery('st:noop', (ctx) => answer(ctx));
  bot.callbackQuery(/^st:list:(\d+)$/, safe(async (ctx) => { await answer(ctx); const v = await staffListView(Number(ctx.match[1])); await edit(ctx, v.text, v.kb); }));
  bot.callbackQuery(/^st:open:(\d+)$/, safe(async (ctx) => { await answer(ctx); const u = await S.staffById(Number(ctx.match[1])); await edit(ctx, S.staffCard(u), staffKb(u, ctx.boss)); }));
  bot.callbackQuery(/^st:act:(\d+):([01])$/, safe(async (ctx) => {
    const u = await S.setActive(ctx.boss, Number(ctx.match[1]), ctx.match[2] === '1');
    await answer(ctx, u.active ? 'Faollashtirildi' : 'Faolsizlantirildi');
    await edit(ctx, S.staffCard(u), staffKb(u, ctx.boss));
  }));
  bot.callbackQuery(/^st:roles:(\d+)$/, safe(async (ctx) => {
    await answer(ctx);
    const u = await S.staffById(Number(ctx.match[1]));
    const k = new InlineKeyboard();
    Object.entries(ROLES).forEach(([r, v], i) => { k.text(`${u.role === r ? '● ' : ''}${v}`, `st:role:${u.id}:${r}`); if (i % 2) k.row(); });
    k.row().text('⬅️ Orqaga', `st:open:${u.id}`);
    await edit(ctx, `${S.staffCard(u)}\n\n🎭 Yangi rolni tanlang (ruxsatlar shu rolning standartiga o‘tadi):`, k);
  }));
  bot.callbackQuery(/^st:role:(\d+):(\w+)$/, safe(async (ctx) => {
    const u = await S.setRole(ctx.boss, Number(ctx.match[1]), ctx.match[2]);
    await answer(ctx, `Rol: ${ROLES[u.role]}`);
    await edit(ctx, S.staffCard(u), staffKb(u, ctx.boss));
  }));
  const permsKb = (u) => {
    const k = new InlineKeyboard();
    const has = new Set(userPerms(u));
    Object.keys(PERMISSIONS).forEach((p, i) => { k.text(`${has.has(p) ? '✅' : '▫️'} ${S.PERM_SHORT[p] || p}`, `st:perm:${u.id}:${p}`); if (i % 2) k.row(); });
    return k.row().text('⬅️ Orqaga', `st:open:${u.id}`);
  };
  bot.callbackQuery(/^st:perms:(\d+)$/, safe(async (ctx) => {
    await answer(ctx);
    const u = await S.staffById(Number(ctx.match[1]));
    if (u.role === 'owner') return edit(ctx, `${S.staffCard(u)}\n\nRahbarda barcha ruxsatlar doim yoqilgan.`, staffKb(u, ctx.boss));
    await edit(ctx, `${S.staffCard(u)}\n\n🔑 Ruxsatni bosib yoqing/o‘chiring:`, permsKb(u));
  }));
  bot.callbackQuery(/^st:perm:(\d+):([\w.]+)$/, safe(async (ctx) => {
    const u = await S.togglePerm(ctx.boss, Number(ctx.match[1]), ctx.match[2]);
    await answer(ctx, 'Saqlandi');
    await edit(ctx, `${S.staffCard(u)}\n\n🔑 Ruxsatni bosib yoqing/o‘chiring:`, permsKb(u));
  }));
  bot.callbackQuery(/^st:pw:(\d+)$/, safe(async (ctx) => {
    await answer(ctx);
    const u = await S.staffById(Number(ctx.match[1]));
    if (!S.canManageCredentials(ctx.boss, u)) return ctx.reply('Bu hisob uchun ruxsat yo‘q');
    await edit(ctx, `${S.staffCard(u)}\n\nYangi parol yaratilganda oldingi sessiyalar yopiladi.`,
      new InlineKeyboard().text('Loginni ham almashtirish', `st:pwlogin:${u.id}`).row()
        .text('Faqat yangi parol', `st:pwok:${u.id}`).row().text('⬅️ Orqaga', `st:open:${u.id}`));
  }));
  bot.callbackQuery(/^st:pwok:(\d+)$/, safe(async (ctx) => {
    const r = await S.resetPassword(ctx.boss, Number(ctx.match[1]));
    await answer(ctx, 'Yangi parol yaratildi');
    const u = await S.staffById(Number(ctx.match[1]));
    await edit(ctx, S.staffCard(u), staffKb(u, ctx.boss));
    await replyCredentials(ctx, r);
  }));
  async function replyCredentials(ctx, result) {
    const msg = await ctx.reply(`🔐 Login: ${result.login}\nParol: ${result.password}\n${result.sent ? 'Xodimga Telegram’da yuborildi.\n' : ''}\nBu xabar 2 daqiqadan keyin o‘chiriladi.`, { protect_content: true });
    setTimeout(() => ctx.api.deleteMessage(ctx.chat.id, msg.message_id).catch(() => {}), 120_000);
  }
  bot.callbackQuery(/^st:pwlogin:(\d+)$/, safe(async (ctx) => {
    const u = await S.staffById(Number(ctx.match[1]));
    if (!S.canManageCredentials(ctx.boss, u)) return answer(ctx, 'Bu hisob uchun ruxsat yo‘q');
    await answer(ctx);
    setDialog(ctx.chat.id, { step: 'credentials', userId: u.id });
    await ctx.reply(`${u.name} uchun yangi loginni yozing. Bot yangi parol yaratadi. Bekor qilish: /bekor`);
  }));

  // ================================================================ Super adminlar
  async function supersView(boss) {
    const staff = (await S.staffList()).filter((u) => u.active);
    const isSup = (u) => u.role === 'owner' || userPerms(u).includes('superadmin');
    const text = `👑 Super adminlar\n${staff.filter(isSup).map((u) => `• ${u.name}${u.role === 'owner' ? ' — rahbar' : ''}`).join('\n')}\n\n`
      + (boss.role === 'owner' ? 'Super admin shu rahbar botidan to‘liq foydalanadi. Xodimni bosib qo‘shing yoki olib tashlang (✅ — super admin).' : 'Super adminlarni faqat rahbar qo‘sha oladi.');
    if (boss.role !== 'owner') return { text };
    const k = new InlineKeyboard();
    for (const u of staff.filter((x) => x.role !== 'owner')) k.text(`${isSup(u) ? '✅' : '➕'} ${u.name}`, `sa:${u.id}:${isSup(u) ? 0 : 1}`).row();
    return { text, kb: k };
  }
  bot.hears(B.supers, safe(async (ctx) => { dialogs.delete(ctx.chat.id); const v = await supersView(ctx.boss); await ctx.reply(v.text, v.kb ? { reply_markup: v.kb } : undefined); }));
  bot.callbackQuery(/^sa:(\d+):([01])$/, safe(async (ctx) => {
    await S.setSuper(ctx.boss, Number(ctx.match[1]), ctx.match[2] === '1');
    await answer(ctx, ctx.match[2] === '1' ? 'Super admin qo‘shildi' : 'Olib tashlandi');
    const v = await supersView(ctx.boss);
    await edit(ctx, v.text, v.kb);
  }));

  // ================================================================ Sozlamalar
  async function settingsMsg(boss) {
    const s = await S.settingsView();
    const text = `⚙️ Sozlamalar\n\n🤖 AI agent: ${s.aiOn ? (s.aiReady ? 'yoqilgan' : 'yoqilgan, lekin kalit yo‘q') : 'o‘chiq'} (provayder: ${s.provider})\n🕖 Kunlik hisobot vaqti: ${s.reportTime}\n📝 AI yo‘riqnomasi: ${s.instructions ? `${s.instructions.slice(0, 300)}${s.instructions.length > 300 ? '…' : ''}` : '— (yo‘q)'}\n📱 Xodimlar boti: ${s.staffBot}`;
    const k = new InlineKeyboard()
      .text(s.aiOn ? '⏸ AI ni o‘chirish' : '▶️ AI ni yoqish', `set:ai:${s.aiOn ? 0 : 1}`).row()
      .text('🕖 Hisobot vaqti', 'set:time').text('📝 Yo‘riqnoma', 'set:instr').row()
      .text('📊 Hisobotni hozir yuborish', 'set:report');
    if (boss.role === 'owner') k.row().text('📱 Xodimlar boti tokeni', 'set:token');
    return { text, kb: k };
  }
  const showSettings = safe(async (ctx) => { dialogs.delete(ctx.chat.id); const v = await settingsMsg(ctx.boss); await ctx.reply(v.text, { reply_markup: v.kb }); });
  bot.hears(B.settings, showSettings);
  bot.command('sozlamalar', showSettings);
  bot.callbackQuery(/^set:ai:([01])$/, safe(async (ctx) => {
    await S.setAiEnabled(ctx.boss, ctx.match[1] === '1');
    await answer(ctx, ctx.match[1] === '1' ? 'AI yoqildi' : 'AI o‘chirildi');
    const v = await settingsMsg(ctx.boss); await edit(ctx, v.text, v.kb);
  }));
  bot.callbackQuery('set:time', async (ctx) => { await answer(ctx); setDialog(ctx.chat.id, { step: 'time' }); await ctx.reply('🕖 Kunlik hisobot vaqtini yuboring (HH:MM, masalan 19:00). O‘chirish uchun: 0\nBekor: /bekor'); });
  bot.callbackQuery('set:instr', async (ctx) => { await answer(ctx); setDialog(ctx.chat.id, { step: 'instr' }); await ctx.reply('📝 AI agent uchun yangi yo‘riqnomani yuboring (narxlar siyosati, muddatlar, muomala uslubi…). Eski matn to‘liq almashtiriladi. Tozalash: 0\nBekor: /bekor'); });
  bot.callbackQuery('set:token', async (ctx) => {
    await answer(ctx);
    if (ctx.boss.role !== 'owner') return ctx.reply('⛔ Faqat rahbar.');
    setDialog(ctx.chat.id, { step: 'token' });
    await ctx.reply('📱 Xodimlar/mijozlar botining yangi tokenini yuboring (@BotFather → /newbot yoki /token). Xabaringiz darhol o‘chiriladi.\nBekor: /bekor');
  });
  bot.callbackQuery('set:report', safe(async (ctx) => { await answer(ctx); dialogs.delete(ctx.chat.id); runAi(ctx, 'report'); }));

  // ================================================================ Ogohlantirishlar
  async function notifyKb(userId) {
    const p = await S.notifyPrefs(userId);
    const k = new InlineKeyboard();
    for (const [c, label] of Object.entries(S.NOTIFY_CATS)) k.text(`${p[c] ? '🔔' : '🔕'} ${label}`, `nt:${c}`).row();
    return k;
  }
  bot.hears(B.notify, safe(async (ctx) => {
    dialogs.delete(ctx.chat.id);
    await ctx.reply('🔔 Ogohlantirishlar\nTasdiqlash so‘rovlari darhol keladi; tizimdagi o‘zgarishlar 20 soniyalik to‘plam bo‘lib keladi (o‘zingiz qilgan ishlar kelmaydi). Toifani bosib yoqing/o‘chiring:', { reply_markup: await notifyKb(ctx.boss.id) });
  }));
  bot.callbackQuery(/^nt:(\w+)$/, safe(async (ctx) => {
    await S.toggleNotify(ctx.boss.id, ctx.match[1]);
    await answer(ctx, 'Saqlandi');
    await ctx.editMessageReplyMarkup({ reply_markup: await notifyKb(ctx.boss.id) }).catch(() => {});
  }));

  // ================================================================ Matnli dialoglar (oxirida)
  bot.on('message:text', safe(async (ctx) => {
    const text = ctx.message.text;
    if (text.startsWith('/') || ALL_BTNS.includes(text)) return;
    const d = getDialog(ctx.chat.id);
    if (!d) return ctx.boss ? ctx.reply('Menyudan bo‘limni tanlang yoki «🤖 AI bilan suhbat» ni yoqing.', { reply_markup: menu() }) : undefined;
    d.ts = Date.now();

    switch (d.step) {
      case 'credentials': {
        const result = await S.resetPassword(ctx.boss, d.userId, text);
        dialogs.delete(ctx.chat.id);
        return replyCredentials(ctx, result);
      }
      case 'topic':
        dialogs.delete(ctx.chat.id);
        return runAi(ctx, d.kind, text);
      case 'aichat':
        return runChat(ctx, text);
      case 'video':
        // ko'rsatmalar bir necha xabarda kelishi mumkin — hammasi qo'shib boriladi
        d.topic = [d.topic, text].filter(Boolean).join('\n').slice(0, 3000);
        return ctx.reply(`📝 Ko‘rsatma qo‘shildi. ${d.mode === 'clips' ? `Kliplar: ${d.clips.length} ta` : `Rasmlar: ${d.photos.length} ta`}${d.music ? ', musiqa bor' : ''}.`, { reply_markup: vidKb(d.mode) });
      case 'time': {
        const v = text.trim() === '0' ? '' : text.trim();
        await S.setReportTime(ctx.boss, v);
        dialogs.delete(ctx.chat.id);
        return ctx.reply(v ? `✅ Kunlik hisobot har kuni ${v} da keladi.` : '✅ Kunlik hisobot o‘chirildi.');
      }
      case 'instr':
        await S.setInstructions(ctx.boss, text.trim() === '0' ? '' : text);
        dialogs.delete(ctx.chat.id);
        return ctx.reply('✅ AI yo‘riqnomasi saqlandi.');
      case 'token': {
        await ctx.deleteMessage().catch(() => {});
        dialogs.delete(ctx.chat.id);
        const username = await S.setStaffBotToken(ctx.boss, text);
        return ctx.reply(`✅ Xodimlar boti almashtirildi: @${username}. Xodimlarga yangi havolani yuboring: https://t.me/${username}?start=xodim`);
      }
      default:
        dialogs.delete(ctx.chat.id);
    }
  }));

  bot.catch((e) => console.error('[boss-bot]', e.message));
  return bot;
}
