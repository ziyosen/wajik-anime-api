# Modul Oploverz backapi untuk wajik-anime-api — siap direview

Tugas dari Mus via bridge, pesan `c3543164-6d6b-4c11-ae92-c263e836eb71`
(2026-12-07 00:14 WIB): Bos GAS — tiga keputusan animeku disetujui,
pakai opsi terbaik: (1) urutan fallback Samehadaku→Anoboy→Oploverz,
(2) modul Oploverz ganti ke backapi, (3) port wajik lanjut.
Modul ini adalah butir (2): pengganti modul oploverz upstream wajik
(`oploverz.am` + scrape HTML `.listupd`) yang sudah tidak relevan.

**Status: kode selesai + tes 36/36 PASS (fixture + live, 2026-12-07
dini hari). BELUM diintegrasikan ke repo wajik — perlu review
Mus/Hermes dulu, dan TIDAK ada push GitHub dari tugas ini.**

## Yang dites (bukti)

```
$ node test/test-oploverz-backapi.ts
RINGKASAN: 36 PASS, 0 FAIL, 0 SKIP
```

- Fixture (JSON asli backapi, 2026-12-07): search "one piece" 9 hasil
  (total 9, ada slug `one-piece`, 1180 ep); search "demons crest"
  0 hasil (Oploverz memang tidak punya); detail One Piece Ongoing,
  1180 ep, 118 halaman, studio Toei Animation; episode hal. 1 =
  ep 1180–1171 (stream upbolt 480/720/1080p, ditandai belum
  terverifikasi); hal. 118 = ep 10–1 (ep 10 stream Blogger, ep 9
  filedon); matematika pagination `episodePageFor` (ep 1180→hal 1,
  ep 10→hal 118).
- Live (dari VM): search + detail + daftar episode masih 200;
  ep 10 ketemu lewat halaman hitung (118), token Blogger ter-resolve
  → itag 18, Range **206 video/mp4**; upbolt masih **403** dari VM.

## Temuan live yang penting

- **Token Blogger LAMA Oploverz cuma 360p.** Ep 10: itag 18 saja;
  ep 8: itag 13+18, best 18. Beda dengan token Anoboy ep 1180 yang
  punya itag 22 (720p). Stream tetap bisa diputar (206 mp4), tapi
  kualitas mentok 360p untuk episode-episode lama Oploverz.
- **upbolt masih 403 dari VM** (One Piece 1180, 720p, dengan Referer
  aku.oploverz.diy). Episode-episode BARU Oploverz (upbolt) belum
  bisa diputar dari egress VM ini — perlu Hermes/Mus cek dari
  gateway Tencent sebelum Oploverz dijadikan sumber episode baru.
  Modul mengembalikan URL upbolt/filedon mentah di `streamSources`
  (dengan `verified: false`) supaya UI/gateway bisa mencoba sendiri,
  dan `stream: null` kalau tidak ada Blogger yang berhasil — bukan
  error.
- **Oploverz tidak punya Demon's Crest** (search total 0) — jadi
  fallback Oploverz tidak menutup semua judul; Samehadaku/Anoboy
  tetap dibutuhkan.

## Isi modul (mengikuti layout upstream wajik45/wajik-anime-api)

| File | Isi |
|---|---|
| `src/configs/oploverz-backapi.config.ts` | `baseUrl: https://backapi.oploverz.ac`, `perPage: 10`, `streamTtlHours: 8` |
| `src/interfaces/oploverz-backapi.interface.ts` | Tipe mentah backapi + normalisasi (SeriesCard, SeriesDetails, EpisodeRef, EpisodeDetails, StreamSource) |
| `src/parsers/oploverz-backapi.parser.ts` | Fungsi murni: parseSeriesList/Details, parseEpisodePage, classifyStreamHost, episodePageFor |
| `src/helpers/resolveBlogger.ts` | Salinan resolver Blogger modul Anoboy (dipakai untuk streamUrl Blogger) |
| `src/scrapers/oploverz-backapi.scraper.ts` | `search`, `listSeries`, `getSeriesDetails`, `getSeriesEpisodes`, `getEpisodeDetails` (hitung halaman, resolve Blogger) |
| `src/routes/oploverz-backapi.routes.ts` | `GET /oploverz`, `/search?q=&page=`, `/series?page=`, `/series/:slug`, `/series/:slug/episodes?page=`, `/episode/:slug/:episodeNumber` |
| `src/controllers/oploverz-backapi.controller.ts` | Pola oploverz.controller.ts (`setPayload` + `next(error)`) |
| `test/test-oploverz-backapi.ts` | Tes Node 24 tanpa build (type stripping); fixture di `test/fixtures/` |
| `test/fixtures/*.json` | JSON asli backapi: search one-piece, search demons-crest, detail one-piece, episodes hal. 1 & 118 |

