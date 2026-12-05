// Airoconcept Telegram bot (mantiq). Backend ichida ishga tushadi (token adminkadan),
// yoki alohida: node bot/src/index.js (token .env dan).
// /start -> rahbarga kirish so'rovi -> rahbar Xodimlar bo'limida ruxsat beradi ->
// backend xodimga login-parol va "Panelni ochish" (WebApp) tugmasini yuboradi.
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

  const menu = (user) => {
    const k = new Keyboard();
    if (user?.hasTasks) k.text('📋 Vazifalarim');
    if (user?.canApprove) k.text('📊 Hisobot');
    return k.resized();
  };

  // Faqat shaxsiy chatda ishlaydi
  bot.use(async (ctx, next) => { if (ctx.chat?.type === 'private') await next(); });

  async function start(ctx) {
    try {
      const r = await call('POST', '/start', {
        telegramId: String(ctx.from.id),
        firstName: ctx.from.first_name,
        lastName: ctx.from.last_name,
        username: ctx.from.username,
      });

      if (r.status === 'linked') {
        await ctx.reply(`Assalomu alaykum, ${r.user.name}! 👋\nPanelni pastdagi tugma yoki chapdagi «Panel» menyusi orqali oching.`, {
          reply_markup: new InlineKeyboard().webApp('🚀 Panelni ochish', r.webappUrl),
        });
        if (r.user.hasTasks || r.user.canApprove) await ctx.reply('Tezkor buyruqlar:', { reply_markup: menu(r.user) });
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

  bot.on('message:contact', async (ctx) => {
    const c = ctx.message.contact;
    if (c.user_id !== ctx.from.id) return ctx.reply('Iltimos, o‘zingizning raqamingizni yuboring.');
    try {
      await call('POST', '/contact', { telegramId: String(ctx.from.id), phone: c.phone_number });
      await ctx.reply('Rahmat! Raqamingiz so‘rovga qo‘shildi. ⏳ Rahbar tasdiqlashini kuting.', { reply_markup: { remove_keyboard: true } });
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
  bot.hears('📋 Vazifalarim', sendTasks);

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
  bot.hears('📊 Hisobot', sendReport);

  bot.callbackQuery(/^buy:(approve|reject):(\d+)$/, async (ctx) => {
    try {
      await call('POST', `/${ctx.from.id}/purchases/${ctx.match[2]}/${ctx.match[1]}`);
      const ok = ctx.match[1] === 'approve';
      await ctx.editMessageText(`${ctx.callbackQuery.message.text}\n\n${ok ? '✅ Tasdiqlandi' : '✖️ Rad etildi'}`);
      await ctx.answerCallbackQuery(ok ? 'Tasdiqlandi' : 'Rad etildi');
    } catch (e) { await ctx.answerCallbackQuery({ text: e.message, show_alert: true }); }
  });

  bot.catch((err) => console.error('[bot]', err.message));
  return bot;
}

export const BOT_COMMANDS = [
  { command: 'start', description: 'Boshlash / panelni ochish' },
  { command: 'vazifalar', description: 'Mening vazifalarim' },
  { command: 'hisobot', description: 'Kunlik hisobot (rahbar)' },
];
