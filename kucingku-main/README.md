# KucingKu

Aplikasi KucingKu berbasis React, Vite, dan Capacitor. Antarmuka dan animasi prototipe dipertahankan, sementara autentikasi, data pengguna, dan bantuan AI menggunakan layanan Supabase dan Gemini.

## Konfigurasi

1. Salin `.env.example` menjadi `.env`.
2. Isi `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, dan `VITE_GEMINI_API_KEY`. Gemini menerima beberapa API key yang dipisahkan koma.
3. Terapkan semua file SQL di `supabase/migrations` secara berurutan ke proyek Supabase.
4. Aktifkan penyedia Email di Supabase Authentication. Jika konfirmasi email aktif, pengguna perlu mengonfirmasi alamat email sebelum login.

Data per akun disimpan pada tabel khusus; data awal prototipe tidak dipakai. Baris `profiles` dibuat oleh trigger saat akun Supabase dibuat. Row Level Security membatasi data pribadi ke pemiliknya. Feed, Story, laporan, dan iklan adopsi dapat dibaca pengguna terautentikasi; interaksi dimiliki oleh pembuatnya, sementara pesan langsung hanya dapat dibaca oleh pengirim dan penerima.

Tab Lacak mendukung Mode Kalung dan Mode Pemilik pada dua ponsel yang masuk ke akun Supabase pemilik yang sama. Aktifkan Mode Kalung di ponsel pelacak; lokasinya dikirim ke `public.cat_locations` lewat GPS dengan akurasi tinggi dan dapat dipantau real-time, dilihat di Riwayat hari ini, serta dipakai untuk navigasi atau laporan hilang. Izin lokasi harus aktif dan aplikasi Mode Kalung perlu tetap berjalan agar dapat mengirim pembaruan. Radius, pusat koordinat, dan peringatan Zona Aman disimpan di `public.user_preferences`. Terapkan migrasi `20261120000000_cat_locations.sql` sebelum memakai fitur ini. Android memerlukan izin lokasi yang tercantum di manifest.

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

Kunci Gemini dipakai dari aplikasi klien sesuai permintaan integrasi langsung. Batasi penggunaan API key melalui pengaturan Google AI Studio dan jangan menggunakan kunci dengan hak istimewa server.
