# Pindah stack atau tidak, plus audit unslop

Tanggal: 4 Des 2026. Status: **diputuskan 4 Des 2026, A+E** (ADR 0011). Kode dikerjakan
sesudah ADR, bertahap lewat PR (bagian 7).

Pertanyaan Farrez (3 Des 2026): "bisakah kamu ubah fifofun dan d-day ke rust
atau rust+laravel dan svelte atau best practice yg ada?" lalu "unslop juga".
Dokumen ini hanya untuk FiFoFun; d-day punya sesi sendiri.

Label bukti dipakai di seluruh dokumen: **terbukti** (diukur atau dibaca dari
sumber primer, buktinya disebut), **dari baca kode**, dan **dugaan**.

## Ringkasnya

1. **Rewrite penuh ke Rust tidak menjawab masalah yang Farrez sebut.** App
   yang terasa lambat bukan karena bahasa server. Server menjawab dalam 60
   sampai 90 ms. Yang berat adalah muatan yang dikirim ke HP: Beranda 1 MB
   HTML, 553 KB di antaranya data RSC yang diselipkan, 326 baris daftar, 5.320
   elemen DOM, 2 MB JS, dan setinggi 10.096 px (12 layar).
2. **Klaim "hampir semua migrasi ke Rust, termasuk Anthropic" keliru.**
   Anthropic membeli Bun, runtime JavaScript. Satu-satunya Rust yang terbukti
   di sana adalah Bun yang di-port ke Rust, yaitu runtime-nya, bukan kode
   aplikasinya. Rust dipakai 18% responden Stack Overflow 2026, jadi 82%
   tidak memakainya.
3. **Rekomendasi: opsi A + E.** Tetap Next.js, rampingkan muatannya, tambah
   offline, lalu belajar Rust lewat satu modul nyata yang terukur (parser
   e-Statement dan rekonsiliasi saldo), dijaga oleh tes yang sama. Nilai 8/10,
   keyakinan sedang-tinggi.
4. **Unslop: mode ringan.** Arah Kokpit Amplop (ADR 0010) sudah kuat. Ada
   sembilan temuan yang bisa dirapikan tanpa merombak (bagian 6).

## 1. Jawaban wawancara (4 Des 2026)

| Pertanyaan | Jawaban Farrez |
|---|---|
| Masalah yang mau dipecahkan | Semua dipilih: app terasa lambat, belajar Rust/Svelte, biaya hosting, lebih ringan dan offline. Ditambah: "mendengar di luar sana hampir semua sedang perlahan migrasi ke Rust, even anthropic" |
| Pemakai | Opsi 2: akan dibuka ke publik, "mungkin kedepannya" |
| Batas waktu | Tidak ada tenggat, "yang penting tuntas total" |
| Cakupan unslop | Semua layar, audit ulang |

## 2. Keadaan sekarang (terbukti, diukur 4 Des 2026)

**Stack.** Next.js 16.4.6 (App Router, React 19.3 server components dan server
actions), Drizzle 0.45 di Postgres Neon (Singapura, PG17), Better Auth 1.7,
pnpm 11, Vercel region `sin1`. Paket Vercel yang aktif belum saya cek
(kemungkinan Hobby).

**Ukuran kode** (`find` + `wc -l`, tanpa `node_modules`):

| Lapisan | Baris kode | Baris tes | Isi |
|---|---:|---:|---|
| `src/app` (18 halaman, 10 berkas server action, 5 route) | 19.726 | 5.641 | layar, form, aksi |
| `src/components` | 12.220 | 572 | komponen UI, grafik |
| `src/lib` | 15.424 | 11.271 | logika murni: parser xlsx, rekonsiliasi, klasifikasi, perencanaan, uang |
| `src/db` | 2.164 | 349 | skema, migrasi, seed, verifikasi RLS |
| `drizzle/` | 1.280 | | 19 migrasi SQL |
| `e2e/` | | 7.275 | 16 spec Playwright, 244 tes |
| **Jumlah** | **±50.800** | **±25.100** | 1.498 tes unit di 116 berkas, 313 commit sejak 19 Agu 2026 |

