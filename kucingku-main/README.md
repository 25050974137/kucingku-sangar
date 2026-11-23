# KucingKu

Aplikasi KucingKu berbasis React, Vite, dan Capacitor. Antarmuka dan animasi prototipe dipertahankan, sementara autentikasi, data pengguna, dan bantuan AI menggunakan layanan Supabase dan Gemini.

## Konfigurasi

1. Salin `.env.example` menjadi `.env`.
2. Isi `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, dan `VITE_GEMINI_API_KEY`. Gemini menerima beberapa API key yang dipisahkan koma.
3. Terapkan semua file SQL di `supabase/migrations` secara berurutan ke proyek Supabase.
4. Aktifkan penyedia Email di Supabase Authentication. Jika konfirmasi email aktif, pengguna perlu mengonfirmasi alamat email sebelum login.

Data per akun disimpan pada tabel khusus; data awal prototipe tidak dipakai. Baris `profiles` dibuat oleh trigger saat akun Supabase dibuat. Row Level Security membatasi data pribadi ke pemiliknya. Feed, Story, laporan, dan iklan adopsi dapat dibaca pengguna terautentikasi; interaksi dimiliki oleh pembuatnya, sementara pesan langsung hanya dapat dibaca oleh pengirim dan penerima.

Tab Lacak mendukung Mode Kalung dan Mode Pemilik pada dua ponsel. Mode berbagi menggunakan token pelacak, sementara pemilik menerima pembaruan melalui Supabase Realtime yang diotorisasi berdasarkan kepemilikan kucing. Lokasi juga dapat dilihat di Riwayat dan peta, serta dipakai untuk navigasi atau laporan hilang. Izin lokasi harus aktif dan aplikasi Mode Kalung perlu tetap berjalan. Terapkan migrasi tracker berurutan (`20261123000000_tracker_locations.sql`, `20261123010000_tracker_app_access.sql`, dan `20261123020000_tracker_realtime.sql`) agar fitur berbagi dan Realtime berfungsi. Radius, pusat koordinat, dan peringatan Zona Aman disimpan di `public.user_preferences`; migrasi `20261120000000_cat_locations.sql` tetap diperlukan untuk mode kalung sebelumnya. Android memerlukan izin lokasi yang tercantum di manifest.

GPS perangkat menggunakan `watchPosition` selama sesi pengguna aktif dan dibagikan oleh tab Lacak serta Komunitas › Klinik; watcher dibersihkan saat aplikasi dilepas. Klinik mengikuti GPS real-time kecuali ketika pencarian manual sedang aktif. Jarak diperbarui dengan Haversine, dan data Overpass hanya dimuat ulang ketika belum ada fetch GPS atau perangkat berpindah lebih dari 300 m. Jika endpoint utama Overpass bermasalah, aplikasi mencoba endpoint cadangan. Daftar tempat dibatasi hingga 10 km dan tombol Rute membuka Google Maps. Jika GPS tidak tersedia, gunakan pencarian kota/alamat melalui Nominatim; aplikasi tidak memakai lokasi default. Koordinat dikirim ke layanan publik OpenStreetMap, tidak disimpan ke Supabase.

## Menjalankan aplikasi

```sh
npm install
npm run dev
npm run build
```

Untuk memperbarui aset web Android setelah build, jalankan sinkronisasi Capacitor sesuai lingkungan Android:

```sh
npx cap sync android
```

## Publikasi agar bisa dibuka dari HP lain

Workflow GitHub Pages tersedia di `.github/workflows/deploy-pages.yml`. Untuk menerbitkan aplikasi:

1. Di GitHub, buka **Settings → Secrets and variables → Actions** dan tambahkan `VITE_SUPABASE_URL` serta `VITE_SUPABASE_ANON_KEY` dari konfigurasi Supabase. Jangan pernah memakai `service_role` key; akses publik harus tetap dibatasi oleh Row Level Security.
2. Buka **Settings → Pages**, lalu pilih **GitHub Actions** sebagai sumber publikasi.
3. Dorong perubahan ke branch `main`. Setelah workflow **Deploy KucingKu to GitHub Pages** berhasil, situs tersedia di `https://25050974137.github.io/kucingku-sangar/`.
4. Di Supabase, buka **Authentication → URL Configuration** dan tambahkan alamat situs tersebut ke **Site URL** dan **Redirect URLs**.
5. Masuk ke aplikasi dari alamat HTTPS itu, lalu buat atau salin tautan pelacak. Tautan lama yang tersimpan akan diperbarui memakai alamat situs saat pemilik masuk.

Tautan hanya bisa dipakai saat aplikasi sudah terbit. Mode Kalung di HP pelacak perlu tetap berjalan dan izin lokasi harus diberikan. Workflow ini tidak menyertakan Gemini API key: variabel `VITE_*` masuk ke JavaScript publik dan dapat dilihat siapa pun. Untuk menggunakan Gemini di situs publik, gunakan perantara server/Edge Function atau API key yang dibatasi dan terima bahwa key tersebut dapat terlihat oleh pengguna.

Kunci Gemini dipakai dari aplikasi klien sesuai permintaan integrasi langsung. Batasi penggunaan API key melalui pengaturan Google AI Studio dan jangan menggunakan kunci dengan hak istimewa server.
