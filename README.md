# Airoconcept — CRM · ERP · Koordinator (AI agent boshqaruvida)

Buyurtmaga mebel ishlab chiqaruvchi biznes uchun boshqaruv tizimi. Hamma narsa JavaScript'da.

| Qism | Papka | Texnologiya |
|---|---|---|
| Backend + REST API | `backend/` | Node.js 22+, Express 5, JWT, rollar (RBAC) |
| Ma'lumotlar bazasi | `backend/data/airoconcept.db` | SQLite (Node'ga o'rnatilgan `node:sqlite`, qo'shimcha o'rnatish shart emas) |
| AI agent | `backend/src/agent/brain.js` | Tizimni kuzatadi, tavsiya beradi, tasdiqlansa bajaradi |
| Real vaqt | `/api/events` | Server-Sent Events: o'zgarish bo'lsa, panel o'zi yangilanadi |
| Admin panel | `admin/` | Oddiy JS (ES modullar), build kerak emas |
| Sayt (lid formasi) | `frontend/` | Formadan kelgan so'rov CRM'ga "Yangi" bo'lib tushadi |
| Telegram bot | `bot/` | grammY: xodimlarga vazifalar, rahbarga hisobot va xarid tasdig'i |

## Ishga tushirish (Windows / macOS / Linux)

Kerak: **Node.js 22.13 yoki undan yangi** (tavsiya: Node 24 LTS) — https://nodejs.org

```bash
cd C:\Users\user\Desktop\airoconcept
npm run setup      # paketlarni o'rnatadi va demo ma'lumotlarni bazaga yozadi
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

Demo ma'lumotlarni boshlang'ich holatga qaytarish: `npm run seed` (bazadagi hamma narsa o'chadi).

> `sir.airoconcept.uz` dagi production hisoblari demo parollardan foydalanmaydi. Server ma'lumotlarini saqlash va GitHub'dan avtomatik yangilash tartibi `deploy/README.md` da yozilgan.

### Telegram bot (ixtiyoriy)

1. @BotFather'dan token oling.
2. `bot/.env.example` → `bot/.env` nusxa oling, `BOT_TOKEN` ni yozing.
3. Backend ishlab turgan holda alohida oynada: `npm run bot`
4. Botda /start → telefon raqamini yuboring. Demo raqamlar: rahbar `+998901000001`, Bobur (sex) `+998901000011`, Akmal (o'lchovchi) `+998901000014`.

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
│  ├─ src/routes/              crm.js, erp.js, coord.js, misc.js (auth, agent, sayt, bot)
│  └─ src/db/                  schema.sql, index.js, seed.js (demo ma'lumotlar)
├─ admin/                      Boshqaruv paneli (login + 3 panel)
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
GET   /api/agent/suggestions               agent tavsiyalari
POST  /api/agent/suggestions/:id/execute   tavsiyani bajarish
POST  /api/public/leads                    saytdan lid (ochiq)
```

## Production'ga chiqarishdan oldin

- `backend/.env` da `JWT_SECRET` va `BOT_API_KEY` ni uzun tasodifiy qiymatga almashtiring, `NODE_ENV=production`.
- Demo parollarni o'zgartiring yoki demo hisoblarni o'chiring.
- Nginx + HTTPS orqasiga qo'ying, `backend/data/` papkasini muntazam zaxiralang.
- Ko'p foydalanuvchi va katta hajm uchun PostgreSQL'ga o'tkazish: SQL so'rovlar `backend/src/db/` va route fayllarida jamlangan.
