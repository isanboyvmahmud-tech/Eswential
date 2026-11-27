# Essential AI Mentor — 4000 Essential English Words (Book 1)

Har 2 kunda **20 ta so'z** yodlatadigan, **ovoz va matn** orqali muloqot qiladigan hamda 20/20 topshirmaguningizcha **uzluksiz bildirishnoma (uvidavleniya)** yuboradigan doimiy ishlovchi veb-ilova.

## Asosiy imkoniyatlar
- **To'liq Essential 1 bazasi**: 30 ta Unit × 20 ta so'z = **600 ta so'z** (IPA talaffuz, o'zbekcha tarjima, sinonimlar, inglizcha izoh va misol gaplar bilan).
- **Ustoz AI (Muloqot + Imtihon + Ovoz)**:
  - **🎯 Imtihon (Aytib berish)**: 20 ta so'zni birma-bir inglizcha→o'zbekcha, o'zbekcha→inglizcha va gap to'ldirish usulida tekshiradi.
  - **🎙️ Ovozli muloqot**: Brauzer mikrofoni orqali so'zlarni ovozda aytib berish va AI talaffuzini eshitish.
  - **💬 Erkin suhbat**: O'zbek/ingliz tilida muloqot (ixtiyoriy Gemini API kaliti qo'shish imkoniyati bilan, kalitsiz ham 100% ishlaydi).
- **Tinch qo'ymaydigan bildirishnoma tizimi**:
  - 20/20 so'zni topshirmaguningizcha belgilangan oraliqda **Browser Notification / Web Push (PWA)**, **Ovozli signal**, va **Windows 10/11 Desktop Toast** bildirishnomalarini yuborib turadi.
  - Barcha 20 ta so'z topshirilgach bildirishnomalar darhol to'xtaydi va keyingi 2 kunlik sikl rejalashtiriladi.
## Telefondan kirish (Android & iPhone)
- Sayt ichidagi **📱 Telefondan kirish** tugmasini bosing — tayyor **QR kod** va ikkita havola ko'rinadi:
  1. **Global HTTPS Havola (`https://...trycloudflare.com`)** — istalgan internetdan (Wi-Fi / 4G/5G) ishlaydi, telefonda **Push uvidavleniya**, **PWA (Ilova sifatida o'rnatish)** va **Mikrofon** to'liq ishlaydi.
  2. **Lokal Wi-Fi Havola (`http://<KOMPYUTER-IP>:3737`)** — telefon va kompyuter bitta Wi-Fi da bo'lsa ishlaydi (kerak bo'lsa `scripts\allow-firewall.bat` ni bir marta ishga tushiring).

## Netlify + GitHub (24/7 Bulutli Deploy)
- `netlify.toml` (`publish = "public"`), `netlify/functions/api.mjs` (`@netlify/blobs` bilan holatni saqlaydi) va `netlify/functions/nag-cron.mjs` (`*/5 * * * *` har 5 daqiqada telefonga Web Push yuboradi) tayyorlangan.
- GitHub repozitoriyga push qilganingizda Netlify saytni avtomatik yangilaydi.

## Doimiy ishlash (Always-On)
- `npm start` yoki `scripts\start-essential.bat` orqali ishga tushiring (`http://localhost:3737`).
- Kompyuter yonganda fon rejimida avtomatik ishlashi uchun `scripts\enable-autostart.bat` ni ishga tushiring (o'chirish uchun `scripts\disable-autostart.bat`).
