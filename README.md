# Airoconcept — CRM · ERP · Koordinator (AI agent boshqaruvida)

Buyurtmaga mebel ishlab chiqaruvchi biznes uchun boshqaruv tizimi. Hamma narsa JavaScript'da.

| Qism | Papka | Texnologiya |
|---|---|---|
| Backend + REST API | `backend/` | Node.js 22+, Express 5, JWT, rollar (RBAC) |
| Ma'lumotlar bazasi | PostgreSQL 16+ | `DATABASE_URL` orqali ulanadi; ma'lumotlar Git checkout'dan tashqarida saqlanadi |
| AI agent | `backend/src/agent/brain.js` | Tizimni kuzatadi, tavsiya beradi, tasdiqlansa bajaradi |
| Real vaqt | `/api/events` | Server-Sent Events: o'zgarish bo'lsa, panel o'zi yangilanadi |
| Admin panel | `admin/` | Oddiy JS (ES modullar), build kerak emas |
| Sayt (lid formasi) | `frontend/` | Formadan kelgan so'rov CRM'ga "Yangi" bo'lib tushadi |
| Telegram bot | `bot/` | grammY: xodimlarga vazifalar, rahbarga hisobot va xarid tasdig'i |

## Ishga tushirish (Windows / macOS / Linux)

Kerak: **Node.js 22.13 yoki undan yangi** va **PostgreSQL 16+**. `backend/.env.example` ni `backend/.env` ga ko'chirib, `DATABASE_URL` ni sozlang.

```bash
cd C:\Users\user\Desktop\airoconcept
npm run setup      # paketlarni o'rnatadi va bo'sh bazaga demo ma'lumotlarni yozadi
npm run dev        # serverni ishga tushiradi
```

Keyin brauzerda:

- Admin panel: http://localhost:4000/admin
- Sayt (lid formasi): http://localhost:4000/
- API holati: http://localhost:4000/api/health

### Demo hisoblar (parol hammasida: `demo1234`)

| Email | Rol | Ko'radigan panellar |
|---|---|---|
| ega@airoconcept.uz | Rahbar | CRM, ERP, Koordinator + xaridni tasdiqlash |
| sotuv@airoconcept.uz | Sotuv menejeri | CRM |
| hisob@airoconcept.uz | Buxgalter | ERP (xaridni faqat rahbar tasdiqlaydi) |
| koordinator@airoconcept.uz | Koordinator | Koordinator |
| bobur | Ishchi | Mening vazifalarim |
| jahongir | Sotuv (faolsizlantirilgan) | Kira olmaydi — faolsizlantirishni sinash uchun |

Kirishda login, email yoki telefon raqami ishlatiladi.

`npm run seed` faqat bo'sh bazada ishlaydi; mavjud ma'lumotlarni o'chirmaydi.

> `sir.airoconcept.uz` dagi production hisoblari demo parollardan foydalanmaydi. Server ma'lumotlarini saqlash va GitHub'dan avtomatik yangilash tartibi `deploy/README.md` da yozilgan.

### Telegram bot va WebApp

Xodimlar tizimga Telegram orqali ulanadi:

1. Xodim botda **/start** bosadi → "So‘rovingiz rahbarga yuborildi, kuting" xabari chiqadi (xohlasa telefon raqamini ham yuboradi). Rahbarga Telegram'da bildirishnoma boradi.
2. Rahbar admin panelda **Xodimlar → Telegram orqali kirish so‘rovlari** blokida **Ruxsat berish** ni bosadi: rol, ruxsatlar, login va parolni belgilaydi (yoki so‘rovni mavjud xodimga bog‘laydi).
3. Bot xodimga login, parol va **«Panelni ochish»** tugmasini yuboradi. Chat menyusida ham doimiy «Panel» tugmasi paydo bo‘ladi.
4. Telegram ichida panel **parolsiz** ochiladi — xodim Telegram ID orqali taniladi (initData imzosi serverda tekshiriladi). Brauzerdan (my.airoconcept.uz) kirilsa — login va parol bilan.
5. Rahbar xodimni faolsizlantirsa, Telegram'da ham, brauzerda ham kirish darhol yopiladi va xodimga xabar boradi.

