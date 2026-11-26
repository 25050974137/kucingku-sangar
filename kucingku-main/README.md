# KucingKu

Aplikasi KucingKu berbasis React, Vite, dan Capacitor. Antarmuka dan animasi prototipe dipertahankan, sementara autentikasi, data pengguna, dan bantuan AI menggunakan layanan Supabase dan Gemini.

## Konfigurasi

1. Salin `.env.example` menjadi `.env`.
2. Isi `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, dan `VITE_GEMINI_API_KEY`. Gemini menerima beberapa API key yang dipisahkan koma.
3. Terapkan semua file SQL di `supabase/migrations` secara berurutan ke proyek Supabase.
4. Aktifkan penyedia Email di Supabase Authentication. Jika konfirmasi email aktif, pengguna perlu mengonfirmasi alamat email sebelum login.

Data per akun disimpan pada tabel khusus; data awal prototipe tidak dipakai. Baris `profiles` dibuat oleh trigger saat akun Supabase dibuat. Row Level Security membatasi data pribadi ke pemiliknya. Feed, Story, laporan, dan iklan adopsi dapat dibaca pengguna terautentikasi; interaksi dimiliki oleh pembuatnya, sementara pesan langsung hanya dapat dibaca oleh pengirim dan penerima.

Tab Lacak memasangkan HP pemantau dan HP pelacak memakai Nomor ID Kucing tetap (misalnya `00000001`), tanpa URL/token pairing. ID disimpan di `public.cats.cat_code`; HP pelacak memvalidasi ID melalui RPC, lalu mengirim GPS dan telemetri melalui `insert_cat_tracker_location`. Riwayat dan siaran realtime hanya dapat dibaca pemilik kucing. Telemetri mencakup ketinggian, kecepatan, baterai, dan akurasi; peta Riwayat menggambar rute dan tab Laporan menyimpan ringkasan serta peringatan zona, jatuh, baterai lemah, dan sinyal hilang. Terapkan seluruh migrasi secara berurutan, termasuk `20261120000000_cat_locations.sql`, migrasi tracker `20261123000000_tracker_locations.sql`, `20261123010000_tracker_app_access.sql`, `20261123020000_tracker_realtime.sql`, `20261124000000_tracker_telemetry.sql`, dan `20261124010000_cat_id_pairing.sql`; migrasi terakhir menonaktifkan RPC pairing token yang lama. Izin lokasi harus aktif; akses GPS di browser HP memerlukan HTTPS (atau localhost). Android memerlukan izin lokasi yang tercantum di manifest.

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
5. Terapkan seluruh migrasi Supabase. HP pemantau masuk ke aplikasi dan buka **Lacak** untuk melihat Nomor ID Pelacak. HP kedua dapat membuka **Mode Kalung · Tanpa Login**, memasukkan ID tersebut, lalu memilih **Hubungkan & Mulai Kirim Lokasi**.

Nomor ID saja bukan rahasia autentikasi: siapa pun yang mengetahui/menebak ID dapat mengirim posisi palsu. Pairing ini sesuai untuk simulasi; sebelum memakai chip fisik, tambahkan kredensial perangkat yang unik. Workflow ini tidak menyertakan Gemini API key: variabel `VITE_*` masuk ke JavaScript publik dan dapat dilihat siapa pun. Untuk menggunakan Gemini di situs publik, gunakan perantara server/Edge Function atau API key yang dibatasi dan terima bahwa key tersebut dapat terlihat oleh pengguna.

Kunci Gemini dipakai dari aplikasi klien sesuai permintaan integrasi langsung. Batasi penggunaan API key melalui pengaturan Google AI Studio dan jangan menggunakan kunci dengan hak istimewa server.
