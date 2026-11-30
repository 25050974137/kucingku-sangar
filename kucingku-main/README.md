# KucingKu

Aplikasi KucingKu berbasis React, Vite, dan Capacitor. Antarmuka dan animasi prototipe dipertahankan, sementara autentikasi, data pengguna, dan bantuan AI menggunakan layanan Supabase dan Gemini.

## Konfigurasi

1. Salin `.env.example` menjadi `.env`.
2. Isi `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, dan `VITE_GEMINI_API_KEY`. Gemini menerima beberapa API key yang dipisahkan koma.
3. Terapkan semua file SQL di `supabase/migrations` secara berurutan ke proyek Supabase.
4. Deploy proxy Klinik dengan `supabase functions deploy places-proxy` setelah menghubungkan Supabase CLI ke proyek. Pastikan secrets Edge Function `SUPABASE_URL`, `SUPABASE_ANON_KEY`, dan `SUPABASE_SERVICE_ROLE_KEY` tersedia; jangan menaruh service-role key di file `.env` atau klien.
5. Aktifkan penyedia Email di Supabase Authentication. Jika konfirmasi email aktif, pengguna perlu mengonfirmasi alamat email sebelum login.

## Login dengan Google

1. Aktifkan penyedia Google di Supabase Authentication.
2. Buat OAuth Client ID pada Google Cloud Console, lalu masukkan Client ID dan Client Secret ke Supabase.
3. Tambahkan URL redirect aplikasi ke **Supabase Authentication > URL Configuration**:
   - Pengembangan lokal: `http://localhost:5173/`
   - GitHub Pages: `https://25050974137.github.io/kucingku-sangar/`
4. Tambahkan situs GitHub Pages ke Supabase **Site URL** dan **Redirect URLs**.
5. `VITE_AUTH_REDIRECT_URL` bersifat opsional; jika diset, nilai tersebut dipakai sebagai URL redirect OAuth. Jika tidak diset, aplikasi memakai origin dan base path aktif secara otomatis.

Data per akun disimpan pada tabel khusus; data awal prototipe tidak dipakai. Baris `profiles` dibuat oleh trigger saat akun Supabase dibuat. Row Level Security membatasi data pribadi ke pemiliknya. Feed, Story, laporan, dan iklan adopsi dapat dibaca pengguna terautentikasi; interaksi dimiliki oleh pembuatnya, sementara pesan langsung hanya dapat dibaca oleh pengirim dan penerima.

Tab Lacak memakai profil kucing aktif, bukan input ID manual. Untuk simulasi dua HP, masuk dengan akun yang sama di kedua perangkat, pilih profil yang sama, lalu set satu perangkat ke **Mode Pemantau** dan perangkat lainnya ke **Mode Pemancar GPS / Kalung**. Pemancar mengirim lokasi, akurasi, baterai, ketinggian, kecepatan, dan arah ke `public.cat_locations` menggunakan UUID internal `cat_id`; pemantau membaca perubahan melalui Supabase Realtime yang dibatasi RLS ke pemilik kucing. Tab Lacak menampilkan kecepatan dalam m/s, aktivitas, arah, dan akurasi GPS. Sementara ini, ketinggian dan peringatannya memakai nilai **Simulasi ketinggian** dari panel HP 2; elevasi GPS mentah tetap disimpan terpisah. Ubah simulasi pada HP 2 saat mode pemancar aktif agar nilai terbaru segera dikirim ke HP 1. Status **Aman** hanya tampil jika kucing berada di dalam radius Zona Rumah dan ketinggiannya tidak melebihi 3 m. Peringatan ketinggian dikirim setelah kucing diam di atas batas selama 30 detik; batas yang dapat dipilih maksimal 3 m. Perubahan slider simulasi tidak memicu deteksi jatuh; deteksi jatuh membandingkan elevasi GPS mentah jika tersedia. Jika sensor kecepatan tidak tersedia, kecepatan diperkirakan dari dua titik lokasi terbaru dan diabaikan jika perpindahannya masih dalam toleransi akurasi GPS. Pemancar meminta izin lokasi presisi dan mengirim paket minimal setiap 4 detik. Jika perangkat berada di dalam ruangan, mulai pancarkan GPS lalu gunakan **Simulasi Jalan Otomatis** setelah koordinat pertama diterima. Browser HP memerlukan HTTPS (atau localhost); Android memerlukan izin lokasi di manifest. Jalankan semua migrasi Supabase secara berurutan, termasuk `20261129030000_cat_gps_altitude.sql`. Migrasi tracker lama tetap tersedia untuk kompatibilitas data; UI Lacak terbaru memakai `cat_locations`.

