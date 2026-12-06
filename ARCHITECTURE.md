# Airoconcept — tuzilma va hisob-kitob qoidalari

Maqsad: har bir bo'lim o'z papkasida, umumiy qoidalar bitta joyda. Bir xil ko'rsatkich (konversiya, sotuv summasi, qarz) hamma joyda **bir xil formula** bilan hisoblanadi.

## Qatlamlar (pastdan yuqoriga)

| Qatlam | Papka | Nima bor | Kimni import qila oladi |
|---|---|---|---|
| Ma'lumotlar bazasi | `backend/src/db/` | `schema.sql`, ulanish (`index.js`), demo | faqat `core/config` |
| Infratuzilma | `backend/src/core/` | `config` (.env, **Toshkent vaqti**), `auth`, `events` (audit, SSE), `telegram`, `bot-runner` | `db` |
| Biznes qoidalari | `backend/src/rules/` | `process.js` — bosqichlar, SLA, darvozalar; `domain.js` — ko'rinishlar; **`metrics.js` — barcha hisob-kitob** | `db`, `core` |
| Bo'limlar | `backend/src/modules/<bo'lim>/` | har birida `routes.js` + o'z mantiqi | `db`, `core`, `rules`, boshqa bo'limning **eksport qilingan funksiyasi** |
| Ilova | `backend/src/server.js` | routerlarni ulaydi | hammasi |

Qoida: bo'lim boshqa bo'limning jadvaliga to'g'ridan-to'g'ri yozmaydi — uning funksiyasini chaqiradi. Masalan:
- lid bosqichi faqat `modules/crm/sales.js → moveLead()` orqali o'zgaradi;
- buyurtma faqat `ensureOrderForLead()` orqali ochiladi (bir lidga — bitta buyurtma, bazada `orders_lead_unique` bilan ham himoyalangan);
- to'lov faqat `recordPayment()` orqali (buyurtma qatori qulflanadi — bir vaqtda ikki to'lov ortiqcha yozilmaydi);
- ishlab chiqarish bosqichi faqat `modules/production/production.js → advanceOrder()` orqali.

## Bo'limlar

| Papka | API | Admin sahifa |
|---|---|---|
| `modules/crm` | `/api/crm/*` (lidlar, voronka-analitika, ommaviy amallar, eksport), `/api/client/*` (mijozlar ilovasi) | `views/crm.js`, `views/crm-analytics.js` |
| `modules/ads` | `/api/ads/*` (Meta/Telegram kampaniyalari, `/api/ads/links` — reklama havolalari), `/r/:kod`, `/t.js` | `views/ads.js`, `views/ads-links.js` |
| `modules/production` | `/api/erp/*` (buyurtmalar, kassa, ombor, xaridlar) | `views/erp.js` |
| `modules/coord` | `/api/coord/*` | `views/koordinator.js` (nazorat, jamoa, hisobot, kalendar), `views/my-tasks.js` (barcha vazifalar) |
| `modules/inbox` | `/api/inbox/*`, `/api/settings/meta/*`, `/api/webhooks/*` | `views/inbox.js` |
| `modules/ai` | `/api/ai/*`, `/api/internal/mcp/*` (faqat localhost) | `views/ai.js` (suhbat, faoliyat; ulanishlar — Sozlamalarda) |
| `modules/dashboard` | `/api/dashboard` | `views/dashboard.js` |
| `modules/users` | `/api/users/*` | `views/users.js` |
| `modules/settings` | `/api/settings/*` (Telegram, demo) | `views/settings.js` |
| `modules/system` | `/api/auth/*`, `/api/agent/*`, `/api/public/*`, `/api/bot/*`, `/api/events` | — |

## Admin panel: har narsa bitta joyda

| Nima | Qayerda |
|---|---|
| Lidlar, kanban, ro'yxat, sotuv voronkasi tahlili | **CRM** (Kanban · Ro'yxat · Analitika) |
| Reklama: Meta Ads, Telegram Ads, UTM havolalar | **Reklama** |
| Vazifalar: o'zimniki va barcha xodimlarniki | **Vazifalar** |
| Nazorat: buyurtmalar holati, jamoa, kunlik hisobot, kalendar | **Koordinator** |
| Barcha sozlamalar: Telegram, Meta, AI ulanishlari, demo | **Sozlamalar** |
| Dashboard | faqat qisqa ko'rinish; batafsil tahlil — CRM → Analitika |

## Hisob-kitob ta'riflari (`rules/metrics.js`)

| Ko'rsatkich | Ta'rif |
|---|---|
| Kun / oy | Toshkent vaqti (UTC+5). Server qaysi mintaqada bo'lishidan qat'i nazar (`process.env.TZ = Asia/Tashkent`). |
| Lid kogortasi | Tanlangan davrda **yaratilgan** lidlar. |
| Sotuv | Lid «70% avans» (`won`) bosqichiga yetgan. Shartnoma bosqichi hali sotuv emas. |
| Konversiya | kogortadagi sotuvlar ÷ kogortadagi lidlar × 100. CRM, Dashboard, Voronka — bir xil. |
| Sotuv summasi | Faqat sotuvlar: buyurtma summasi, buyurtma bo'lmasa lid summasi. |
| O'rtacha chek | Sotuv summasi ÷ sotuvlar soni (kogorta). |
| Shartnomalar (reklama) | Shartnoma bosqichiga yetgan lidlar (sotuvga o'tganlar ham kiradi). |
| Oy tushumi | Kassaga shu oy tushgan to'lovlar (`transactions`, `sotuv`). Sotuv summasi bilan aralashtirilmaydi: bittasi bitim qiymati, ikkinchisi haqiqiy pul. |
| Mijozlar qarzi | Buyurtmalar bo'yicha summa − to'langan. ERP va Dashboard bitta funksiya (`receivables`). |
| Reklama xarajati | Kampaniya (Meta/Telegram) yoki havola bo'yicha qo'lda/avtomatik kiritiladi; kesimlarda jamlanmaydi — ikki marta hisoblanmaydi. |

## Demo ma'lumotlar

Demo yozuvlar `is_demo = 1` bilan belgilanadi. Ular bor ekan, statistikali sahifalarda ogohlantirish chiqadi; **«Demo ma'lumotlarni o'chirish»** faqat ularni o'chiradi. Haqiqiy ishga o'tishdan oldin o'chiring.

## Tekshirish

```
npm run check -w backend
```
Konversiya, voronka, kesimlar, qarz, havolalar va buyurtmalar bo'yicha 25 ta moslik tekshiruvi (faqat o'qiydi). Production'da:
`AIRO_URL=https://my.airoconcept.uz AIRO_EMAIL=... AIRO_PASSWORD=... npm run check -w backend`
