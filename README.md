# Airoconcept — CRM · ERP · Koordinator (AI agent boshqaruvida)

Buyurtmaga mebel ishlab chiqaruvchi biznes uchun boshqaruv tizimi. Hamma narsa JavaScript'da.

| Qism | Papka | Texnologiya |
|---|---|---|
| Backend + REST API | `backend/` | Node.js 22+, Express 5, JWT, rollar (RBAC) |
| Ma'lumotlar bazasi | PostgreSQL 16+ | `DATABASE_URL` orqali ulanadi; ma'lumotlar Git checkout'dan tashqarida saqlanadi |
| AI agent | `backend/src/modules/ai/brain.js` | Tizimni kuzatadi, tavsiya beradi, tasdiqlansa bajaradi |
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

### Telegram bot va ikkita WebApp

Bitta bot, ikki xil foydalanuvchi va **ikkita alohida ilova**:

| | Mijozlar ilovasi | Xodimlar paneli |
|---|---|---|
| Manzil | `https://sir.airoconcept.uz/app/` (`frontend/app/`) | `https://my.airoconcept.uz/admin/` (`admin/`) |
| Kim ochadi | Botda oddiy **/start** bosgan har kim | Faqat rahbar ruxsat bergan xodimlar |
| Bot havolasi | `t.me/<bot>` | `t.me/<bot>?start=xodim` |
| Nima qiladi | Bepul o'lchovga so'rov (CRM'ga "Yangi" lid bo'lib tushadi), so'rov va buyurtmalar holati, to'lov va qoldiq | CRM, ERP, Koordinator, vazifalar — ruxsatlarga qarab |
| Kirish | Telegram ID orqali avtomatik | Telegram ichida avtomatik, brauzerda login-parol |

Mijozlar ilovasining tokeni xodimlar API'siga o'tmaydi va aksincha. Mijozning buyurtmalari unga bog'langan so'rov yoki Telegram orqali o'z kontakti tasdiqlangan telefon raqami bo'yicha topiladi. Buyurtma bosqichi o'zgarganda yoki to'lov qabul qilinganda mijozga Telegram'da xabar boradi. Mijozdan yangi so'rov kelsa, CRM ruxsati bor xodimlarga xabar boradi.

Xodimlar uchun oqim:

1. Xodim **xodimlar havolasi** orqali /start bosadi → "So‘rovingiz rahbarga yuborildi, kuting" xabari chiqadi. Rahbarga bildirishnoma boradi.
2. Rahbar **Xodimlar → Telegram orqali kirish so‘rovlari** blokida **Ruxsat berish** ni bosadi: rol, ruxsatlar, login va parol (yoki mavjud xodimga bog‘lash).
3. Bot xodimga login, parol va **«Panelni ochish»** tugmasini yuboradi.
4. Xodim botda **🔐 Login/parol** (yoki /parol) orqali login va parolini o'zi o'zgartiradi. Parol ikki marta so'raladi, parol yozilgan xabarlar chatdan darhol o'chiriladi, boshqa qurilmalardagi sessiyalar yopiladi.
5. Rahbar xodimni faolsizlantirsa, Telegram'da ham, brauzerda ham kirish darhol yopiladi.

Sozlash (faqat adminka orqali):

1. Telegram'da @BotFather → `/newbot` → token oling.
2. Adminka → **Sozlamalar** → bot tokenini kiriting → **Saqlash va tekshirish**. Shu yerda ikkala ilova manzili va ikkala bot havolasi (mijozlar/xodimlar) ko'rsatiladi. Token Telegram'da tekshiriladi, bazada saqlanadi va bot **backend ichida** darhol ishga tushadi (alohida jarayon yoki `.env` kerak emas). WebApp manzilini ham shu yerda o'zgartirish mumkin (standart: `https://my.airoconcept.uz/admin/`).
3. O'zingiz botning xodimlar havolasi (`?start=xodim`) orqali kiring va so'rovni Xodimlar bo'limida o'z akkauntingizga bog'lang — yangi so'rovlar haqida xabarlar sizga keladi.

Sozlamalar bo'limi faqat "Tizim sozlamalari" ruxsati borlarga (rahbar) ko'rinadi. Token adminkada to'liq ko'rsatilmaydi. `backend/.env` dagi `BOT_TOKEN` faqat zaxira: adminkada token bo'lmasa ishlatiladi.

Botni alohida jarayon sifatida ishlatish ham mumkin (`npm run bot`, `bot/.env`) — bunda backend'da `BOT_IN_BACKEND=0` qo'ying, aks holda bitta token bilan ikki bot ishlab, Telegram 409 xato beradi.

### Rahbar boti (alohida bot)

Ikkita **alohida** bot ishlaydi:

