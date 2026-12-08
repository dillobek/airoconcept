import { api } from '../api.js';
import { esc, toast, act, ic } from '../ui.js';
import { renderAiSettings } from './ai.js';

// Barcha sozlamalar shu yerda: Telegram, Meta, AI ulanishlari, demo
export const settingsMeta = { label: 'Sozlamalar', sub: ['Telegram bot', 'Meta (Instagram, Facebook)', 'AI ulanishlari (Claude, Codex)', 'Demo ma’lumotlar'], current: () => (stab === 'ai' ? 2 : lastIdx) };
let stab = 'main'; // main | ai
let lastIdx = 0;
const stabs = () => `<div class="seg" role="tablist">${[['main', 'plane', 'Telegram va Meta'], ['ai', 'sparkles', 'AI ulanishlari']]
  .map(([k, i, l]) => `<button type="button" role="tab" class="${stab === k ? 'on' : ''}" aria-selected="${stab === k}" data-stab="${k}">${ic(i)}<span>${l}</span></button>`).join('')}</div>`;

const STATUS = {
  running: ['Ishlayapti', 'p-ok'],
  starting: ['Ishga tushmoqda…', 'p-today'],
  error: ['Xato', 'p-late'],
  stopped: ['Ulanmagan', 'p-late'],
  disabled: ['Alohida xizmatda', 'p-today'],
};

