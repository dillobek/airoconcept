# AIRO concept — interyer va mebel platformasi (ERP + CRM)

Karobka uylarni mebel bilan jihozlash va interyer dizayn kompaniyasi uchun: backend, veb-sayt, CRM, Telegram hisob-kitob boti va chizmani tanish servisi. Mobil ilova bu repozitoriyda yo'q — u shu API'ga ulanadi.

## Tarkib

| Papka | Nima | Texnologiya | Port |
| --- | --- | --- | --- |
| `packages/core` | Umumiy biznes mantiq: pul, smeta, buyurtma holatlari, avtomatik qoidalar, OTP, bot parseri, kalkulyatorlar, 3D sahna tekshiruvi | TypeScript (kutubxonasiz) | — |
| `apps/api` | Backend: kirish (SMS-OTP), katalog, loyiha va 3D sahna, buyurtma, smeta, vazifalar, avtomatlashtirish, to'lovlar, moliya, fayllar, audit | NestJS, PostgreSQL (Prisma), Redis (BullMQ) | 4000 |
| `apps/web` | Mijoz sayti: bosh sahifa, katalog, kirish, 3D studiya, buyurtma, loyihalarim | Next.js 15, React Three Fiber | 3000 |
| `apps/admin` | Yagona ERP + CRM: bosh panel, buyurtmalar, smeta, vazifalar, katalog, sex topshiriqlari va spetsifikatsiya, ombor, ta'minot, moliya, ish haqi, xodimlar, rollar va huquqlar, avtomatik qoidalar | Next.js 15 | 3001 |
| `apps/bot` | Telegram hisob-kitob boti: kirim-chiqim matn bilan, kassa, qarzlar, loyiha foydasi, tasdiq, kalkulyator, kunlik hisobot | grammY | — |
| `services/plan-recognition` | DXF chizmadan xonalarni ajratish | Python, FastAPI, ezdxf | 8000 |

## Ishga tushirish (development)

Talablar: Node.js 22+, pnpm 9, Docker.

```bash
cp .env.example .env            # va barcha CHANGE_ME qiymatlarni almashtiring
docker compose up -d postgres redis minio
pnpm install
pnpm --filter @ip/core build
pnpm --filter @ip/api prisma:generate
pnpm --filter @ip/api prisma:migrate:dev --name init
OWNER_NAME="Sohibjon" OWNER_USERNAME=admin OWNER_PASSWORD="kuchli-parol" pnpm db:seed
pnpm dev                        # api :4000, web :3000, admin :3001, bot
```

`pnpm install` birinchi marta `pnpm-lock.yaml` yaratadi — uni git'ga qo'shing: Docker build aynan shu faylga qarab o'rnatadi (`--frozen-lockfile`).

MinIO konsolida (`http://127.0.0.1:9001`) `interyer` bucket yarating va `public/` papkasini ochiq o'qishga ruxsat bering (mahsulot rasmlari va 3D modellar uchun). `private/` yopiq qoladi.

Development rejimida `SMS_PROVIDER=console` — SMS kod API logida chiqadi.

## Testlar

```bash
pnpm --filter @ip/core test     # pul, OTP, holatlar, smeta, qoidalar, parser, kalkulyator, sahna — 9 ta test
pnpm --filter @ip/bot test      # tasdiqlash navbati, tezlik cheklovi — 4 ta test
cd services/plan-recognition && python -m unittest   # geometriya — 5 ta test
```

## Asosiy oqim