| Bot | Kim uchun | Token |
|---|---|---|
| Xodimlar va mijozlar boti | Mijozlar (buyurtma ilovasi), xodimlar (vazifalar, panel, login/parol) | Sozlamalar → Telegram bot |
| **Rahbar boti** | Faqat rahbar va super adminlar | Sozlamalar → Rahbar boti (yoki `.env` dagi `BOSS_BOT_TOKEN`) |

Rahbar boti uchun @BotFather'da **yangi** bot oching. Kirish login-parolsiz, Telegram ID bo'yicha: kishi botda `/start` bosadi → so'rov rahbarga boradi (rahbar botida «👑 Rahbar botiga kirish so'rovi» kartochkasi va adminkada **Xodimlar → kirish so'rovlari** blokida «👑 Rahbar boti» belgisi bilan). Faqat rahbar (owner) hal qiladi: **mavjud xodimga bog'lash** (o'zini ham) yoki **yangi super admin** — ikkalasida ham super admin huquqi beriladi va kishiga botda xabar keladi. Rad etilsa, 24 soatdan keyin qayta so'rash mumkin. Telegram hisobi allaqachon super admin xodimga bog'langan bo'lsa, `/start` darhol menyuni ochadi. Rahbarning o'zi birinchi marta adminkadan tasdiqlaydi. Har bir bosishda huquq qayta tekshiriladi: super admin huquqi olib qo'yilsa yoki xodim faolsizlantirilsa, bot darhol ishlamay qoladi.

**Boshqaruv (o'zgartirishlar bot orqali):**

| Tugma | Nima qiladi |
|---|---|
| 📥 Tasdiqlashlar | Xarid so'rovlari, AI agent tavsiyalari, yangi xodimlarning kirish so'rovlari — ✅/✖️ bilan. Kirish so'rovida rol tanlanadi; login va parol xodimga xodimlar botida avtomatik yuboriladi |
| 👥 Xodimlar | Faollashtirish/faolsizlantirish, rolni o'zgartirish, ruxsatlarni yoqish/o'chirish, yangi parol berish |
| ⚙️ Sozlamalar | AI ni yoqish/o'chirish, kunlik hisobot vaqti, AI yo'riqnomasi, hisobotni hozir yuborish, xodimlar boti tokenini almashtirish (faqat rahbar) |
| 🔔 Ogohlantirishlar | Qaysi toifalar kelishini tanlash: tasdiqlash so'rovlari, CRM, moliya, vazifalar, xodimlar, AI agent, reklama, sozlamalar |

**Ogohlantirishlar.** Tasdiq kerak bo'lgan har narsa (xarid, agent tavsiyasi, kirish so'rovi) darhol tugmalari bilan keladi. Tizimdagi boshqa o'zgarishlar (kim nima qildi) 20 soniyalik to'plam bo'lib bitta xabarda keladi. O'zingiz qilgan o'zgarishlar sizga kelmaydi. Kunlik hisobot ham rahbar botiga keladi. Rahbar boti ulanmagan bo'lsa, eski tartib ishlaydi: xabarlar xodimlar botiga boradi.

Himoya adminkadagi bilan bir xil: rahbar o'zini faolsizlantira olmaydi, kamida bitta faol rahbar qoladi, rahbar rolini va super admin huquqini faqat rahbar beradi. Har bir o'zgarish audit log'ga «(rahbar boti)» belgisi bilan yoziladi.

**AI bo'limlari:**

| Tugma | Nima qiladi |
|---|---|
| 🎬 Ssenariy | Mavzu yozasiz, **Claude Opus 5.5** Reels/TikTok uchun 30–60 soniyalik ssenariy yozadi (hook, sahnalar, post matni, xeshteglar) |
| 🎥 Video yasash | Kliplarni yuborasiz (10 tagacha, har biri 20 MB gacha) → **Claude Opus 5.5** kadrlarni ko'rib montaj rejasini tuzadi (eng yaxshi bo'laklar, tartib, ekrandagi yozuvlar) → ffmpeg vertikal 9:16 video yig'adi → tayyor video va post matni botga keladi |
| 💡 G‘oyalar | Claude Opus 5.5: lidlar va reklama ma'lumotlari asosida marketing va sotuv g'oyalari (mavzu ixtiyoriy) |
| 📊 Umumiy hisobot | Kunlik AI hisobot (kassa, qarz, lidlar, xavflar, ertangi ishlar) |
| 📈 Meta hisobot | Claude Opus 5.5: Meta Ads kampaniyalarini yangilab, xarajat, lid narxi va tavsiyalar bilan tahlil |
| 🤖 AI bilan suhbat | Agent bilan erkin suhbat; agent taklif qilgan harakatlar tugma bilan tasdiqlanadi (/bekor — yakunlash) |
| 👑 Super adminlar | Ro'yxat; rahbar xodimni bosib super admin qiladi yoki huquqni olib tashlaydi |

