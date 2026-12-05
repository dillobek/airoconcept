// Airoconcept Telegram bot: xodimlarga vazifalar, rahbarga hisobot va xarid tasdig'i
import { Bot, Keyboard, InlineKeyboard } from 'grammy';

const TOKEN = process.env.BOT_TOKEN;
const API = process.env.API_URL || 'http://localhost:4000/api';
const KEY = process.env.BOT_API_KEY || 'airoconcept-bot-key';

if (!TOKEN) {
  console.error('BOT_TOKEN yo‘q. bot/.env faylini yarating (bot/.env.example dan nusxa oling).');
  process.exit(1);
}

async function call(method, path, body) {
  const res = await fetch(API + '/bot' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-bot-key': KEY },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Server xatosi (${res.status})`);
  return data;
}

const bot = new Bot(TOKEN);
const money = (n) => Math.round(n).toLocaleString('ru-RU').replace(/ /g, ' ');

const menu = (canApprove) => {
  const k = new Keyboard().text('📋 Vazifalarim');
  if (canApprove) k.text('📊 Hisobot');
  return k.resized();
};

bot.command('start', (ctx) => ctx.reply(
  'Assalomu alaykum! Airoconcept tizimiga ulanish uchun telefon raqamingizni yuboring.',
  { reply_markup: new Keyboard().requestContact('📱 Raqamni yuborish').resized().oneTime() },
));

bot.on('message:contact', async (ctx) => {
  const c = ctx.message.contact;
  if (c.user_id !== ctx.from.id) return ctx.reply('Iltimos, o‘zingizning raqamingizni yuboring.');
  try {
    const u = await call('POST', '/link', { phone: c.phone_number, telegramId: String(ctx.from.id) });
    await ctx.reply(`✅ ${u.name}, siz ulandingiz (${u.title || u.role}).`, { reply_markup: menu(u.canApprove) });
  } catch (e) {
    await ctx.reply(`❌ ${e.message}`);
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
bot.start({ onStart: (me) => console.log(`✔ Bot ishga tushdi: @${me.username}`) });