Sozlash (faqat adminka orqali):

1. Telegram'da @BotFather → `/newbot` → token oling.
2. Adminka → **Sozlamalar** → bot tokenini kiriting → **Saqlash va tekshirish**. Token Telegram'da tekshiriladi, bazada saqlanadi va bot **backend ichida** darhol ishga tushadi (alohida jarayon yoki `.env` kerak emas). WebApp manzilini ham shu yerda o'zgartirish mumkin (standart: `https://my.airoconcept.uz/admin/`).
3. O'zingiz botda /start bosing va so'rovni Xodimlar bo'limida o'z akkauntingizga bog'lang — yangi so'rovlar haqida xabarlar sizga keladi.

Sozlamalar bo'limi faqat "Tizim sozlamalari" ruxsati borlarga (rahbar) ko'rinadi. Token adminkada to'liq ko'rsatilmaydi. `backend/.env` dagi `BOT_TOKEN` faqat zaxira: adminkada token bo'lmasa ishlatiladi.

Botni alohida jarayon sifatida ishlatish ham mumkin (`npm run bot`, `bot/.env`) — bunda backend'da `BOT_IN_BACKEND=0` qo'ying, aks holda bitta token bilan ikki bot ishlab, Telegram 409 xato beradi.

Lokal kompyuterda Telegram WebApp ishlamaydi (Telegram faqat HTTPS manzilni ochadi) — WebApp'ni serverda sinang.

## Xodimlar va ruxsatlar

Rahbar **Xodimlar** bo'limida:

- yangi xodim qo'shadi: ism, lavozim, rol, telefon, login va parol (parolni tizim o'zi yaratib beradi, nusxa olish tugmasi bor);
- har bir xodimga alohida ruxsat beradi: CRM, ERP, Koordinator, Mening vazifalarim, Xarid tasdig'i, Xodimlar boshqaruvi (rol tanlanganda standart ruxsatlar taklif qilinadi);
- parolni almashtiradi yoki logini yo'q ishchiga login-parol beradi;
- xodimni **faolsizlantiradi / faollashtiradi**. Faolsizlantirilgan xodim kira olmaydi, ochiq sessiyalari darhol yopiladi, Telegram bot ham ishlamaydi. Ma'lumotlari, vazifalari va tarixi saqlanib qoladi.

Himoya: rahbar o'zini faolsizlantira olmaydi, tizimda kamida bitta faol rahbar qoladi, parol almashtirilsa eski sessiyalar bekor bo'ladi, har bir o'zgarish audit log'ga yoziladi. Mavjud bazaga kerakli ustunlar server ishga tushganda avtomatik qo'shiladi (`schema.sql` oxiridagi migratsiya).

## Tuzilishi

```
airoconcept/
├─ backend/
│  ├─ src/server.js            Express ilova, statik admin va sayt
│  ├─ src/config.js            Sozlamalar (.env)
│  ├─ src/auth.js              Login, JWT, rollar va ruxsatlar
│  ├─ src/domain.js            Biznes qoidalari (kechikish, qarz, kassa, oy natijasi)
│  ├─ src/events.js            Hodisalar, audit log, real vaqt (SSE)
│  ├─ src/agent/brain.js       AI agent: kuzatish → tavsiya → bajarish
│  ├─ src/routes/              crm.js, erp.js, coord.js, users.js, misc.js (auth, agent, sayt, bot)
│  └─ src/db/                  PostgreSQL sxemasi, ulanish va demo ma'lumotlar
├─ admin/                      Boshqaruv paneli: CRM, ERP, Koordinator, Mening vazifalarim, Xodimlar
├─ frontend/                   Mijozlar uchun sayt va lid formasi
└─ bot/                        Telegram bot
```

## AI agent nima qiladi

