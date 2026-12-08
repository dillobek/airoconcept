// Airoconcept Telegram bot (mantiq). Backend ichida ishga tushadi (token adminkadan),
// yoki alohida: node bot/src/index.js (token .env dan).
// Bitta bot — ikki xil foydalanuvchi:
//  * Mijoz: oddiy /start -> mijozlar ilovasi (buyurtma berish, buyurtma holati)
//  * Xodim: t.me/<bot>?start=xodim -> rahbarga kirish so'rovi -> ruxsatdan keyin xodimlar paneli
// Xodim login va parolini shu yerda o'zgartira oladi (🔐 Login/parol).
import { Bot, Keyboard, InlineKeyboard } from 'grammy';

export function createBot({ token, apiUrl, botKey, apiRoot }) {
  const bot = new Bot(token, apiRoot && apiRoot !== 'https://api.telegram.org' ? { client: { apiRoot } } : undefined);

  async function call(method, path, body, timeoutMs = 10_000) {
    const res = await fetch(apiUrl + '/bot' + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-bot-key': botKey },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Server xatosi (${res.status})`);
    return data;
  }

  const money = (n) => Math.round(n).toLocaleString('ru-RU').replace(/ /g, ' ');

  const BTN_TASKS = '📋 Vazifalarim';
  const BTN_REPORT = '📊 Hisobot';
  const BTN_CREDS = '🔐 Login/parol';
  // Rahbar va super adminlar uchun AI boshqaruv bo'limlari
  const BTN_SCENARIO = '🎬 Ssenariy';
  const BTN_VIDEO = '🎥 Video yasash';
  const BTN_IDEAS = '💡 G‘oyalar';
  const BTN_SUMMARY = '📊 Umumiy hisobot';
  const BTN_META = '📈 Meta hisobot';
  const BTN_AICHAT = '🤖 AI bilan suhbat';
  const BTN_SUPER = '👑 Super adminlar';
  const BOSS_BTNS = [BTN_SCENARIO, BTN_VIDEO, BTN_IDEAS, BTN_SUMMARY, BTN_META, BTN_AICHAT, BTN_SUPER];
  const ALL_BTNS = [BTN_TASKS, BTN_REPORT, BTN_CREDS, ...BOSS_BTNS];

  const menu = (user) => {
    const k = new Keyboard();
    if (user?.isBoss) {
      k.text(BTN_SCENARIO).text(BTN_VIDEO).row()
        .text(BTN_IDEAS).text(BTN_SUMMARY).row()
        .text(BTN_META).text(BTN_AICHAT).row()
        .text(BTN_SUPER).row();
    }
    if (user?.hasTasks) k.text(BTN_TASKS);
    if (user?.canApprove) k.text(BTN_REPORT);
    k.row().text(BTN_CREDS);
    return k.resized().persistent();
  };

  // ---- Login/parol o'zgartirish dialogi (chat bo'yicha holat, 5 daqiqa) ----
  const dialogs = new Map();
  const TTL = 5 * 60_000;
  const AI_TTL = 30 * 60_000; // AI suhbat rejimi uzoqroq turadi
  const getDialog = (id) => {
    const d = dialogs.get(id);
    if (d && Date.now() - d.ts > (d.step === 'aichat' || d.step === 'video' ? AI_TTL : TTL)) { dialogs.delete(id); return null; }
    return d || null;
  };
  const LOGIN_RE = /^[a-z0-9._@+-]{3,60}$/;

  // Faqat shaxsiy chatda ishlaydi
  bot.use(async (ctx, next) => { if (ctx.chat?.type === 'private') await next(); });

  async function start(ctx) {
    dialogs.delete(ctx.chat.id);
    const payload = String(ctx.match || '').trim().toLowerCase();
    try {
      const r = await call('POST', '/start', {
        telegramId: String(ctx.from.id),
        firstName: ctx.from.first_name,
        lastName: ctx.from.last_name,
        username: ctx.from.username,
        mode: payload === 'xodim' || payload === 'staff' ? 'staff' : /^ad_[a-z0-9_]{1,40}$/.test(payload) ? payload : 'client',
      });

      if (r.status === 'client') {
        await ctx.reply(
          `Assalomu alaykum${ctx.from.first_name ? `, ${ctx.from.first_name}` : ''}! 👋\n\nAiroconcept — buyurtmaga mebel: oshxona, shkaf-kupe, yotoqxona va ofis mebellari.\n\n🛋 Ilova orqali bepul o‘lchovga yoziling va buyurtmangiz qaysi bosqichda ekanini kuzatib boring.`,
          { reply_markup: new InlineKeyboard().webApp('🛋 Buyurtma berish', r.clientUrl).row().webApp('📦 Buyurtmalarim', r.clientUrl + '#orders') },
        );
        if (!r.phoneVerified) await ctx.reply('Oldingi buyurtmalaringizni ko‘rish uchun Telegram’dagi o‘z telefon kontaktingizni ulashing (ixtiyoriy).', {
          reply_markup: new Keyboard().requestContact('📱 Raqamimni ulashish').resized().oneTime(),
        });
        return;
      }

      if (r.status === 'linked') {
        await ctx.reply(`Assalomu alaykum, ${r.user.name}! 👋\nPanelni pastdagi tugma yoki chapdagi «Panel» menyusi orqali oching.`, {
          reply_markup: new InlineKeyboard().webApp('🚀 Panelni ochish', r.webappUrl),
        });
        await ctx.reply('Tezkor buyruqlar:', { reply_markup: menu(r.user) });
        // xodim uchun buyruqlar ro'yxati (mijozlar ko'rmaydi)
        await ctx.api.setMyCommands(STAFF_COMMANDS, { scope: { type: 'chat', chat_id: ctx.chat.id } }).catch(() => {});
        return;
      }
      if (r.status === 'inactive') {
        return ctx.reply('⛔ Hisobingiz faolsizlantirilgan. Rahbarga murojaat qiling.', { reply_markup: { remove_keyboard: true } });
      }
      if (r.status === 'rejected') {
        return ctx.reply('❌ So‘rovingiz yaqinda rad etilgan. 24 soatdan keyin qayta urinib ko‘ring yoki rahbarga murojaat qiling.');
      }
      // pending
      await ctx.reply(
        r.isNew
          ? '✅ So‘rovingiz rahbarga yuborildi.\n\n⏳ Kuting, sizga ruxsat beriladi. Ruxsat berilgach, shu yerga login-parol va panelni ochish tugmasi keladi.'
          : '⏳ So‘rovingiz ko‘rib chiqilmoqda. Kuting, sizga ruxsat beriladi.',
        { reply_markup: new Keyboard().requestContact('📱 Raqamimni yuborish (tezroq tasdiqlash uchun)').resized().oneTime() },
      );
    } catch (e) {
      await ctx.reply(`❌ ${e.message}`);
    }
  }

  bot.command('start', start);

  async function askCredentials(ctx) {
    try {
      const r = await call('GET', `/${ctx.from.id}/credentials`);
      dialogs.delete(ctx.chat.id);
      await ctx.reply(
        `🔐 Kirish ma’lumotlari\nJoriy login: ${r.login || '— (hali yo‘q)'}\n\nNimani o‘zgartirasiz?`,
        { reply_markup: new InlineKeyboard()
          .text('🔑 Parolni', 'cred:password').text('👤 Loginni', 'cred:login').row()
          .text('Ikkalasini', 'cred:both').text('Bekor qilish', 'cred:cancel') },
      );
    } catch (e) { await ctx.reply(`❌ ${e.message}`); }
  }
  bot.command('parol', askCredentials);
  bot.hears(BTN_CREDS, askCredentials);

  bot.callbackQuery(/^cred:(password|login|both|cancel)$/, async (ctx) => {
    const what = ctx.match[1];
    await ctx.answerCallbackQuery();
    if (what === 'cancel') { dialogs.delete(ctx.chat.id); return ctx.editMessageText('Bekor qilindi.'); }
    dialogs.set(ctx.chat.id, { step: what === 'password' ? 'password' : 'login', both: what === 'both', ts: Date.now() });
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    if (what === 'password') await ctx.reply('Yangi parolni yuboring (kamida 6 ta belgi).\n🔒 Xabaringiz xavfsizlik uchun darhol o‘chiriladi.\n\nBekor qilish: /bekor');
    else await ctx.reply('Yangi loginni yuboring (lotin harflari, raqam, nuqta, _ yoki -; 3–60 belgi).\n\nBekor qilish: /bekor');
  });

  bot.command('bekor', async (ctx) => { dialogs.delete(ctx.chat.id); await ctx.reply('Bekor qilindi.'); });

  // Dialog davom etayotgan bo'lsa, matnli xabar shu yerda ushlanadi
  bot.on('message:text', async (ctx, next) => {
    const d = getDialog(ctx.chat.id);
    const text = ctx.message.text;
    if (!d || text.startsWith('/') || ALL_BTNS.includes(text)) return next();
    d.ts = Date.now();

    // Rahbar bo'limlari: mavzu kutilmoqda yoki AI suhbat rejimi
    if (d.step === 'topic') {
      dialogs.delete(ctx.chat.id);
      return runAi(ctx, d.kind, text);
    }
    if (d.step === 'aichat') return runChat(ctx, text);
    if (d.step === 'video') {
      d.topic = text.slice(0, 500);
      return ctx.reply(`📝 Mavzu saqlandi. Kliplar: ${d.clips.length} ta.`, { reply_markup: new InlineKeyboard().text('✅ Montaj qilish', 'vid:go').text('✖️ Bekor', 'vid:cancel') });
    }

    if (d.step === 'login') {
      const login = text.trim().toLowerCase();
      if (!LOGIN_RE.test(login)) return ctx.reply('❗ Login noto‘g‘ri. Faqat lotin harflari, raqam, nuqta, @, _ yoki -; 3–60 belgi. Qayta yuboring:');
      d.login = login;
      if (d.both) {
        d.step = 'password';
        return ctx.reply('Endi yangi parolni yuboring (kamida 6 ta belgi).\n🔒 Xabaringiz darhol o‘chiriladi.');
      }
      return finish(ctx, d);
    }
    if (d.step === 'password' || d.step === 'password2') {
      await ctx.deleteMessage().catch(() => {}); // parol chatda qolmasin
      if (d.step === 'password') {
        if (text.length < 6) return ctx.reply('❗ Parol kamida 6 ta belgi bo‘lsin. Qayta yuboring:');
        if (text.length > 128) return ctx.reply('❗ Parol juda uzun. Qayta yuboring:');
        d.password = text; d.step = 'password2';
        return ctx.reply('Tasdiqlash uchun parolni yana bir marta yuboring:');
      }
      if (text !== d.password) { d.step = 'password'; d.password = null; return ctx.reply('❗ Parollar mos kelmadi. Yangi parolni qaytadan yuboring:'); }
      return finish(ctx, d);
    }
    return next();
  });

  async function finish(ctx, d) {
    dialogs.delete(ctx.chat.id);
    try {
      const r = await call('POST', `/${ctx.from.id}/credentials`, { login: d.login ?? null, password: d.password ?? null });
      await ctx.reply(`✅ Saqlandi.\nLogin: ${r.login}${r.passwordChanged ? '\nParol yangilandi — boshqa qurilmalardagi ochiq sessiyalar yopildi.' : ''}`);
    } catch (e) {
      await ctx.reply(`❌ ${e.message}\nQayta urinish: ${BTN_CREDS}`);
    }
  }

  bot.on('message:contact', async (ctx) => {
    const c = ctx.message.contact;
    if (c.user_id !== ctx.from.id) return ctx.reply('Iltimos, o‘zingizning raqamingizni yuboring.');
    try {
      const r = await call('POST', '/contact', { telegramId: String(ctx.from.id), phone: c.phone_number });
      await ctx.reply(r.client ? 'Rahmat! Raqamingiz saqlandi.' : 'Rahmat! Raqamingiz so‘rovga qo‘shildi. ⏳ Rahbar tasdiqlashini kuting.', { reply_markup: { remove_keyboard: true } });
    } catch (e) {
      await ctx.reply(`ℹ️ ${e.message}`, { reply_markup: { remove_keyboard: true } });
    }
  });

  async function sendTasks(ctx) {
    try {
      const { tasks } = await call('GET', `/${ctx.from.id}/tasks`);
      if (!tasks.length) return ctx.reply('🎉 Ochiq vazifangiz yo‘q.');
      for (const t of tasks) {
        const icon = t.status === 'late' ? '🔴' : t.status === 'today' ? '🟠' : '🟢';
        const order = t.order_number ? `\n📦 ${t.order_number} · ${t.client_name}` : '';
        await ctx.reply(`${icon} ${t.title}${order}\n⏰ ${t.dueText}`, {
          reply_markup: new InlineKeyboard().text('✅ Bajardim', `done:${t.id}`),
        });
      }
    } catch (e) { await ctx.reply(`❌ ${e.message}`); }
  }
  bot.command('vazifalar', sendTasks);
  bot.hears(BTN_TASKS, sendTasks);

  bot.callbackQuery(/^done:(\d+)$/, async (ctx) => {
    try {
      await call('POST', `/${ctx.from.id}/tasks/${ctx.match[1]}/done`);
      await ctx.editMessageText(`${ctx.callbackQuery.message.text}\n\n✅ Bajarildi`);
      await ctx.answerCallbackQuery('Rahmat! Koordinatorga yuborildi.');
    } catch (e) { await ctx.answerCallbackQuery({ text: e.message, show_alert: true }); }
  });

  async function sendReport(ctx) {
    try {
      const r = await call('GET', `/${ctx.from.id}/owner`);
      await ctx.reply(r.report);
      for (const p of r.purchases) {
        await ctx.reply(`🧾 ${p.title}\n${p.text}\n💰 ${money(p.sum)} so‘m`, {
          reply_markup: new InlineKeyboard().text('✅ Tasdiqlash', `buy:approve:${p.id}`).text('✖️ Rad etish', `buy:reject:${p.id}`),
        });
      }
    } catch (e) { await ctx.reply(`❌ ${e.message}`); }
  }
  bot.command('hisobot', sendReport);
  bot.hears(BTN_REPORT, sendReport);

  bot.callbackQuery(/^buy:(approve|reject):(\d+)$/, async (ctx) => {
    try {
      await call('POST', `/${ctx.from.id}/purchases/${ctx.match[2]}/${ctx.match[1]}`);
      const ok = ctx.match[1] === 'approve';
      await ctx.editMessageText(`${ctx.callbackQuery.message.text}\n\n${ok ? '✅ Tasdiqlandi' : '✖️ Rad etildi'}`);
      await ctx.answerCallbackQuery(ok ? 'Tasdiqlandi' : 'Rad etildi');
    } catch (e) { await ctx.answerCallbackQuery({ text: e.message, show_alert: true }); }
  });

  // ================= Rahbar / super admin: AI agentni boshqarish =================
  // AI javobi 1–2 daqiqa olishi mumkin. Bot yangilanishlarni navbat bilan ishlaydi, shuning uchun
  // AI ishi fonda bajariladi — boshqa foydalanuvchilar kutib qolmaydi.
  const AI_TIMEOUT = 5 * 60_000; // Opus 5.5 chuqur o'ylaganda bir necha daqiqa olishi mumkin
  const busy = new Set();

  async function replyLong(ctx, text, extra) {
    // Telegram xabari 4096 belgidan oshmasligi kerak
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

  /** Uzoq AI ishini fonda bajarish; chat bo'yicha bir vaqtda bittasi */
  function background(ctx, waitText, job) {
    const chatId = ctx.chat.id;
    if (busy.has(chatId)) return ctx.reply('⏳ Oldingi so‘rov hali tayyorlanmoqda, biroz kuting.');
    busy.add(chatId);
    const typing = setInterval(() => ctx.api.sendChatAction(chatId, 'typing').catch(() => {}), 4500);
    ctx.api.sendChatAction(chatId, 'typing').catch(() => {});
    void (async () => {
      try {
        if (waitText) await ctx.reply(waitText);
        await job();
      } catch (e) {
        await ctx.reply(`❌ ${e.name === 'TimeoutError' ? 'AI javobi juda uzoq cho‘zildi, qayta urinib ko‘ring.' : e.message}`).catch(() => {});
      } finally {
        clearInterval(typing);
        busy.delete(chatId);
      }
    })();
  }

  /** Foydalanuvchi rahbar/super admin ekanini tekshiradi (har safar backend'dan — huquq olib qo'yilsa darhol ishlamaydi) */
  async function ensureBoss(ctx) {
    try { return await call('GET', `/${ctx.from.id}/boss`); } catch (e) { await ctx.reply(`⛔ ${e.message}`); return null; }
  }

  const KIND_INFO = {
    scenario: { wait: '🎬 Ssenariy yozilmoqda…', ask: '🎬 Qaysi mavzuda video ssenariy kerak?\n\nMasalan: «Oq rangli zamonaviy oshxona — oldin/keyin», «Shkaf-kupe ichki tartibi».\n\nMavzuni yozing. Bekor qilish: /bekor' },
    ideas: { wait: '💡 G‘oyalar tayyorlanmoqda…' },
    report: { wait: '📊 Umumiy hisobot tayyorlanmoqda…' },
    meta: { wait: '📈 Meta reklama ma’lumotlari yig‘ilmoqda…' },
  };

  function runAi(ctx, kind, topic = '') {
    return background(ctx, KIND_INFO[kind]?.wait, async () => {
      const r = await call('POST', `/${ctx.from.id}/boss/ai/${kind}`, { topic }, AI_TIMEOUT);
      const again = kind === 'scenario' || kind === 'ideas'
        ? new InlineKeyboard().text('🔁 Yana', `boss:${kind}`) : undefined;
      await replyLong(ctx, r.text, again ? { reply_markup: again } : undefined);
    });
  }

  async function askTopic(ctx, kind) {
    if (!(await ensureBoss(ctx))) return;
    dialogs.set(ctx.chat.id, { step: 'topic', kind, ts: Date.now() });
    if (kind === 'ideas') {
      return ctx.reply('💡 Qaysi yo‘nalishda g‘oya kerak? Mavzuni yozing (masalan: «Instagram kontent», «sotuvni oshirish»)\nyoki umumiy g‘oyalar uchun tugmani bosing.', {
        reply_markup: new InlineKeyboard().text('⚡ Umumiy g‘oyalar', 'boss:ideas-now'),
      });
    }
    return ctx.reply(KIND_INFO[kind].ask);
  }

  bot.hears(BTN_SCENARIO, (ctx) => askTopic(ctx, 'scenario'));
  // ---- Video montaj: kliplarni yig'ish → Claude Opus 5.5 reja → ffmpeg → tayyor video ----
  const MAX_CLIPS = 10;
  const MAX_CLIP_MB = 20; // Telegram Bot API botga 20 MB gacha faylni beradi
  const videoKeyboard = () => new InlineKeyboard().text('✅ Montaj qilish', 'vid:go').text('✖️ Bekor', 'vid:cancel');

  bot.hears(BTN_VIDEO, async (ctx) => {
    if (!(await ensureBoss(ctx))) return;
    dialogs.set(ctx.chat.id, { step: 'video', clips: [], topic: '', ts: Date.now() });
    await ctx.reply(
      `🎥 Video montaj (Claude Opus 5.5)\n\n1️⃣ Kliplarni yuboring — ${MAX_CLIPS} tagacha, har biri ${MAX_CLIP_MB} MB gacha (video yoki fayl sifatida).\n`
      + '2️⃣ Xohlasangiz, mavzu yoki maqsadni yozing (masalan: «Oq oshxona, Instagram reklamasi, bepul o‘lchovga chaqiriq»).\n'
      + '3️⃣ «✅ Montaj qilish» ni bosing.\n\nClaude kliplarni ko‘rib, eng yaxshi kadrlarni tanlaydi, tartiblaydi, yozuvlar qo‘yadi va vertikal (9:16) video yig‘iladi.',
      { reply_markup: videoKeyboard() },
    );
  });

  bot.on(['message:video', 'message:document', 'message:animation'], async (ctx, next) => {
    const d = getDialog(ctx.chat.id);
    if (d?.step !== 'video') return next();
    const m = ctx.message;
    const v = m.video || m.animation || (m.document?.mime_type?.startsWith('video/') ? m.document : null);
    if (!v) return ctx.reply('❗ Bu video emas. Video klip yuboring.');
    if (v.file_size && v.file_size > MAX_CLIP_MB * 1024 * 1024) return ctx.reply(`❗ Klip ${MAX_CLIP_MB} MB dan katta — Telegram botga bunday faylni bermaydi. Qisqartirib yoki siqib yuboring.`);
    if (d.clips.length >= MAX_CLIPS) return ctx.reply(`❗ Ko‘pi bilan ${MAX_CLIPS} ta klip. «✅ Montaj qilish» ni bosing.`);
    d.clips.push({ fileId: v.file_id });
    d.ts = Date.now();
    if (m.caption && !d.topic) d.topic = m.caption.slice(0, 500);
    await ctx.reply(`✅ ${d.clips.length}-klip qabul qilindi${v.duration ? ` (${v.duration} s)` : ''}. Yana yuboring yoki montajni boshlang.`, { reply_markup: videoKeyboard() });
  });

  bot.callbackQuery(/^vid:(go|cancel)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const d = getDialog(ctx.chat.id);
    if (ctx.match[1] === 'cancel') {
      if (d?.step === 'video') dialogs.delete(ctx.chat.id);
      return ctx.editMessageText('Video montaj bekor qilindi.').catch(() => {});
    }
    if (d?.step !== 'video') return ctx.reply('Montaj oynasi yopilgan. Qaytadan «🎥 Video yasash» ni bosing.');
    if (!d.clips.length) return ctx.reply('❗ Avval kamida bitta video klip yuboring.');
    try {
      const r = await call('POST', `/${ctx.from.id}/boss/video`, { clips: d.clips, topic: d.topic }, 30_000);
      dialogs.delete(ctx.chat.id);
      await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
      await ctx.reply(`🎬 Montaj boshlandi${r.position > 1 ? ` (navbatda ${r.position}-o‘rin)` : ''}. Bir necha daqiqada tayyor video shu yerga keladi — kutib turmasangiz ham bo‘ladi.`);
    } catch (e) { await ctx.reply(`❌ ${e.message}`); }
  });
  bot.hears(BTN_IDEAS, (ctx) => askTopic(ctx, 'ideas'));
  bot.hears(BTN_SUMMARY, async (ctx) => { dialogs.delete(ctx.chat.id); if (await ensureBoss(ctx)) runAi(ctx, 'report'); });
  bot.hears(BTN_META, async (ctx) => { dialogs.delete(ctx.chat.id); if (await ensureBoss(ctx)) runAi(ctx, 'meta'); });

  bot.callbackQuery(/^boss:(scenario|ideas|ideas-now)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const k = ctx.match[1];
    if (k === 'ideas-now') {
      dialogs.delete(ctx.chat.id);
      await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
      if (await ensureBoss(ctx)) runAi(ctx, 'ideas');
      return;
    }
    return askTopic(ctx, k);
  });

  // ---- AI bilan erkin suhbat ----
  bot.hears(BTN_AICHAT, async (ctx) => {
    if (!(await ensureBoss(ctx))) return;
    dialogs.set(ctx.chat.id, { step: 'aichat', ts: Date.now() });
    await ctx.reply('🤖 AI agent bilan suhbat yoqildi. Savol yoki topshiriq yozing:\n«Bugun biznes qanday?», «Kim kechikmoqda?», «Dilshodga ertaga o‘lchov vazifasini ber».\n\nAgent harakatlarni faqat taklif qiladi — siz tasdiqlaysiz.\nSuhbatni yakunlash: /bekor');
  });

  function runChat(ctx, text) {
    return background(ctx, null, async () => {
      const r = await call('POST', `/${ctx.from.id}/boss/chat`, { text }, AI_TIMEOUT);
      await replyLong(ctx, r.reply);
      for (const p of r.proposals || []) {
        await ctx.reply(`📝 ${p.text}`, {
          reply_markup: new InlineKeyboard().text(`✅ ${p.label || 'Tasdiqlash'}`, `prop:approve:${p.id}`).text('✖️ Bekor', `prop:dismiss:${p.id}`),
        });
      }
    });
  }

  bot.callbackQuery(/^prop:(approve|dismiss):(\d+)$/, async (ctx) => {
    try {
      const r = await call('POST', `/${ctx.from.id}/boss/proposals/${ctx.match[2]}/${ctx.match[1]}`);
      await ctx.editMessageText(`${ctx.callbackQuery.message.text}\n\n${ctx.match[1] === 'approve' ? '✅' : '✖️'} ${r.message}`);
      await ctx.answerCallbackQuery();
    } catch (e) { await ctx.answerCallbackQuery({ text: e.message, show_alert: true }); }
  });

  // ---- Super adminlar: rahbar qo'shadi / olib tashlaydi ----
  function superKeyboard(r) {
    const k = new InlineKeyboard();
    if (!r.canManage) return undefined;
    for (const s of r.staff.filter((x) => !x.isOwner)) {
      k.text(`${s.isSuper ? '✅' : '➕'} ${s.name}${s.telegram ? '' : ' (TG yo‘q)'}`, `sa:${s.id}:${s.isSuper ? 0 : 1}`).row();
    }
    return k;
  }
  function superText(r) {
    const supers = r.staff.filter((s) => s.isSuper);
    return `👑 Super adminlar (${supers.length})\n${supers.map((s) => `• ${s.name}${s.isOwner ? ' — rahbar' : ''}${s.title && !s.isOwner ? ` — ${s.title}` : ''}`).join('\n')}\n\n`
      + (r.canManage
        ? 'Super admin ham shu AI menyusidan foydalana oladi. Qo‘shish yoki olib tashlash uchun xodimni bosing (✅ — super admin).\nXodim avval botga «xodimlar havolasi» orqali kirgan bo‘lishi kerak, aks holda menyu unga ko‘rinmaydi.'
        : 'Super adminlarni faqat rahbar qo‘sha oladi.');
  }

  bot.hears(BTN_SUPER, async (ctx) => {
    dialogs.delete(ctx.chat.id);
    try {
      const r = await call('GET', `/${ctx.from.id}/superadmins`);
      const kb = superKeyboard(r);
      await ctx.reply(superText(r), kb ? { reply_markup: kb } : undefined);
    } catch (e) { await ctx.reply(`⛔ ${e.message}`); }
  });

  bot.callbackQuery(/^sa:(\d+):([01])$/, async (ctx) => {
    try {
      await call('POST', `/${ctx.from.id}/superadmins/${ctx.match[1]}`, { on: ctx.match[2] === '1' });
      const r = await call('GET', `/${ctx.from.id}/superadmins`);
      await ctx.editMessageText(superText(r), { reply_markup: superKeyboard(r) });
      await ctx.answerCallbackQuery(ctx.match[2] === '1' ? 'Super admin qo‘shildi' : 'Olib tashlandi');
    } catch (e) { await ctx.answerCallbackQuery({ text: e.message, show_alert: true }); }
  });

  // Mijozning oddiy matni → backend'dagi Yozishmalar bo'limiga (operator va avto-javob shu yerdan javob beradi).
  // Xodimlar xabarlari backend'da o'tkazib yuboriladi; parol dialogi bu yergacha yetib kelmaydi.
  bot.on('message:text', async (ctx) => {
    const text = ctx.message.text;
    if (text.startsWith('/') || ALL_BTNS.includes(text)) return;
    try {
      await call('POST', '/message', {
        telegramId: String(ctx.from.id), firstName: ctx.from.first_name, lastName: ctx.from.last_name,
        username: ctx.from.username, text, messageId: ctx.message.message_id,
      });
    } catch (e) { console.error('[bot] message:', e.message); }
  });

  bot.catch((err) => console.error('[bot]', err.message));
  return bot;
}

// Hamma (mijozlar) ko'radigan buyruqlar
export const BOT_COMMANDS = [
  { command: 'start', description: 'Boshlash' },
];
// Xodimlar chatida ko'rinadigan buyruqlar
const STAFF_COMMANDS = [
  { command: 'start', description: 'Panelni ochish' },
  { command: 'vazifalar', description: 'Mening vazifalarim' },
  { command: 'hisobot', description: 'Kunlik hisobot' },
  { command: 'parol', description: 'Login va parolni o‘zgartirish' },
  { command: 'bekor', description: 'Joriy amalni / AI suhbatni bekor qilish' },
];