Kunci untuk biaya migrasi: **sekitar 15 ribu baris logika di `src/lib` dan 11
ribu baris tesnya murni TypeScript tanpa React.** Lapisan ini ikut pindah gratis
ke framework JS mana pun, dan harus ditulis ulang total bila pindah ke Rust atau
PHP.

**Kecepatan produksi** (diukur dari browser pane yang login, PC di Indonesia ke
`fifofun.vercel.app`, 3 kali per halaman):

| Halaman | Respons pertama, permintaan pertama | Respons pertama, hangat | HTML (setelah dibuka) | Pindah halaman (RSC) |
|---|---:|---:|---:|---:|
| Beranda | 336 ms | 69 ms | 1.027 KB | 293 ms, 476 KB |
| Catat | 338 ms | 99 ms | 222 KB | 407 ms, 84 KB |
| Anggaran | 333 ms | 58 ms | 564 KB | 453 ms, 217 KB |
| Laporan | 329 ms | 69 ms | 799 KB | 500 ms, 403 KB |
| Peta | 386 ms | 64 ms | 902 KB | 482 ms, 519 KB |
| Dana | 324 ms | 132 ms | 198 KB | 401 ms, 77 KB |

Beranda dimuat penuh: 36 berkas JS (2.002 KB sebelum kompresi), CSS 169 KB,
5.320 elemen DOM, LCP 1.168 ms di PC. Muatan dikompres brotli. Angka HP belum
diukur; HP kelas menengah memproses JS dan DOM beberapa kali lebih lambat
daripada PC (dugaan, belum diukur di perangkat Farrez).

**Bacaannya:** begitu hangat, server sudah cepat. Permintaan pertama sekitar
330 ms; penyebab pastinya (fungsi Vercel dingin atau Neon bangun dari
scale-to-zero, yang menurut dokumen Neon butuh "a few hundred milliseconds")
belum dipisahkan. Rust tidak menghapus dua-duanya: Neon tetap tidur di plan
Free apa pun bahasa servernya. Yang bisa dikurangi dari kode kita sendiri
adalah muatan yang dikirim.

## 3. Menguji asumsi "semua pindah ke Rust"

Ini keliru, dan ini buktinya:

- Anthropic membeli **Bun**, runtime JavaScript dan TypeScript, pada
  3 Des 2025 ([pengumuman](https://www.anthropic.com/news/anthropic-acquires-bun-as-claude-code-reaches-usd1b-milestone)).
  Claude Code ditulis dalam TypeScript ([Pragmatic Engineer](https://newsletter.pragmaticengineer.com/p/how-claude-code-is-built),
  terbaca lewat cuplikan).
- Rust yang terbukti di Anthropic hanya **Bun yang di-port dari Zig ke Rust**
  (v1.4.0, [blog Bun](https://bun.com/blog/bun-in-rust), 8 Jul 2026). Alasannya
  bug memori di runtime, bukan kecepatan logika aplikasi. Lowongan
  infrastruktur menyebut Rust di samping Python dan Go (cuplikan, belum dibuka).
- [Stack Overflow 2026](https://survey.stackoverflow.co/2026/technology/data):
  Rust 18,0%, TypeScript 43,8%. Framework web: Next.js 20,6%, Svelte 7,8%,
  Laravel 7,6%, Axum 3,6%.
- Yang memang pindah ke Rust adalah **tooling**: Turbopack (bawaan Next.js 16),
  Rolldown dan Oxc (Vite 8), Lightning CSS. FiFoFun **sudah** memakainya:
  `next build` di repo ini berjalan di Turbopack. Manfaatnya jatuh di waktu
  build dan dev, bukan di latensi permintaan.

Yang benar dari intuisi Farrez: Rust naik, makin disukai (admired 67%), dan
layak dipelajari. Hanya saja rute yang terbukti berhasil di industri adalah
memakai Rust untuk bagian yang panas atau kritis, bukan menulis ulang aplikasi
CRUD.

## 4. Opsi

Perkiraan hari kerja dihitung dari ukuran kode di atas, dengan agen yang
menulis dan Farrez yang meninjau. Semuanya **dugaan** dengan rentang lebar,
karena belum ada rewrite pembanding di repo ini.

### A. Tetap Next.js, rampingkan, tambah offline (8/10)

- **Isinya:** pangkas muatan Beranda, Laporan, dan Peta (paging di server,
  komponen klien hanya untuk bagian yang interaktif, kirim angka agregat
  alih-alih ratusan baris), pecah Beranda yang 12 layar, service worker untuk
  offline (Serwist, [dokumen Next.js](https://nextjs.org/docs/app/guides/progressive-web-apps)),
  ukur ulang dengan Lighthouse seluler.
- **Biaya:** 4 sampai 7 hari. Semua 1.498 tes unit dan 244 tes e2e tetap
  berlaku.
- **Hosting:** tetap Vercel dan Neon. Begitu dibuka ke publik untuk tujuan
  komersial, Hobby tidak boleh lagi dipakai ([Terms Vercel](https://vercel.com/legal/terms)
  bagian 4: "personal or non-commercial use"), jadi pindah ke Pro $20 per
  bulan, atau ke VPS (lihat bagian 5).
- **Plus:** menyerang penyebab yang terukur, risikonya paling kecil, dan hasil
  bisa dibuktikan dengan angka sebelum dan sesudah.
- **Minus:** tidak memberi pengalaman belajar Rust atau Svelte. React tetap
  mengirim runtime yang lebih besar daripada Svelte.
- **Kapan salah:** bila sesudah perampingan Lighthouse seluler masih buruk
  karena runtime React sendiri. Itu bisa diukur di akhir tahap ini.

### E. A, ditambah satu modul Rust yang nyata (8/10, gabungan yang direkomendasikan)

- **Isinya:** parser e-Statement Mandiri dan empat cek rekonsiliasi
  (`src/lib/xlsx`, `src/lib/statement`) ditulis ulang dalam Rust (`calamine`
  untuk xlsx, [docs.rs](https://docs.rs/crate/calamine/latest), rilis
  29 Nov 2026), dikompilasi ke WebAssembly, dan dipanggil dari server action
  yang sama. Tes TS yang sudah ada jadi tes emas: keluaran Rust harus sama
  persis dengan keluaran TS untuk setiap berkas contoh, sebelum versi TS
  dicabut.
- **Biaya:** A ditambah 8 sampai 15 hari, termasuk belajar.
- **Plus:** Farrez belajar Rust di kode yang ia pahami, dengan jaring pengaman
  tes yang sudah ada. Bagian ini juga yang paling layak dibuat cepat (parse
  berkas sampai 3 MB). Kalau Rust ternyata tidak cocok, cukup satu modul yang
  dibuang.
- **Minus:** dua bahasa di satu repo. Build Vercel perlu langkah `wasm-pack`,
  dan CI butuh toolchain Rust (menit CI bertambah).
- **Kapan salah:** bila tujuan sebenarnya adalah memindahkan seluruh
  aplikasi, bukan belajar.

### B. SvelteKit, logika dan database tetap (5/10)

- **Isinya:** `src/app` dan `src/components` (±32 ribu baris) ditulis ulang
  di Svelte 5. `src/lib`, Drizzle, dan Better Auth (yang punya integrasi
  SvelteKit) dipakai lagi.
- **Biaya:** 25 sampai 40 hari. 6.200 baris tes UI ditulis ulang; e2e Playwright
  sebagian besar tetap karena menguji lewat URL.
- **Plus:** JS awal lebih kecil. Sumber sepakat soal arahnya, tetapi besarnya
  bertentangan (1,3 sampai 4 kali, tanpa benchmark primer). Svelte paling
  disukai di survei (admired 59%). Farrez belajar Svelte.
- **Minus:** sebulan lebih tanpa fitur baru. Keuntungan ukuran baru terbukti
  sesudah dibangun. Data lapangan Core Web Vitals Next.js dan Svelte hampir
  sama untuk LCP (85% dan 84%, [corewebvitals.io](https://www.corewebvitals.io/state-of-cwv/explorer/technologies/frameworks/all),
  korelasi, bukan sebab).
- **Kapan benar:** bila sesudah opsi A Lighthouse masih buruk karena runtime
  React, atau bila Farrez memang ingin pindah ke Svelte untuk jangka panjang.

### C. API Rust (Axum + sqlx) dan frontend SvelteKit (3/10)

- **Isinya:** semua B, ditambah `src/lib`, `src/db`, auth, dan server action
  menjadi API Rust.
- **Biaya:** 60 sampai 100 hari. Seluruh ±25 ribu baris tes ditulis ulang atau
  diterjemahkan. Better Auth tidak punya padanan setara: `axum-login` hanya
  menyediakan sesi dan otorisasi, sedangkan undangan, hash sandi, dan reset
  ditulis sendiri ([docs.rs](https://docs.rs/crate/axum-login/latest)).
- **Plus:** belajar Rust paling dalam. Biner kecil dan hemat RAM.
- **Minus:** tiga sampai lima bulan tanpa fitur baru. Kompilasi lambat adalah
  keluhan nomor satu pemakai Rust ([State of Rust 2025](https://blog.rust-lang.org/2026/03/02/2025-State-Of-Rust-Survey-results)),
  dan sekitar 45% yang berhenti memakai Rust menyebutnya
  ([survei compiler](https://blog.rust-lang.org/2025/09/10/rust-compiler-performance-survey-2025-results)).
  Satu-satunya hosting khusus Rust, Shuttle, sudah tutup
  ([pengumuman](https://docs.shuttle.dev/docs/shuttle-shutdown.md)). Kecepatan
  yang terasa di HP tidak berubah selama muatan halaman sama.
- **Kapan benar:** bila tujuan utamanya adalah karier sebagai developer Rust
  dan FiFoFun boleh berhenti berkembang beberapa bulan.

### C2. Rust penuh dengan Leptos atau Dioxus (2/10)

Leptos belum 1.0 (stabil v0.8.23, v0.9 baru RC), dan bukunya sendiri menyebut
WASM-nya "significantly larger than the JavaScript bundles you'd expect"
([buku Leptos](https://book.leptos.dev/deployment/binary_size.html)). Ini
berlawanan dengan tujuan "lebih ringan". Dioxus juga belum 1.0.

### D. Laravel + Inertia + Svelte (2/10)

Laravel 13 dan Inertia v3 matang ([catatan rilis](https://raw.githubusercontent.com/laravel/docs/13.x/releases.md)).
Tetapi opsi ini menulis ulang seluruh backend ke PHP, bahasa yang tidak ada di
daftar tujuan Farrez, dengan biaya 50 sampai 80 hari. Di benchmark Fortunes,
Laravel ada di bawah Node (angka diolah pihak ketiga dari TechEmpower Round 23,
yang sudah diarsipkan Maret 2026). Kenaikan FrankenPHP baru muncul di worker
mode dan bergantung beban kerja.

### Tabel ringkas

| | A | **A+E** | B | C | C2 | D |
|---|---|---|---|---|---|---|
| Hari kerja (dugaan) | 4–7 | **12–22** | 25–40 | 60–100 | 70–110 | 50–80 |
| Menyerang penyebab lambat yang terukur | ya | **ya** | sebagian | tidak langsung | tidak | tidak langsung |
| Belajar Rust | tidak | **ya, terbatas** | tidak | ya | ya | tidak |
| Belajar Svelte | tidak | tidak | ya | ya | tidak | ya |
| Tes yang tetap berlaku | semua | **semua** | logika + e2e | e2e saja | e2e saja | e2e saja |
| Risiko kematangan | rendah | rendah | rendah | sedang | tinggi | rendah |
| Nilai | 8/10 | **8/10** | 5/10 | 3/10 | 2/10 | 2/10 |

Keyakinan pada urutan ini: **sedang-tinggi.** Hal yang bisa menggeser urutan:
(1) Lighthouse seluler sesudah A masih di bawah 70, yang akan menaikkan B;
(2) Farrez menyebut tujuan karier Rust lebih penting daripada FiFoFun terus
berkembang, yang akan menaikkan C.

## 5. Biaya hosting (harga resmi per Des 2026)

| Pilihan | Biaya bulanan | Catatan |
|---|---|---|
| Vercel Hobby + Neon Free (sekarang, dugaan) | $0 | hanya untuk pemakaian pribadi atau non-komersial; Neon tidur setelah 5 menit tanpa permintaan |
| Vercel Pro + Neon Launch | $20 + pemakaian (Neon $0,106 per CU-jam) | perlu begitu dipakai publik untuk tujuan komersial ([Hobby](https://vercel.com/docs/plans/hobby), [Neon](https://neon.com/pricing)) |
| VPS (Next.js `standalone` atau biner Rust) + Neon | Hetzner mulai €5,49; Fly.io $2,19 sampai $8,50 | Hetzner naik harga dua kali di 2026; harga Singapura belum terverifikasi |
| Laravel Cloud | $5 + pemakaian | halaman harga membalas 403, angkanya dari cuplikan |

Hosting murah bisa didapat di stack apa pun, karena Next.js juga bisa berjalan
sebagai server Node biasa di VPS. Biaya bukan alasan untuk menulis ulang.

**Offline** juga bukan soal framework: ia datang dari service worker dan
penyimpanan lokal browser, yang bisa dipasang di stack apa pun. Sinkronisasi
penuh (Zero, Electric, PowerSync) butuh logical replication Neon, yang membuat
compute tidak pernah tidur, jadi biaya CU-jam naik. Itu keputusan terpisah
sesudah opsi dipilih.

## 6. Audit unslop (semua layar, data dummy, 390×844, terang dan gelap)

Cara: Postgres sementara di Docker, `pnpm db:seed` dan `db:seed-dummy`
(239 transaksi, 4 bulan), `next dev`, lalu Chrome headless memotret 15 layar
di dua tema. Potret tidak dimasukkan ke repo karena repo publik.

**Arah (lima baris, diturunkan dari ADR 0010, tidak diganti):**

- Produk: catatan keuangan rumah tangga yang angkanya bisa dicocokkan ke mutasi bank.
- Karakter: teliti, tenang, sedikit hangat.
- Dunia: buku kas dan amplop gaji, dibaca di HP di meja makan.
- Momen: cincin Kokpit dengan angka "aman dipakai per hari", dan grafik urutan saldo awal ke sisa uang.
- Signature: titik warna kategori di sebelah nama amplop.

**Mode: slop ringan.** Tidak ada gradasi, glow, emoji, atau teks hype. Yang
tersisa adalah sisa transisi dari palet lama dan ketidakkonsistenan antarlayar.

| # | Temuan | Di mana | Perbaikan |
|---|---|---|---|
| U1 | Lima layar tidak punya judul: bagian atasnya hanya garis tipis kosong. Layar lain (Catat, Peta, Tinjau, Impor, Pengaturan) punya | Beranda, Anggaran, Laporan, Rencana, Dana | Judul halaman di bingkai yang sama, atau buang garisnya bila judul sengaja ditiadakan |
| U2 | Bulan ditulis format mesin: "Bulan terakhir tercatat 2026-12", "dari 2026-11" | Beranda | "Desember 2026" lewat `Intl.DateTimeFormat('id-ID')` |
| U3 | Dua hijau bersaing. Pemasukan dan sisa memakai `--color-under` (mint, `system-mint`) di samping aksen lime atau olive | Laporan (Masuk, Selisih), `SignedMoney` di `src/components/money.tsx:35` | Satu warna positif yang diturunkan dari ramp aksen, atau tinta biasa dengan tanda `+` |
| U4 | Label huruf kapital bertracking di luar header tabel, padahal DESIGN.md hanya mengizinkannya di header kolom | Tinjau (URUTKAN, KELOMPOKKAN), Dana (INVESTASI, TUJUAN), Login/Gabung/Offline/404 ("FIFOFUN"), chip rencana; ±12 tempat (`grep uppercase`) | Huruf biasa, warna `ink-faint` |
| U5 | Amplop yang habis tepat 100% digambar batang penuh berwarna aksen, warna yang sama dengan "aman" | Beranda dan Anggaran, Kos & Sewa | Batang netral atau warna peringatan saat habis, sesuai aturan 85% di ADR 0010 |
| U6 | Beranda setinggi 10.096 px (12 layar), dan Kokpit serta amplop yang sama muncul lagi di Anggaran | Beranda, Anggaran | Beranda berhenti setelah Kokpit, perhatian, dan satu grafik; sisanya pindah ke Laporan. Ini sekaligus perbaikan performa terbesar (bagian 2) |
| U7 | Teks kosong yang diulang tujuh kali: "Belum ada target, jadi tidak ada sisa yang bisa dihitung. Belum pernah ada setoran ke pos ini." plus empat kolom berisi "belum ..." | Dana | Satu baris per pos kosong dengan satu aksi "Tetapkan target" |
| U8 | Kolom bulan dan tanggal memakai kontrol bawaan browser yang tampil dalam bahasa dan urutan Inggris ("December 2026", "12/04/2026") | Anggaran, Catat | Teks bulan sendiri dalam bahasa Indonesia, atau pemilih tanggal yang memformat `id-ID`. Perlu dicek ulang di HP Farrez karena tampilannya mengikuti bahasa perangkat (dugaan) |
| U9 | Semua tombol berbentuk pil penuh, sementara kartu bersudut 8 sampai 12 px | Buka, Tampilkan, Bagikan sebagai PDF, Impor, pilihan bulan | Radius kontrol 10 px, pil hanya untuk segmented control |

**Status per 4 Des 2026.** U1, U2, U4, U5, dan U7 diperbaiki di PR "fix(ui):
temuan unslop" dan dicek ulang dengan potret data dummy. U3 dan U9 diputuskan
Farrez dari papan potret (ADR 0012): `under` sekarang sama dengan aksen, dengan
tanda + di setiap angka masuk, dan tombol bersudut 10 px. U6 selesai di PR 2:
bagian bawah Beranda jadi empat segmen dan hanya yang dibuka dirender (data
dummy, build produksi: HTML 551 ke 254 KB, DOM 3.024 ke 1.262, tinggi 10.091 ke
4.396 px; Lighthouse seluler median tiga kali 50 ke 76, TBT 1.334 ke 349 ms). U8 tidak diubah: tampilan kontrol
tanggal mengikuti bahasa perangkat, jadi perlu dicek di HP Farrez dulu.

Yang sudah baik dan tidak perlu diubah: Kokpit (satu elemen terang yang jelas),
bilah navigasi bawah, chip akun di Catat, kalimat Peta ("Paling sering
didatangi: Nasi padang Sederhana, 62 kali."), dan halaman login dengan tombol
intip sandi.

**Uji tukar nama:** kalau "FiFoFun" diganti nama app keuangan lain, Kokpit dan
amplop masih terbaca khas berkat angka harian, cincin, dan titik kategori.
Layar Dana, Rencana, dan Pengaturan masih generik (form dan kartu biasa).

**Catatan:** `/undangan` gagal dibangun di `next dev --webpack` ("Reading from
node:crypto is not handled"), tapi jalan normal di Turbopack, yaitu bundler
bawaan dan bundler produksi. Ini bukan bug produksi.

## 7. Urutan kerja bila A+E dipilih

1. ADR 0011 "Stay on Next.js; Rust enters through the statement parser".
2. PR 1: unslop U1 sampai U9, dengan Lighthouse seluler sebelum dan sesudah.
3. PR 2: Beranda ramping (U6) dan paging muatan Laporan dan Peta. Target
   HTML Beranda di bawah 200 KB.
4. PR 3: service worker offline (baca saja dulu), dengan halaman `/offline`
   yang sudah ada.
5. PR 4 dan seterusnya: crate Rust `fifofun-statement` di `crates/`, tes emas
   TS dibandingkan Rust, lalu dipasang di balik flag.

Bila Farrez memilih B, C, C2, atau D: unslop dikerjakan di stack baru supaya
tidak dua kali kerja, dan rencana migrasinya ditulis di ADR sebelum PR pertama.