1. Mijoz saytda SMS kod bilan kiradi va xona yaratadi (o'lcham yoki DXF chizma).
2. 3D studiyada katalogdagi mebellarni qo'yadi, devor va polni tanlaydi. Narx serverda hisoblanadi.
3. Buyurtma beradi. Qoidalar o'lchovchini avtomatik tayinlaydi, mijozga SMS va xodimga Telegram xabar yuboradi.
4. O'lchovdan keyin menejer CRM'da smeta yaratadi. Mijoz yoki menejer uni tasdiqlaydi, keyin shartnoma bosqichi keladi.
5. Payme yoki Click orqali avans tushadi. Buyurtma avtomatik "Avans to'landi" ga o'tadi, sex va ta'minotga vazifa ketadi.
6. Ombor, yetkazish va o'rnatish bosqichlaridan keyin mijoz aktni imzolaydi va qolgan to'lov yopiladi.
7. Har bir xarajat botga yoziladi, shuning uchun har bir buyurtmaning sof foydasi `/loyiha 1042` bilan ko'rinadi.

Koordinator ishini `packages/core/src/automation.ts` dagi qoidalar bajaradi. Rahbar ularni CRM'dagi "Avtomatik qoidalar" bo'limida yoqadi, o'chiradi va kechikishini sozlaydi. Har 10 daqiqada muddati o'tgan vazifalar rahbarga ko'tariladi.

## API qisqacha

| Marshrut | Kim |
| --- | --- |
| `POST /auth/otp/request`, `/auth/otp/verify`, `/auth/refresh`, `/auth/logout`, `GET /auth/me` | hamma |
| `GET /catalog/products`, `/catalog/products/:slug`, `/catalog/categories`, `/catalog/materials` | ochiq |
| `POST/PATCH /catalog/admin/...` | rahbar, menejer, ta'minot |
| `POST /projects`, `GET /projects/mine`, `PUT /projects/:id/rooms/:roomId/scene`, `GET /projects/:id/estimate-preview` | mijoz (o'ziniki), xodim |
| `POST /orders`, `GET /orders`, `GET /orders/:id`, `POST /orders/:id/transition` | rolga qarab |
| `POST /orders/:id/estimates`, `/estimates/:v/approve`, `/acceptance`, `PATCH /orders/:id/assign` | rolga qarab |
| `GET/PATCH /tasks` | xodimlar |
| `/finance/*` (CRM), `/internal/finance/*` (bot) | rahbar, buxgalter, menejer, prorab, ta'minot |
| `POST /payments/payme`, `/payments/click/prepare`, `/payments/click/complete` | to'lov tizimlari |
| `POST /files/uploads`, `GET /files/:id/url` | kirgan foydalanuvchi |
| `GET/PATCH /automation/rules`, `/staff` | rahbar |
| `POST /auth/staff/login`, `/auth/staff/2fa`, `/auth/staff/change-password` | xodimlar (login + parol; rahbar/buxgalter/omborchiga Telegram kod) |
| `GET /access/me`, `GET /access/matrix`, `PUT /access/roles/:role`, `PUT /access/roles/:role/reset` | o'zi / rahbar |
| `GET /erp/dashboard` | `dashboard.view` |
| `/erp/warehouses`, `/erp/items`, `/erp/moves`, `/erp/moves/{receipt,issue,transfer,adjust}` | `inventory.*` |
| `/erp/suppliers`, `/erp/purchase-orders`, `.../:id/{order,receive,cancel}`, `/erp/purchase-suggestions` | `purchasing.*` |
| `/erp/products`, `/erp/bom/:productId`, `/erp/work-orders`, `.../:id/{advance,assign,cancel}`, `/erp/orders/:id`, `/erp/orders/:id/reserve` | `production.*`, `orders.*` |
| `/erp/payroll/{rates,balances,entries}`, `GET /erp/payroll/me` | `payroll.*` / har bir xodim o'zinikini |
| `GET /coord/day`, `/coord/handoffs`, `/coord/risks`, `POST/PATCH /coord/events`, `/coord/vehicles`, `PATCH /coord/orders/:id/due` | `coordination.*` |
| `GET /coord/mine`, `GET /erp/work-orders/mine`, `GET /erp/badges` | har bir xodim o'zinikini |
| `GET /team/overview`, `PATCH /team/:id/leave` | `staff.manage`, `payroll.view` |

## ERP + CRM bitta tizim

Bitta baza, bitta API, bitta admin panel. Buyurtma (CRM) va ishlab chiqarish/ombor (ERP) avtomatik bog'langan:

1. Smeta tasdiqlanib **avans tushadi** → buyurtma asosida yasaladigan (`CUSTOM`) mebel uchun sex topshirig'i ochiladi; tayyor mebel (`READY_MADE`) omborda buyurtmaga band qilinadi. Yetmasa — ta'minotchiga vazifa va Telegram xabar.
2. Sex topshirig'ini **boshlash** → spetsifikatsiya (BOM) × soni ombordan yechiladi; yetmasa — qaysi material qancha kamligi bilan rad. Buyurtma "Ishlab chiqarishda" ga o'tadi.
3. Har bir bosqich (bichish, kromka, yig'ish, pardoz) tugaganda biriktirilgan ustaga **ishbay haq** yoziladi (bir marta).
4. **Tayyor** → mahsulot material tannarxi bilan omborga kiradi va buyurtmaga band qilinadi. Hamma topshiriq tayyor bo'lsa buyurtma "Omborda tayyor".
5. **Yetkazildi** → bron ombordan chiqim; **bekor** → bron bo'shatiladi, topshiriqlar to'xtatiladi.
6. Buyurtma foydasi = to'lovlar − xarajatlar − tovar/material tannarxi − sex ishbay haqi.

Qoldiq har amalda qator qulfi (`SELECT … FOR UPDATE`) bilan o'zgaradi — bir vaqtdagi ikki chiqim qoldiqni manfiy qila olmaydi. Harakatlar o'chirilmaydi; tuzatish — alohida "Inventarizatsiya" harakati, sababi bilan.

### Koordinator

"Kun rejasi" — o'lchovchi, dizayner, montajchi, haydovchi va mashinalar bo'yicha soatlik jadval (08:00–19:00, Toshkent vaqti).

- Bo'sh joyni bosish → yangi tadbir (o'lchov, dizayn, uchrashuv, yetkazish, montaj, ta'minot reysi). Xodimga Telegram xabar boradi.
- Bir odam yoki mashina bir vaqtda ikki joyga tayinlansa — ogohlantirish ("Baribir saqlash" bilan ongli ravishda). Ta'tildagi xodimga tayinlab bo'lmaydi.
- O'lchov tadbiri buyurtmaning o'lchov vaqti va o'lchovchisini yangilaydi, "Buyurtma berildi" → "O'lchov belgilandi".
- "Bosqichlar orasida topshirish": holatida belgilangan muddatdan ko'p turgan buyurtmalar (masalan, tayyor mebel 24 soatdan beri yetkazishga rejalashtirilmagan).
- "Muddat xavfi": buyurtma kartasida "Topshirish muddati" belgilangan buyurtmalar — sex kechikishi, xarid kutilishi yoki tadbirga odam yo'qligi hisobga olinadi.
- Xodim telefonda "Mening kunim" sahifasida o'z tashriflari, sex topshiriqlari va hisobidagi pulni ko'radi, "Bajarildi" / "Keyingi bosqich" ni bosadi.

### Rollar va huquqlar

Huquq = `modul.amal` (masalan `inventory.adjust`, `cost.view`, `finance.approve`). Har bir rolning standart to'plami `packages/core/src/permissions.ts` da; rahbar "Rollar va huquqlar" sahifasida o'zgartiradi (audit jurnaliga yoziladi). Rahbar huquqlari o'zgarmaydi, `roles.manage` faqat rahbarda. Server har bir so'rovda tekshiradi; menyudagi yashirish — faqat qulaylik.

### Xodim kirishi

- Rahbar "Xodimlar" bo'limida login va vaqtinchalik parol beradi → xodim birinchi kirishda o'z parolini o'rnatadi.
- Parol: kamida 12 belgi, keng tarqalgan parollar va ism/login rad etiladi; scrypt bilan saqlanadi.
- 5 marta noto'g'ri → 15 daqiqa blok (har safar ikki baravar, ko'pi bilan 24 soat), rahbarga xabar.
- Rahbar, buxgalter, omborchi: Telegram'ga 6 xonali kod (ikkinchi bosqich). Telegram ulanmagan bo'lsa — faqat parol; ulashni tavsiya qilamiz.

## Dizayn

Asosiy rang logodan: `#119887` (AIRO concept). Admin panel: to'q yashil-feruza yon menyu (`#073f38`), feruza tugmalar; sayt ham shu ranglarda. Logo: `apps/admin/public/logo.png`, `apps/web/public/logo.png`.

Mobil ilova `X-Client: mobile` sarlavhasi bilan kiradi va tokenlarni javob tanasida oladi (`Authorization: Bearer`). Sayt va CRM httpOnly cookie ishlatadi.

## Hali qilinmagan (keyingi bosqichlar)

- Rasm va PDF rejalarni tanish (neyron tarmoq), butun uyni 3D'da ko'rish (MVP-2)
- Dizayn moduli: brif, konsepsiya, render tasdiqlash (MVP-2)
- Xodimlar mobil ilovasi, push xabarlar (FCM)
- Ta'mir moduli, telefoniya, kengaytirilgan analitika, AR, real render (V3)
- 1C bilan integratsiya (rasmiy buxgalteriya va soliq 1C'da qoladi; tizim kirim/chiqim va sotuvlarni eksport qiladi)
- Shtrix-kod/QR bilan ombor, bir nechta filial bo'yicha hisobot
- Chek suratidan summani o'qish (OCR), botda ish haqi qoldig'ini ko'rish (bot v2)

Xavfsizlik: [SECURITY.md](SECURITY.md).
