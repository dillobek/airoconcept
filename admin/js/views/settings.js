import { api } from '../api.js';
import { esc, toast, act } from '../ui.js';

export const settingsMeta = { label: 'Sozlamalar', sub: ['Telegram bot'] };

const STATUS = {
  running: ['Ishlayapti', 'p-ok'],
  starting: ['Ishga tushmoqda…', 'p-today'],
  error: ['Xato', 'p-late'],
  stopped: ['Ulanmagan', 'p-late'],
  disabled: ['Alohida xizmatda', 'p-today'],
};

export async function renderSettings(root, ctx) {
  const [s, demo] = await Promise.all([api.get('/settings/telegram'), api.get('/settings/demo')]);
  const [label, cls] = STATUS[s.bot.status] || STATUS.stopped;
  const botLink = s.username ? `https://t.me/${s.username}` : null;

  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head">
    <div><h1>Sozlamalar</h1><p>Telegram bot va xodimlar uchun WebApp</p></div>
  </div>

  <div class="split">
    <section class="card main settings-card">
      <div class="card-head">
        <h2>Telegram bot</h2>
        <span class="pill ${cls}">${label}</span>
      </div>

      ${s.configured ? `
      <div class="bot-info">
        <div><span class="muted">Bot</span><b>${s.username ? `<a href="${esc(botLink)}" target="_blank" rel="noopener">@${esc(s.username)}</a>` : '—'}</b></div>
        <div><span class="muted">Token</span><code>${esc(s.tokenMasked)}</code></div>
        <div><span class="muted">Manba</span><b>${s.source === 'env' ? 'Server .env fayli (zaxira)' : 'Adminka'}</b></div>
      </div>` : '<div class="result no">Bot ulanmagan. Xodimlar Telegram orqali kira olmaydi va ularga xabar yuborilmaydi.</div>'}
      ${s.bot.error ? `<div class="result no">${esc(s.bot.error)}</div>` : ''}

      <form id="tg-form" class="settings-form" autocomplete="off">
        <label class="field" for="tg-token">${s.configured ? 'Yangi token (almashtirish uchun)' : 'Bot tokeni'}
          <span class="pw">
            <input id="tg-token" name="token" type="password" placeholder="123456789:AAH…" autocomplete="off" spellcheck="false">
            <button type="button" class="btn sm" id="toggle-token">Ko‘rsatish</button>
          </span>
        </label>
        <div class="grid-2">
          <label class="field" for="tg-url">Xodimlar paneli (WebApp)
            <input id="tg-url" name="webappUrl" value="${esc(s.webappUrl || '')}" placeholder="https://my.airoconcept.uz/admin/">
          </label>
          <label class="field" for="tg-client-url">Mijozlar ilovasi (WebApp)
            <input id="tg-client-url" name="clientUrl" value="${esc(s.clientUrl || '')}" placeholder="https://sir.airoconcept.uz/app/">
          </label>
        </div>
        <div class="actions" style="justify-content:flex-start">
          <button class="btn primary" type="submit">Saqlash va tekshirish</button>
          ${s.configured ? '<button class="btn" type="button" id="tg-restart">Qayta ishga tushirish</button>' : ''}
          ${s.configured && s.source === 'admin' ? '<button class="btn danger" type="button" id="tg-delete">Botni uzish</button>' : ''}
        </div>
      </form>
    </section>

    <aside class="side">
      ${s.staffLink ? `<section class="card">
        <h2 class="sm">Bot havolalari</h2>
        <div class="link-row">
          <div><b>Mijozlar uchun</b><small>Oddiy /start — buyurtma berish ilovasi</small><code>${esc(s.clientLink)}</code></div>
          <button class="btn sm" type="button" data-copy="${esc(s.clientLink)}">Nusxa</button>
        </div>
        <div class="link-row">
          <div><b>Xodimlar uchun</b><small>Faqat xodimlarga yuboring — kirish so‘rovi yaratadi</small><code>${esc(s.staffLink)}</code></div>
          <button class="btn sm" type="button" data-copy="${esc(s.staffLink)}">Nusxa</button>
        </div>
      </section>` : ''}
      <section class="card">
        <h2 class="sm">Demo ma’lumotlar</h2>
        <p class="muted" style="margin:0;font-size:13px">Taqdimot uchun 6 oylik tarix: lidlar, buyurtmalar, kassa, vazifalar, Telegram mijozlari va agent faoliyati. Mavjud ma’lumotlarga tegilmaydi; o‘chirilganda faqat demo yozuvlar o‘chadi.</p>
        ${demo.filled
          ? '<div class="result ok">Demo ma’lumotlar qo‘shilgan.</div><button class="btn danger" type="button" id="demo-clear">Demo ma’lumotlarni o‘chirish</button>'
          : '<button class="btn primary" type="button" id="demo-fill">Demo ma’lumotlar bilan to‘ldirish</button>'}
      </section>
      <section class="card">
        <h2 class="sm">Qanday ulanadi</h2>
        <ol class="steps">
          <li>Telegram'da <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a> ga <code>/newbot</code> yozing, nom bering.</li>
          <li>BotFather bergan tokenni shu yerga kiriting va <b>Saqlash</b> ni bosing — token Telegram'da tekshiriladi, bot darhol ishga tushadi.</li>
          <li>O‘zingiz botda <b>/start</b> bosing va <b>Xodimlar</b> bo‘limida so‘rovni o‘z akkauntingizga bog‘lang — yangi so‘rovlar haqida xabarlar sizga keladi.</li>
          <li><b>Xodimlar havolasini</b> (…?start=xodim) xodimlarga yuboring: ular /start bosadi, siz ruxsat berasiz. Oddiy havola orqali kirganlar mijoz hisoblanadi va mijozlar ilovasini ko‘radi.</li>
        </ol>
        <p class="muted" style="margin:0;font-size:12px">Token maxfiy: u faqat serverda saqlanadi va bu yerda to‘liq ko‘rsatilmaydi.</p>
      </section>
    </aside>
  </div>`;

  const form = root.querySelector('#tg-form');
  root.querySelector('#toggle-token').onclick = (e) => {
    const i = form.token; const show = i.type === 'password';
    i.type = show ? 'text' : 'password'; e.currentTarget.textContent = show ? 'Yashirish' : 'Ko‘rsatish';
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const body = {};
    if (form.token.value.trim()) body.token = form.token.value.trim();
    if (form.webappUrl.value.trim() !== (s.webappUrl || '')) body.webappUrl = form.webappUrl.value.trim();
    if (form.clientUrl.value.trim() !== (s.clientUrl || '')) body.clientUrl = form.clientUrl.value.trim();
    if (!Object.keys(body).length) return toast('O‘zgartirish yo‘q');
    act(form.querySelector('[type=submit]'), async () => {
      const r = await api.put('/settings/telegram', body);
      toast(r.username ? `Saqlandi. Bot: @${r.username}` : 'Saqlandi');
      ctx.refresh();
    });
  };
  root.querySelector('#demo-fill')?.addEventListener('click', (e) => {
    if (!window.confirm('Tizimga 6 oylik demo ma’lumot qo‘shilsinmi? Ular hisobotlarda real ma’lumotlar bilan birga ko‘rinadi. Keyin bitta tugma bilan o‘chirish mumkin.')) return;
    act(e.currentTarget, async () => { const r = await api.post('/settings/demo'); toast(`Qo‘shildi: ${r.leads} lid, ${r.orders} buyurtma, ${r.transactions} kassa yozuvi`); ctx.refresh(); });
  });
  root.querySelector('#demo-clear')?.addEventListener('click', (e) => {
    if (!window.confirm('Faqat demo ma’lumotlar o‘chiriladi. Davom etasizmi?')) return;
    act(e.currentTarget, async () => { await api.del('/settings/demo'); toast('Demo ma’lumotlar o‘chirildi'); ctx.refresh(); });
  });
  root.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('Nusxa olindi'); } catch { toast(b.dataset.copy); }
  }));
  root.querySelector('#tg-restart')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    await api.post('/settings/telegram/restart'); toast('Bot qayta ishga tushirildi'); ctx.refresh();
  }));
  root.querySelector('#tg-delete')?.addEventListener('click', (e) => {
    if (!window.confirm('Botni uzasizmi? Xodimlar Telegram orqali kira olmay qoladi.')) return;
    act(e.currentTarget, async () => { await api.del('/settings/telegram'); toast('Bot uzildi'); ctx.refresh(); });
  });
}