Agent har 60 soniyada va har bir o'zgarishdan keyin tizimni ko'zdan kechiradi:

| Holat | Agent harakati | Kim tasdiqlaydi |
|---|---|---|
| Lid 1 kundan ko'p javobsiz | Javob yuborishni taklif qiladi | Sotuv / rahbar |
| Issiq lid "Aloqa" bosqichida | O'lchovga yozadi, o'lchovchiga vazifa beradi | Sotuv / rahbar |
| Lid "Shartnoma"ga o'tdi | ERP'da buyurtma ochadi, dizaynerga loyiha vazifasi | Sotuv / rahbar |
| Material minimal qoldiqdan kam | Xarid so'rovi yaratadi | **Faqat rahbar** (pul chiqimi) |
| To'lov muddati o'tgan | Menejerga eslatish vazifasini ochadi | Buxgalter / rahbar |
| Vazifa kechikmoqda | Xodimga eslatadi, muddatni ko'chiradi | Koordinator / rahbar |

Har bir harakat (odamniki ham, agentniki ham) `audit_log` jadvaliga yoziladi: `GET /api/agent/audit` (rahbar uchun).

Hozir agent qoidalar asosida ishlaydi: internet va pullik API kerak emas. LLM (Claude/GPT) ulanganda matn yozish va qaror qabul qilish `brain.js` ichiga qo'shiladi. Harakatlar baribir shu `execute()` orqali, rollar va audit bilan cheklangan holda bajariladi.

## Asosiy API

```
POST  /api/auth/login                      {email, password} → {token, user}
GET   /api/crm/board                       voronka, lidlar, KPI
POST  /api/crm/leads                       yangi lid
PATCH /api/crm/leads/:id                   bosqich, summa, izoh...
GET   /api/erp/overview                    kassa, qarz, buyurtmalar, ombor, xaridlar
POST  /api/erp/transactions                kirim (+) / chiqim (−)
POST  /api/erp/orders/:id/payments         to'lov qabul qilish
PATCH /api/erp/orders/:id                  buyurtma bosqichi
POST  /api/erp/purchases/:id/approve       xaridni tasdiqlash (rahbar)
GET   /api/erp/export/orders.csv           Excel uchun eksport
GET   /api/coord/overview                  bosqichlar, vazifalar, yuklama, agent xulosasi
POST  /api/coord/tasks                     vazifa berish
PATCH /api/coord/tasks/:id                 {done: true}
GET   /api/coord/my-tasks                  xodimning o'z vazifalari
GET   /api/users                           xodimlar ro'yxati, rollar, ruxsatlar
POST  /api/users                           xodim yaratish {name, title, role, phone, login, password, permissions}
PATCH /api/users/:id                       tahrirlash, ruxsatlar, {active: false|true}
POST  /api/users/:id/password              parol berish / almashtirish
GET   /api/users/requests                  Telegram kirish so'rovlari
POST  /api/users/requests/:id/approve      ruxsat berish (yangi xodim yoki mavjudga bog'lash)
POST  /api/users/requests/:id/reject       rad etish
POST  /api/auth/telegram                   {initData} — Telegram WebApp orqali kirish
GET   /api/settings/telegram               bot holati (token yashirilgan)
PUT   /api/settings/telegram               {token?, webappUrl?} — tekshirib saqlash, botni qayta ishga tushirish
DELETE /api/settings/telegram              botni uzish
GET   /api/agent/suggestions               agent tavsiyalari
POST  /api/agent/suggestions/:id/execute   tavsiyani bajarish
POST  /api/public/leads                    saytdan lid (ochiq)
```

## Production'ga chiqarishdan oldin

- `backend/.env` da `JWT_SECRET` va `BOT_API_KEY` ni uzun tasodifiy qiymatga almashtiring, `NODE_ENV=production`.
- Demo parollarni o'zgartiring yoki demo hisoblarni o'chiring.
- Nginx + HTTPS orqasiga qo'ying va PostgreSQL bazasini muntazam zaxiralang.
