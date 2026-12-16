# Look-dev: ilustrasi keadaan kosong

Dipilih Farrez 4 Des 2026 dari tiga calon gaya (garis datar, potongan kertas,
tanah liat 3D), dibuat di Google Flow (Nano Banana 2.1, akun pribadi Farrez).
Berlaku untuk ilustrasi besar di FiFoFun; ikon kecil tetap Phosphor.

## Konteks

- Pembaca: orang yang baru membuka app dan belum punya data. Gambarnya hanya
  menemani kalimat yang menyuruh melakukan satu langkah, bukan menjelaskan.
- Arah: Kokpit Amplop (ADR 0010), jadi benda yang digambar adalah amplop, toples
  koin, cincin ukur. Tanpa orang, tanpa tulisan, tanpa logo.
- Tetangga: ikon Phosphor tipis dan kartu datar bergaris (ADR 0007). Gambar
  harus ikut tipis dan datar, bukan menjadi benda paling berat di layar.
- Dua tema. Latar gambar tidak boleh ikut, jadi gambar dipakai sebagai masker.

## Gaya: garis datar

- Garis tebal seragam, bentuk geometris, tanpa gradasi, kilau, bayangan, tekstur.
- Warna di sumber: garis lime `#c8f53a`, isi olive `#3f6b00` dan hijau tua,
  latar `#0b0e0c`.
- Di app gambar bukan berkas berwarna. Luminansnya diubah jadi alfa (WebP
  beralfa, satu warna), lalu diwarnai token `accent` lewat CSS mask. Satu berkas
  jalan di tema gelap (lime) dan terang (olive), dan kontrasnya ikut token.
- Ukuran tampil: lebar 160 sampai 240 px. Berkas 2x, WebP, di bawah 40 KB.

## Blok gaya untuk prompt

> Flat vector illustration ... Thick uniform lime outline #c8f53a, solid flat
> fills in olive green #3f6b00 and dark green, on a near-black green background
> #0b0e0c. Minimal geometric shapes, generous empty space. No gradients, no
> glow, no sparkles, no shadows, no texture, no text, no logos, no people.

## Dipakai di

| Layar | Gambar | Berkas |
| --- | --- | --- |
| Beranda, belum ada transaksi | lembar data masuk ke amplop | `public/art/beranda.webp` |
| Dana, belum ada pos | tiga amplop dan toples koin | `public/art/dana.webp` |
| Masuk | cincin ukur di atas tiga amplop | `public/art/masuk.webp` |
| Tinjau, tidak ada yang menunggu | tumpukan amplop tertutup bertanda centang | `public/art/tinjau.webp` |
| Laporan, tidak ada hasil | amplop terbuka kosong dan cincin pembesar | `public/art/laporan.webp` |

Peta tidak dapat gambar: petanya selalu tampil, tidak ada keadaan kosong
sendiri untuk dihiasi.

## Asal

Lihat `public/art/PROVENANCE.md`. Gambar buatan AI, tanpa teks dan tanpa merek.
