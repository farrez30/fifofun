# Data dummy untuk melihat layar

Tiga bulan catatan rumah tangga rekaan, untuk memeriksa Beranda, Anggaran,
Laporan, dan Peta dengan isi. Hanya untuk database lokal: kedua skrip menolak
host selain `localhost`, karena repo ini publik dan ledger asli bukan tempat
data karangan.

```powershell
# 1. Database lokal yang sudah dimigrasi (DATABASE_URL di localhost)
pnpm db:migrate

# 2. Rumah tangga, akun, dan kategori awal
pnpm db:seed -- --setup-only --household "Rumah Contoh (data dummy)"

# 3. Transaksi, anggaran, dan pengguna contoh
pnpm db:seed-dummy -- --email contoh@contoh.test --buat-pengguna
```

Sandi pengguna contoh acak dan ditulis ke `tmp/dummy-login.txt` (diabaikan git),
tidak dicetak. Menjalankan ulang aman: tiap transaksi punya kunci `dummy:` dan
anggaran memakai kunci unik, jadi tidak ada yang dobel.

Membersihkan (dry run dulu, `--ya` untuk menghapus):

```powershell
pnpm db:hapus-dummy
pnpm db:hapus-dummy -- --ya --email contoh@contoh.test
```

## Skenario yang sengaja ada

- Gaji tiap tanggal 25, kos tiap tanggal 1, tagihan dan langganan tiap bulan.
- Kategori yang lewat anggaran dan yang hampir habis; tiga bulan terakhir
  diisi sampai hari ini, jadi bulan berjalan baru berumur beberapa hari.
- Dompet yang minus (ShopeePay tanpa isi ulang).
- Tiga transaksi menunggu tinjauan, satu titipan teman, satu piutang yang
  dibayar sebagian, satu transaksi yang sudah dihapus.
- Nominal dengan sen (Rp121.252,29) dan deskripsi panjang bertanda HTML.
- Layar Dana, satu pos tiap bentuk: tenggat jauh dengan rencana (Dana Menikah,
  Dana Darurat), tanpa tenggat (Reksadana), sudah tercapai (Pajak Kendaraan),
  tenggat sudah lewat (Dana Mobil), target tanpa setoran satu pun (Dana Rumah),
  dan pos tanpa target yang pernah diambil lagi (Tabungan).

Skenarionya diuji di `src/db/seed-dummy.test.ts`.

Anggaran hanya untuk kategori Spending dan Bills: Anggaran tidak menampilkan
kategori tabungan, jadi anggaran untuk Dana Darurat membuat Beranda menghitung
satu juta yang tidak pernah terpakai (ketahuan dari data ini, 2 Des 2026).