`superadmin` ruxsatini faqat **rahbar** (owner roli) beradi yoki olib tashlaydi: rahbar botida yoki adminkada (Xodimlar → ruxsatlar). Boshqa xodimlar ruxsatlarni tahrirlasa ham bu ruxsat o'zgarmaydi. AI javoblari fonda tayyorlanadi, shuning uchun bot boshqa foydalanuvchilar uchun to'xtab qolmaydi. AI ulanmagan bo'lsa, faqat «Umumiy hisobot» oddiy (qoidalar asosidagi) ko'rinishda ishlaydi.

**Claude Opus 5.5 ulanishi.** Ssenariy, video montaj, g'oyalar va Meta hisobot asosiy provayder qaysi bo'lishidan qat'i nazar doim `claude-opus-5-5` modelida ishlaydi:
- Adminka → Sozlamalar → AI ulanishlari → **Claude API** kaliti (tavsiya): rasmiy `@anthropic-ai/sdk` orqali, Claude video kadrlarini ko'radi;
- faqat **Claude obuna** (Pro/Max) ulangan bo'lsa ham ishlaydi, lekin obuna orqali Claude rasmlarni ko'rmaydi — montaj kliplar davomiyligiga qarab tuziladi.

**Video montaj uchun serverda** (bir marta):

```bash
sudo apt install -y ffmpeg fonts-dejavu-core
```

Ixtiyoriy `.env`: `FFMPEG_PATH`, `FFPROBE_PATH`, `VIDEO_FONT` (yozuvlar shrifti), `VIDEO_WORK_DIR` (standart: `/var/lib/airoconcept/video`). Montajlar navbat bilan, bittadan bajariladi; tayyor video 50 MB dan oshmasligi kerak (Telegram cheklovi).

Lokal kompyuterda Telegram WebApp ishlamaydi (Telegram faqat HTTPS manzilni ochadi) — WebApp'ni serverda sinang.

## Xodimlar va ruxsatlar

Rahbar **Xodimlar** bo'limida:

- yangi xodim qo'shadi: ism, lavozim, rol, telefon, login va parol (parolni tizim o'zi yaratib beradi, nusxa olish tugmasi bor);
- har bir xodimga alohida ruxsat beradi: CRM, ERP, Koordinator, Mening vazifalarim, Xarid tasdig'i, Xodimlar boshqaruvi (rol tanlanganda standart ruxsatlar taklif qilinadi);
- parolni almashtiradi yoki logini yo'q ishchiga login-parol beradi;
- xodimni **faolsizlantiradi / faollashtiradi**. Faolsizlantirilgan xodim kira olmaydi, ochiq sessiyalari darhol yopiladi, Telegram bot ham ishlamaydi. Ma'lumotlari, vazifalari va tarixi saqlanib qoladi.

Himoya: rahbar o'zini faolsizlantira olmaydi, tizimda kamida bitta faol rahbar qoladi, parol almashtirilsa eski sessiyalar bekor bo'ladi, har bir o'zgarish audit log'ga yoziladi. Mavjud bazaga kerakli ustunlar server ishga tushganda avtomatik qo'shiladi (`schema.sql` oxiridagi migratsiya).

## Dashboard

Rahbar uchun umumiy statistika (`Dashboard` ruxsati): oy kirimi va rejaga nisbati, oy natijasi, kassa, qarzdorlik, yangi lidlar (30 kun, oldingi davr bilan), konversiya (90 kun), faol buyurtmalar va o'rtacha chek, vazifalar. Grafiklar: 6 oylik kirim/chiqim (hover tooltip va jadval ko'rinishi), lidlar manbalari, sotuv voronkasi, xarajat tarkibi, buyurtma bosqichlari, menejerlar reytingi, so'nggi faoliyat.

## AI agent

Alohida **AI agent** bo'limi (`AI agent` ruxsati). Agentning ikki qatlami bor:

1. **Qoidalar** (doim ishlaydi, internetsiz): javobsiz lidlar, issiq lidlar, shartnomadan buyurtma, kam qolgan material, muddati o'tgan qarz, kechikkan vazifalar.
2. **AI miyasi** (LLM): **AI agent → Sozlamalar**'da provayder (Anthropic Claude yoki OpenAI-mos API), model va kalit kiritiladi. Shundan keyin:
   - **Suhbat**: rahbar oddiy tilda so'raydi ("bugun biznes qanday?", "kim kechikmoqda?", "Dilshodga ertaga vazifa ber"). Agent tizim ma'lumotlarini vositalar orqali o'qiydi (lidlar, buyurtmalar, vazifalar, ombor, moliya) va raqamlarni o'ylab topmaydi. Harakatlarni faqat **taklif** qiladi, ular suhbatda "Tasdiqlash" tugmasi bilan chiqadi.
   - **Javob qoralamasi**: javobsiz lid uchun mijozga yuboriladigan xabarni AI yozadi.
   - **Kunlik hisobot**: belgilangan vaqtda AI tahlil qilib, rahbarga Telegram orqali yuboradi.
   - **Biznes yo'riqnomasi**: agent tayanadigan qoidalar va ma'lumotlar (narxlar siyosati, muddatlar, muomala uslubi).
