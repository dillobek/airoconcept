// Botni alohida jarayon sifatida ishga tushirish (ixtiyoriy).
// Odatda bot backend ichida ishlaydi va token adminkadagi "Sozlamalar" bo'limidan kiritiladi.
// Ikkalasini bir vaqtda bitta token bilan ishlatmang (Telegram 409 Conflict beradi).
import { createBot, BOT_COMMANDS } from './bot.js';

const token = process.env.BOT_TOKEN;
if (!token) {
  console.error('BOT_TOKEN yo‘q. Tokenni adminkadagi Sozlamalar bo‘limidan kiriting — bot backend ichida ishlaydi.');
  process.exit(1);
}
const bot = createBot({
  token,
  apiUrl: process.env.API_URL || 'http://localhost:4000/api',
  botKey: process.env.BOT_API_KEY || 'airoconcept-bot-key',
});
await bot.api.setMyCommands(BOT_COMMANDS).catch(() => {});
bot.start({ onStart: (me) => console.log(`✔ Bot ishga tushdi: @${me.username}`) });
