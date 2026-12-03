# Asal ilustrasi

Gambar buatan AI. Tanpa teks, tanpa merek, tanpa orang.

| Berkas | Alat | Tanggal | Dipakai di |
| --- | --- | --- | --- |
| `beranda.webp` | Google Flow, Nano Banana 2.1, akun pribadi Farrez | 2026-12-04 | Beranda, belum ada transaksi |
| `dana.webp` | sama | 2026-12-04 | Dana, belum ada pos |
| `masuk.webp` | sama | 2026-12-04 | Layar masuk |

- Prompt: blok gaya di `docs/look-dev.md`, ditambah satu kalimat subjek per
  gambar (lembar masuk amplop, tiga amplop dan toples koin, cincin ukur di atas
  tiga amplop). Rasio 16:9, dua varian per prompt, dipilih satu.
- Kredit Flow terpakai: 0 (gambar Nano Banana). Saldo 218 sebelum dan sesudah.
- Pengolahan: luminans jadi alfa (titik hitam diangkat sampai latar nol), dipotong
  ke subjek, lebar 560 px, WebP kualitas 80 dan alfa 70. Warna di berkas diabaikan;
  warna datang dari token `accent` lewat CSS mask (`src/components/art.tsx`).
- Dua calon gaya lain (potongan kertas, tanah liat 3D) tidak dipakai.
