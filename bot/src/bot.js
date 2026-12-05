// Airoconcept Telegram bot (mantiq). Backend ichida ishga tushadi (token adminkadan),
// yoki alohida: node bot/src/index.js (token .env dan).
// Bitta bot — ikki xil foydalanuvchi:
//  * Mijoz: oddiy /start -> mijozlar ilovasi (buyurtma berish, buyurtma holati)
//  * Xodim: t.me/<bot>?start=xodim -> rahbarga kirish so'rovi -> ruxsatdan keyin xodimlar paneli
// Xodim login va parolini shu yerda o'zgartira oladi (🔐 Login/parol).
import { Bot, Keyboard, InlineKeyboard } from 'grammy';

export function createBot({ token, apiUrl, botKey, apiRoot }) {
  const bot = new Bot(token, apiRoot && apiRoot !== 'https://api.telegram.org' ? { client: { apiRoot } } : undefined);

  async function call(method, path, body) {
    const res = await fetch(apiUrl + '/bot' + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-bot-key': botKey },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Server xatosi (${res.status})`);
    return data;
  }

  const money = (n) => Math.round(n).toLocaleString('ru-RU').replace(/ /g, ' ');

  const BTN_TASKS = '📋 Vazifalarim';
  const BTN_REPORT = '📊 Hisobot';
  const BTN_CREDS = '🔐 Login/parol';
  const menu = (user) => {
    const k = new Keyboard();
    if (user?.hasTasks) k.text(BTN_TASKS);
    if (user?.canApprove) k.text(BTN_REPORT);
    k.row().text(BTN_CREDS);
    return k.resized();
  };

  // ---- Login/parol o'zgartirish dialogi (chat bo'yicha holat, 5 daqiqa) ----
  const dialogs = new Map();
  const TTL = 5 * 60_000;
  const getDialog = (id) => {
    const d = dialogs.get(id);
    if (d && Date.now() - d.ts > TTL) { dialogs.delete(id); return null; }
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
    if (!d || text.startsWith('/') || [BTN_TASKS, BTN_REPORT, BTN_CREDS].includes(text)) return next();
    d.ts = Date.now();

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

  // Mijozning oddiy matni → backend'dagi Yozishmalar bo'limiga (operator va avto-javob shu yerdan javob beradi).
  // Xodimlar xabarlari backend'da o'tkazib yuboriladi; parol dialogi bu yergacha yetib kelmaydi.
  bot.on('message:text', async (ctx) => {
    const text = ctx.message.text;
    if (text.startsWith('/') || [BTN_TASKS, BTN_REPORT, BTN_CREDS].includes(text)) return;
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
];