export async function renderSettings(root, ctx) {
  const sub = sessionStorage.getItem('sub:sozlamalar');
  if (sub !== null) { stab = sub === '2' ? 'ai' : 'main'; lastIdx = Number(sub); }
  if (stab === 'ai') {
    sessionStorage.removeItem('sub:sozlamalar');
    root.innerHTML = `${ctx.topbar()}<div class="page-head"><div><h1>Sozlamalar</h1><p>AI agent miyasi: Claude va Codex (obuna yoki API kalit), zaxira, yo‘riqnoma</p></div>${stabs()}</div><div id="ai-set"></div>`;
    root.querySelectorAll('[data-stab]').forEach((b) => (b.onclick = () => { stab = b.dataset.stab; lastIdx = stab === 'ai' ? 2 : 0; ctx.refresh(); }));
    await renderAiSettings(root.querySelector('#ai-set'), ctx);
    return;
  }
  const [s, demo, meta, boss] = await Promise.all([api.get('/settings/telegram'), api.get('/settings/demo'), api.get('/settings/meta'), api.get('/settings/telegram/boss')]);
  const [bLabel, bCls] = STATUS[boss.bot.status] || STATUS.stopped;
  const hook = `${location.origin}/api/webhooks/meta`;
  const [label, cls] = STATUS[s.bot.status] || STATUS.stopped;
  const botLink = s.username ? `https://t.me/${s.username}` : null;

  root.innerHTML = `
  ${ctx.topbar()}
  <div class="page-head">
    <div><h1>Sozlamalar</h1><p>Telegram bot, Meta (Instagram, Facebook, reklama), demo ma’lumotlar</p></div>
    ${stabs()}
  </div>

  <div class="split" id="tg-sec">
    <section class="card main settings-card">
      <div class="card-head">
        <h2>Telegram bot — xodimlar va mijozlar</h2>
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

      <div class="card-head" style="margin-top:28px">
        <h2>Rahbar boti</h2>
        <span class="pill ${bCls}">${bLabel}</span>
      </div>
      <p class="muted" style="margin:0 0 12px;font-size:13px">Alohida bot — faqat rahbar va super adminlar uchun: AI (ssenariy, video montaj, g‘oyalar, hisobotlar), tasdiqlashlar, xodimlar va sozlamalarni boshqarish. Tasdiq so‘rovlari va tizimdagi o‘zgarishlar shu botga ogohlantirish bo‘lib keladi. @BotFather’da <b>yangi</b> bot oching — xodimlar botining tokenini ishlatmang.</p>
      ${boss.configured ? `
      <div class="bot-info">
        <div><span class="muted">Bot</span><b>${boss.username ? `<a href="${esc(boss.link)}" target="_blank" rel="noopener">@${esc(boss.username)}</a>` : '—'}</b></div>
        <div><span class="muted">Token</span><code>${esc(boss.tokenMasked)}</code></div>
        <div><span class="muted">Manba</span><b>${boss.source === 'env' ? 'Server .env (BOSS_BOT_TOKEN)' : 'Adminka'}</b></div>
      </div>` : '<div class="result no">Rahbar boti ulanmagan. Hozircha rahbar xabarlari xodimlar botiga keladi.</div>'}
      ${boss.bot.error ? `<div class="result no">${esc(boss.bot.error)}</div>` : ''}
      <form id="boss-form" class="settings-form" autocomplete="off">
        <label class="field" for="boss-token">${boss.configured ? 'Yangi token (almashtirish uchun)' : 'Rahbar boti tokeni'}
          <input id="boss-token" name="token" type="password" placeholder="123456789:AAH…" autocomplete="off" spellcheck="false">
        </label>
        <div class="actions" style="justify-content:flex-start">
          <button class="btn primary" type="submit">Saqlash va tekshirish</button>
          ${boss.configured ? '<button class="btn" type="button" id="boss-restart">Qayta ishga tushirish</button>' : ''}
          ${boss.configured && boss.source === 'admin' ? '<button class="btn danger" type="button" id="boss-delete">Uzish</button>' : ''}
        </div>
      </form>
      ${boss.link ? `<p class="muted" style="font-size:12px;margin-top:8px">Botga kirish login-parolsiz: kishi <b>/start</b> bosadi, so‘rov «Xodimlar» bo‘limiga va rahbar botiga keladi — rahbar uni xodimga bog‘laydi yoki yangi super admin qiladi.</p>` : ''}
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
      <section class="card" id="demo-sec">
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
  </div>

  <div class="split" id="meta">
    <section class="card main settings-card">
      <div class="card-head">
        <h2>Meta — Instagram, Facebook, reklama</h2>
        <span class="pill ${meta.messagingReady ? 'p-ok' : 'p-late'}">${meta.messagingReady ? 'Xabarlar ulangan' : 'Ulanmagan'}</span>
      </div>
      <div class="bot-info">
        <div><span class="muted">Webhook URL</span><code>${esc(hook)}</code></div>
        <div><span class="muted">Verify token</span><code>${esc(meta.verifyToken)}</code></div>
        ${meta.pageToken ? `<div><span class="muted">Sahifa tokeni</span><code>${esc(meta.pageToken)}</code></div>` : ''}
        ${meta.adsToken ? `<div><span class="muted">Reklama tokeni</span><code>${esc(meta.adsToken)}</code></div>` : ''}
      </div>
      <form id="meta-form" class="settings-form" autocomplete="off">
        <div class="grid-2">
          <label class="field">Facebook sahifa ID<input name="pageId" value="${esc(meta.pageId)}" placeholder="1029384756" inputmode="numeric"></label>
          <label class="field">Instagram biznes akkaunt ID<input name="igId" value="${esc(meta.igId)}" placeholder="17841400000000000" inputmode="numeric"></label>
        </div>
        <label class="field">${meta.pageToken ? 'Yangi sahifa tokeni (almashtirish uchun)' : 'Sahifa tokeni (Page access token)'}<input name="pageToken" type="password" placeholder="EAAG…" autocomplete="off" spellcheck="false"></label>
        <label class="field">${meta.appSecret ? 'Yangi App Secret (almashtirish uchun)' : 'App Secret (webhook imzosini tekshirish uchun)'}<input name="appSecret" type="password" placeholder="${meta.appSecret ? '••••••••' : 'a1b2c3…'}" autocomplete="off" spellcheck="false"></label>
        <div class="grid-2">
          <label class="field">Reklama kabineti (Ad Account ID)<input name="adAccount" value="${esc(meta.adAccount ? `act_${meta.adAccount}` : '')}" placeholder="act_1234567890"></label>
          <label class="field">Graph API versiyasi<input name="version" value="${esc(meta.version)}" placeholder="v26.0"></label>
        </div>
        <label class="field">${meta.adsToken ? 'Yangi reklama tokeni' : 'Reklama tokeni (ads_read, ads_management) — bo‘sh qolsa sahifa tokeni ishlatiladi'}<input name="adsToken" type="password" placeholder="EAAG…" autocomplete="off" spellcheck="false"></label>
        <div class="actions" style="justify-content:flex-start">
          <button class="btn primary" type="submit">Saqlash</button>
          ${meta.messagingReady || meta.adsReady ? '<button class="btn" type="button" id="meta-test">Ulanishni tekshirish</button>' : ''}
          ${meta.messagingReady ? '<button class="btn danger" type="button" data-meta-del="messaging">Xabarlarni uzish</button>' : ''}
          ${meta.adsToken ? '<button class="btn danger" type="button" data-meta-del="ads">Reklama tokenini o‘chirish</button>' : ''}
        </div>
      </form>
    </section>
    <aside class="side">
      <section class="card">
        <h2 class="sm">Meta qanday ulanadi</h2>
        <ol class="steps">
          <li><a href="https://developers.facebook.com/apps" target="_blank" rel="noopener">developers.facebook.com</a> da <b>Business</b> turidagi ilova yarating, <b>Messenger</b>, <b>Instagram</b> va <b>Marketing API</b> mahsulotlarini qo‘shing.</li>
          <li><b>Webhooks</b>: yuqoridagi URL va verify token’ni kiriting. <code>page</code> uchun <code>messages</code> va <code>leadgen</code>, <code>instagram</code> uchun <code>messages</code> maydonlariga obuna bo‘ling. Sahifaning o‘zi token saqlanganda avtomatik obuna qilinadi.</li>
          <li>Ilovani <b>Live</b> rejimga o‘tkazing (maxfiylik siyosati: <code>${esc(location.origin)}/privacy</code>). Development rejimda faqat ilova rollaridagi odamlarning xabarlari keladi.</li>
          <li>Sahifa tokenini (<code>pages_messaging</code>, <code>instagram_manage_messages</code>, <code>leads_retrieval</code>) va App Secret’ni shu yerga kiriting.</li>
          <li>Reklama uchun Ad Account ID va <code>ads_read</code> + <code>ads_management</code> ruxsatli tokenni kiriting, keyin <b>Reklama</b> bo‘limida «Meta’dan yangilash» ni bosing.</li>
        </ol>
        <p class="muted" style="margin:0;font-size:12px">Tokenlar faqat serverda saqlanadi. Webhook so‘rovlari App Secret bilan imzolanadi — imzosiz so‘rovlar rad etiladi.</p>
      </section>
    </aside>
  </div>`;

  const mf = root.querySelector('#meta-form');
  mf.onsubmit = (e) => {
    e.preventDefault();
    const body = {};
    for (const k of ['pageId', 'igId', 'adAccount', 'version']) {
      const cur = k === 'adAccount' ? (meta.adAccount ? `act_${meta.adAccount}` : '') : (meta[k] || '');
      if (mf[k].value.trim() !== cur) body[k] = mf[k].value.trim();
    }
    for (const k of ['pageToken', 'appSecret', 'adsToken']) if (mf[k].value.trim()) body[k] = mf[k].value.trim();
    if (!Object.keys(body).length) return toast('O‘zgartirish yo‘q');
    act(mf.querySelector('[type=submit]'), async () => {
      const r = await api.put('/settings/meta', body);
      toast(r.subscribeError ? `Saqlandi, lekin sahifani obuna qilib bo‘lmadi: ${r.subscribeError}` : r.subscribed ? 'Saqlandi va sahifa webhook’ga obuna qilindi' : 'Meta sozlamalari saqlandi');
      ctx.refresh();
    });
  };
  root.querySelector('#meta-test')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    const r = await api.post('/settings/meta/test');
    const parts = [r.page && `Sahifa: ${r.page}`, r.instagram && `Instagram: ${r.instagram}`, r.subscribed === false && 'sahifa webhook’ga obuna emas', r.subscribed && 'obuna faol', r.pageError, r.adAccount && `Kabinet: ${r.adAccount}`, r.adsError].filter(Boolean);
    toast(parts.join(' · ') || 'Tekshiradigan narsa yo‘q');
  }));
  root.querySelectorAll('[data-meta-del]').forEach((b) => (b.onclick = () => {
    if (!window.confirm(b.dataset.metaDel === 'ads' ? 'Reklama tokeni o‘chirilsinmi?' : 'Instagram/Facebook xabarlari uzilsinmi? Yangi xabarlar kelmay qoladi.')) return;
    act(b, async () => { await api.del(`/settings/meta/${b.dataset.metaDel}`); toast('Uzildi'); ctx.refresh(); });
  }));

  // yon menyudagi kichik bo'lim → shu qismga aylantirish
  root.querySelectorAll('[data-stab]').forEach((b) => (b.onclick = () => { stab = b.dataset.stab; lastIdx = stab === 'ai' ? 2 : 0; ctx.refresh(); }));
  if (sub !== null) {
    sessionStorage.removeItem('sub:sozlamalar');
    const el = root.querySelector({ 0: '#tg-sec', 1: '#meta', 3: '#demo-sec' }[Number(sub)] || '#tg-sec');
    requestAnimationFrame(() => { el?.scrollIntoView({ behavior: 'smooth', block: 'start' }); el?.classList.add('flash'); setTimeout(() => el?.classList.remove('flash'), 1400); });
  }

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
  // Rahbar boti
  const bossForm = root.querySelector('#boss-form');
  bossForm.onsubmit = (e) => {
    e.preventDefault();
    const token = bossForm.token.value.trim();
    if (!token) return toast('Tokenni kiriting');
    act(bossForm.querySelector('[type=submit]'), async () => {
      const r = await api.put('/settings/telegram/boss', { token });
      toast(r.username ? `Rahbar boti: @${r.username}` : 'Saqlandi');
      ctx.refresh();
    });
  };
  root.querySelector('#boss-restart')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    await api.post('/settings/telegram/boss/restart'); toast('Rahbar boti qayta ishga tushirildi'); ctx.refresh();
  }));
  root.querySelector('#boss-delete')?.addEventListener('click', (e) => {
    if (!window.confirm('Rahbar botini uzasizmi? Ogohlantirishlar va boshqaruv bot orqali ishlamay qoladi.')) return;
    act(e.currentTarget, async () => { await api.del('/settings/telegram/boss'); toast('Rahbar boti uzildi'); ctx.refresh(); });
  });
}