3. **Mustaqillik darajasi**: har bir harakat turi uchun "Tasdiq bilan", "Avtomatik" yoki "O'chiq". Xarid va pul chiqimi hech qachon avtomatik emas. Har bir harakat audit log'ga yoziladi.

AI kalit bazada saqlanadi va adminkada yashirilgan holda ko'rsatiladi. Kalitni faqat "Tizim sozlamalari" ruxsati borlar o'zgartira oladi.

## Demo ma'lumotlar

**Sozlamalar → Demo ma'lumotlar** (yoki `npm run demo -w backend`) 6 oylik tarix qo'shadi: ~100 lid, ~30 buyurtma, ~120 kassa yozuvi, vazifalar, Telegram mijozlari va agent faoliyati. Mavjud ma'lumotlarga tegmaydi. Har bir demo yozuv `is_demo = 1` bilan belgilanadi va **Demo ma'lumotlarni o'chirish** (`npm run demo -w backend -- --clear`) faqat ularni o'chiradi.

## Tuzilishi

Batafsil: [ARCHITECTURE.md](ARCHITECTURE.md) — har bir bo'lim qayerda, qaysi qoida qayerda hisoblanadi.

```
airoconcept/
├─ backend/src/
│  ├─ server.js                Ilovani yig'adi: bo'limlar routerlari, statik fayllar
│  ├─ core/                    Umumiy infratuzilma: config (.env, Toshkent vaqti), auth, events, telegram, bot-runner
│  ├─ rules/                   Biznes qoidalari: process.js (bosqichlar), domain.js, metrics.js (BARCHA hisob-kitob)
│  ├─ modules/                 Har bir bo'lim alohida papkada:
│  │  ├─ crm/                  lidlar, savdo jarayoni, voronka tahlili, mijozlar ilovasi
│  │  ├─ ads/                  reklama: Meta/Telegram kampaniyalari, UTM havolalar, qisqa redirect
│  │  ├─ production/           ERP: buyurtmalar, 13 bosqich, kassa, ombor, xaridlar
│  │  ├─ coord/                koordinator: vazifalar, jamoa, hisobot, kalendar
│  │  ├─ inbox/                Meta (Instagram/Facebook) yozishmalar
│  │  ├─ ai/                   AI agent, Claude/Codex ulanishlari
│  │  ├─ users/ dashboard/ settings/ system/
│  ├─ db/                      PostgreSQL sxemasi, ulanish, demo ma'lumotlar
│  └─ scripts/check-calcs.mjs  Hisob-kitoblar mosligini tekshirish (npm run check -w backend)
├─ admin/                      Boshqaruv paneli (har bo'lim — js/views/<bo'lim>.js)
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
POST  /api/client/auth                     {initData} — mijozlar ilovasi (alohida token)
GET   /api/client/me                       mijozning so'rovlari va buyurtmalari
POST  /api/client/requests                 mijozdan yangi so'rov -> CRM
GET   /api/settings/telegram               bot holati (token yashirilgan)
PUT   /api/settings/telegram               {token?, webappUrl?} — tekshirib saqlash, botni qayta ishga tushirish
DELETE /api/settings/telegram              botni uzish
GET   /api/dashboard                       umumiy statistika
GET   /api/ai                              AI holati, tavsiyalar, tarix, kunlik hisobot
POST  /api/ai/chat                         {message} — AI bilan suhbat (vositalar bilan)
PUT   /api/ai/config                       provayder, model, kalit, yo'riqnoma, mustaqillik
POST  /api/ai/report                       {send?} — kunlik hisobot (Telegram'ga yuborish)
POST  /api/settings/demo  · DELETE         demo ma'lumotlar qo'shish / o'chirish
GET   /api/agent/suggestions               agent tavsiyalari
POST  /api/agent/suggestions/:id/execute   tavsiyani bajarish
POST  /api/public/leads                    saytdan lid (ochiq)
```

## Production'ga chiqarishdan oldin

- `backend/.env` da `JWT_SECRET` va `BOT_API_KEY` ni uzun tasodifiy qiymatga almashtiring, `NODE_ENV=production`.
- Demo parollarni o'zgartiring yoki demo hisoblarni o'chiring.
- Nginx + HTTPS orqasiga qo'ying va PostgreSQL bazasini muntazam zaxiralang.