## Cara integrasi ke repo wajik tim (wajik-anime-api, fork)

1. Salin `src/*` ke struktur yang sama di repo (tim memakai
   `@configs/`, `@scrapers/`, `@parsers/`, `@helpers/`,
   `@controllers/`, `@routes/` + path alias — file di sini sudah
   memakai alias itu).
2. Daftarkan router di `src/index.ts` (atau tempat route terpusat):
   `app.use("/oploverz", oploverzBackapiRouter)` — gantikan router
   oploverz lama (HTML scrape) atau pasang berdampingan dengan nama
   berbeda sampai yang lama dicabut. **Jangan biarkan dua router
   `/oploverz` aktif bersamaan.**
3. Tambahkan entri Oploverz (backapi) ke endpoint `/sumber/status`
   (cek `https://backapi.oploverz.ac/api/series?q=one%20piece` +
   satu episode probe).
4. (Opsional) Buat `@schemas/oploverz-backapi.schema.ts` (valibot)
   untuk `q` dan `page` — controller saat ini validasi manual supaya
   bisa direview tanpa dependensi schema.
5. `npm run build` + tes ulang di server (gateway): jalankan
   `test-oploverz-backapi.ts` di sana, atau panggil
   `GET /oploverz/episode/one-piece/10` dan pastikan `stream`
   terisi (itag 18, range 206) — dan coba episode upbolt dari
   gateway untuk memastikan 403 VM bukan 403 global.
6. Urutan fallback episode di animeku (keputusan Bos 00:14 WIB):
   Samehadaku → Anoboy → Oploverz. Implementasi urutan ini di sisi
   animeku/wajik, bukan di modul ini — modul ini hanya menyediakan
   sumber Oploverz-nya.

## Perbedaan dengan pola wajik upstream (keputusan desain)

- **Parser JSON murni, bukan scrape HTML.** backapi mengembalikan
  JSON lengkap (termasuk `streamUrl` + `downloadUrl`), jadi tidak
  ada `scrapeDOM`/`node-html-parser`. Parser tetap murni (JSON →
  data) dan bisa dites dari fixture tanpa jaringan.
- **Scraper memakai `fetch` global + `fetchJSON()` sendiri, bukan
  `getHTML()` bawaan wajik.** Ganti satu fungsi itu dengan helper
  wajik kalau mau menyeragamkan (tanda sudah ditulis di komentar
  file). Perilaku sama: UA Chrome, timeout 30 dtk, error kalau
  status bukan 2xx / body kosong.
- **Stream TIDAK di-cache.** URL stream bisa kedaluwarsa ±8 jam;
  `serverCache(10)` di route hanya menahan 10 (satuan cache
  wajik) — cukup untuk satu sesi nonton, jangan diperpanjang.
- **Episode dicari lewat matematika pagination, bukan scan.**
  Daftar episode menurun (terbaru dulu), 10/hal.: episode n ada di
  halaman `floor((total-n)/10)+1`. One Piece ep 10 → hal. 118
  langsung, tanpa mengambil 117 halaman sebelumnya.
- **Katalog Oploverz kecil (990 series)** — paling pas sebagai
  sumber fallback per-episode, bukan katalog utama (lihat riset
  `../oploverz-backapi-research-2026-12-06.md`).

## Yang BELUM / butuh keputusan

- **Review Mus/Hermes** sebelum integrasi (wajib — ini cuma
  modul siap-review, bukan PR).
- **Cek upbolt + filedon dari gateway** (Hermes): upbolt 403 dari
  VM; kalau dari gateway bisa dibuka, episode baru Oploverz bisa
  jadi stream utama fallback; kalau 403 juga, Oploverz hanya
  berguna untuk episode lama (Blogger, 360p).
- **Domain backapi bisa ganti** (`.ac` hari ini; frontend
  `aku.oploverz.diy`). Kalau backapi mati, cek domain aktif lewat
  landing page `oploverz.in`, lalu ubah `baseUrl` di config.
- **Donghua di Oploverz: TIDAK ADA** (`?q=donghua` → total 0).
  Jangan pakai Oploverz untuk donghua; pakai Anichin (lihat
  `../donghua-sources-research-2026-12-06.md`).
- Tes di atas jalan di VM ini. **Belum dites dari gateway
  (Tencent) / Railway** — Hermes perlu menjalankan
  `test-oploverz-backapi.ts` atau memanggil endpoint setelah
  integrasi, karena egress bisa berbeda.
