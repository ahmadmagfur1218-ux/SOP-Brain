# Panduan Deploy NARA AI ke cPanel (Node.js 20.x — `naraai.biz.id`)

## 1. Persiapan Domain & SSL (di cPanel)
1. Pastikan domain `naraai.biz.id` sudah muncul di menu **Domains**.
2. Buka menu **SSL/TLS Status** → centang `naraai.biz.id` & `www.naraai.biz.id` → klik **Run AutoSSL** hingga status HTTPS aktif (wajib untuk PWA & fitur Rekam Mikrofon Meeting).

## 2. Build Paket Produksi (di Komputer / Laptop Lokal)
Jangan jalankan `vite build` di shared hosting agar RAM cPanel tidak penuh. Jalankan sekali di komputer lokal:

```bash
npm install
npm run build:cpanel
```

Perintah tersebut akan menghasilkan:
- Folder **`dist/`** (frontend produksi siap pakai)
- File **`server.cjs`** (backend produksi khusus Node.js 20 / cPanel Passenger)

## 3. Upload File ke Folder cPanel
1. Buka **File Manager** di cPanel → buat folder baru di root home, misalnya: `nara-ai` (atau pakai folder `naraai.biz.id`).
2. Kompres (`.zip`) dan upload **hanya file/folder berikut** lalu *Extract* ke dalam folder `nara-ai`:
   - `dist/`
   - `server.cjs`
   - `package.json`
   - `firebase-applet-config.json`
   - *(Opsional jika ingin menyertakan folder `data/` lama)*
   - **JANGAN** upload `node_modules/` atau `.env` lokal.

## 4. Buat Aplikasi di "Setup Node.js App" (cPanel)
Buka menu **Setup Node.js App → CREATE APPLICATION**, isi sebagai berikut:
- **Node.js version:** `20.20.2`
- **Application mode:** `Production`
- **Application root:** `nara-ai`
- **Application URL:** `naraai.biz.id` (kosongkan kotak kanan)
- **Application startup file:** `server.cjs`

Klik **CREATE**.

## 5. Isi Environment Variables (di halaman aplikasi yang baru dibuat)
Klik **+ ADD VARIABLE** dan masukkan variabel berikut:
- `NODE_ENV` = `production`
- `APP_URL` = `https://naraai.biz.id`
- `DATA_DIR` = `./data`
- `GEMINI_API_KEY` = *(API key Gemini Anda)*
- `RBAC_SESSION_SECRET` = *(teks acak rahasia minimal 32 karakter)*
- `CRON_SECRET` = *(teks acak rahasia untuk Cron Job pengingat otomatis)*
- Tambahkan juga variabel ERP (`ERP_BRIDGE_URL`, `ERP_BRIDGE_TOKEN`, atau `ACCURATE_*`) dan Email/WhatsApp (`SMTP_*` / `RESEND_API_KEY` / `FONNTE_TOKEN`) sesuai kebutuhan.

Klik **SAVE**.

## 6. Install Dependencies & Jalankan Server
1. Di halaman **Setup Node.js App**, klik tombol **Run NPM Install** (atau masuk ke Terminal cPanel dan jalankan `npm install --omit=dev`).
2. Klik **RESTART** pada aplikasi Node.js Anda.
3. Uji buka **`https://naraai.biz.id/api/health`** → jika muncul `{"status":"ok","service":"sop-brain"}`, server sudah aktif!

## 7. Daftarkan Domain di Firebase Console (jika pakai Login Google)
Buka **Firebase Console → Authentication → Settings → Authorized domains** → klik **Add domain** → masukkan `naraai.biz.id`.

## 8. (Opsional) Pasang Cron Job Pengingat Otomatis
Agar jadwal pengingat Email/WhatsApp tetap terkirim tepat waktu meski aplikasi *idle*:
1. Buka menu **Cron Jobs** di cPanel.
2. Pilih interval: **Once Per Five Minutes (`*/5 * * * *`)**.
3. Isi Command:
   ```bash
   curl -fsS -H "x-cron-secret: ISI_CRON_SECRET_ANDA" "https://naraai.biz.id/api/notifications/cron-tick" >/dev/null 2>&1
   ```