### Memasangkan dua HP di tab Perangkat

1. Di HP 1, buka **Lacak → Perangkat** dan pilih **Buat Kode Pairing untuk HP 2**.
2. Salin kode yang tampil di HP 1, lalu masukkan ke kolom HP 2 dan tekan **Hubungkan HP Ini**. Status HP 1 akan berubah otomatis.
3. Kode berlaku 10 menit dan hanya dapat digunakan sekali. Jika kode gagal atau sudah dipakai, buat kode baru. Setelah 5 percobaan gagal, tunggu 15 menit sebelum mencoba lagi.
4. Setelah tersambung, HP 2 otomatis meminta izin lokasi dan mulai mengirim GPS. Izinkan akses lokasi di browser; jika izin sebelumnya ditolak, aktifkan kembali izin lokasi lalu tekan **Jadikan HP Ini Sebagai Kalung**.

Jika Supabase menampilkan `column reference "cat_id" is ambiguous`, jalankan migrasi `20261129020000_fix_cat_live_location_conflict.sql` di SQL Editor Supabase.

## Komunitas › Klinik

Peta Klinik memakai Leaflet dengan tile OpenStreetMap (atribusi ditampilkan pada peta). URL tile dapat diganti melalui `VITE_MAP_TILE_URL` di `.env`, misalnya ke penyedia tile gratis lain sesuai syarat penggunaan penyedia tersebut. Photon menyediakan saran lokasi; pencarian langsung memakai Photon dengan fallback ke Nominatim. Pencarian tempat menggunakan Overpass. Semua permintaan Photon, Nominatim, dan Overpass dijalankan melalui Supabase Edge Function `places-proxy`, yang memerlukan sesi pengguna. Nominatim dibatasi ke Indonesia dan dijadwalkan maksimal satu permintaan per detik; permintaan proxy pengguna dibatasi 60 per menit. Hasil Overpass disimpan di `places_cache` selama 24 jam.

Lokasi manual dapat digunakan tanpa izin GPS. Memilih lokasi atau menekan **Cari di area ini** memuat tempat dalam radius yang dipilih (default 3 km); peta tidak meminta data baru hanya karena digeser. Daftar diurutkan berdasarkan jarak Haversine dari lokasi pencarian, dan tombol **Rute** membuka aplikasi peta di perangkat atau Google Maps di browser. Klinik, pet shop, dan grooming bersumber dari tag OpenStreetMap sehingga datanya mungkin belum lengkap. Favorit dan ulasan disimpan di Supabase dengan Row Level Security; terapkan migrasi `20261128000000_places.sql` sebelum menggunakan fitur tersebut.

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
5. Terapkan seluruh migrasi Supabase. Untuk uji dua HP, masuk dengan akun yang sama di kedua perangkat, pilih profil kucing yang sama pada tab **Lacak**, lalu pilih **Mode Pemantau** di HP pertama dan **Mode Pemancar GPS / Kalung** di HP kedua.

Workflow ini tidak menyertakan Gemini API key: variabel `VITE_*` masuk ke JavaScript publik dan dapat dilihat siapa pun. Untuk menggunakan Gemini di situs publik, gunakan perantara server/Edge Function atau API key yang dibatasi dan terima bahwa key tersebut dapat terlihat oleh pengguna.

Kunci Gemini dipakai dari aplikasi klien sesuai permintaan integrasi langsung. Batasi penggunaan API key melalui pengaturan Google AI Studio dan jangan menggunakan kunci dengan hak istimewa server.
