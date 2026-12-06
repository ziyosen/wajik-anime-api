# Scraper Anoboy untuk wajik-anime-api — siap direview

Tugas dari Mus via bridge, pesan `149a2177-6643-47e4-8c87-119151b0829b`
(2026-12-06 20:50 WIB). Dibangun dari prototipe
`../anoboy-proto/anoboy_proto.py` (terverifikasi 2026-12-06 siang:
One Piece ep 1180, Tokyo Revengers ep 10, Demon's Crest ep 6 —
embed Blogger + mp4 720p, Range 206).

**Status: kode selesai + tes 18/18 PASS (fixture + live, 2026-12-06 malam).
BELUM diintegrasikan ke repo wajik — perlu review Mus/Hermes dulu,
dan TIDAK ada push GitHub dari tugas ini.**

## Yang dites (bukti)

```
$ node test/test-anoboy.ts
RINGKASAN: 18 PASS, 0 FAIL, 0 SKIP
```

- Fixture (HTML asli dari prototipe): detail One Piece (46 ep hal. 1,
  terbaru 1180, 24 halaman), pagination hal. 2 (ep 1090–1133),
  episode 1180 (server Blogger), search "one piece" (6 kartu),
  Tokyo Revengers (10 ep), Demon's Crest (6 ep).
- Live (malam ini, dari VM): episode One Piece 1180 → server Blogger →
  resolve → itag 18 + 22, Range **206 video/mp4**; search live
  "demons crest" ketemu.

## Isi modul (mengikuti layout upstream wajik45/wajik-anime-api)

| File | Isi |
|---|---|
| `src/configs/anoboy.config.ts` | `baseUrl: https://anoboy.be`, `episodesPerPage: 50`, `streamTtlHours: 8` |
| `src/interfaces/anoboy.interface.ts` | Tipe: SearchCard, AnimeDetails, EpisodeDetails, Server, StreamFormat |
| `src/parsers/anoboy.parser.ts` | `parseSearchResults`, `parseAnimeDetails`, `parseEpisodeList`, `parseEpisodePage` — regex, port 1:1 dari prototipe Python |
| `src/helpers/resolveBlogger.ts` | `resolveBlogger(video.g URL)` → formats googlevideo + verifikasi Range 206 |
| `src/scrapers/anoboy.scraper.ts` | `search`, `getAnimeDetails`, `getAnimeEpisodePage`, `getEpisodeDetails` (coba tiap server sampai ada stream) |
| `src/routes/anoboy.routes.ts` | `GET /anoboy`, `/search?q=`, `/anime/:animeId`, `/anime/:animeId/episodes?page=`, `/episode/:slug/:episodeNumber` |
| `src/controllers/anoboy.controller.ts` | Pola oploverz.controller.ts (`setPayload` + `next(error)`) |
| `test/test-anoboy.ts` | Tes Node 24 tanpa build (type stripping); fixture di `test/fixtures/` + `../anoboy-proto/*.html` |
| `test/fixtures/anoboy-search-one-piece.html` | Halaman search asli, 2026-12-06 malam |

## Cara integrasi ke repo wajik tim (wajik-anime-api, fork)

1. Salin `src/*` ke struktur yang sama di repo (tim memakai
   `@configs/`, `@scrapers/`, `@parsers/`, `@helpers/`,
   `@controllers/`, `@routes/` + path alias — file di sini sudah
   memakai alias itu).
2. Daftarkan router di `src/index.ts` (atau tempat route terpusat):
   `app.use("/anoboy", anoboyRouter)` — sejajar dengan
   `/otakudesu`, `/kuramanime`, `/samehadaku`, `/animekiid` yang
   sudah live di `apinime.xinquins.de5.net`.
3. Tambahkan entri Anoboy ke endpoint `/sumber/status` (cek
   `https://anoboy.be/` + satu episode probe).
4. (Opsional) Buat `@schemas/anoboy.schema.ts` (valibot) untuk
   `q` dan `page` — controller saat ini validasi manual supaya
   bisa direview tanpa dependensi schema.
5. `npm run build` + tes ulang di server (gateway): `node` saja
   tidak cukup — jalankan `test-anoboy.ts` di sana, atau panggil
   `GET /anoboy/episode/one-piece/1180` dan pastikan `stream`
   terisi (itag 22, range 206).

## Perbedaan dengan pola wajik upstream (keputusan desain)

- **Parser pakai regex di string HTML, bukan node-html-parser.**
  Alasan: pola markup Anoboy sudah terbukti stabil dan regex-nya
  port langsung dari prototipe yang terverifikasi. Kalau tim mau
  menyeragamkan ke `scrapeDOM` + `node-html-parser`, fungsi parser
  tetap bisa dipakai ulang karena semuanya murni (string → data).
- **Scraper memakai `fetch` global + `fetchHTML()` sendiri, bukan
  `getHTML()` bawaan wajik.** Ganti satu fungsi itu dengan
  `getHTML()` kalau mau menyeragamkan (tanda sudah ditulis di
  komentar file). Perilaku sama: UA Chrome, timeout 30 dtk,
  error kalau status bukan 2xx / body kosong.
- **Stream TIDAK di-cache.** URL googlevideo kedaluwarsa ±8 jam;
  `serverCache(10)` di route hanya menahan 10 (satuan cache
  wajik) — cukup untuk satu sesi nonton, jangan diperpanjang.
  Kalau cache dinaikkan, stream bisa mati sebelum cache habis.

## Hal yang sudah ditangani

- Daftar episode >50: pagination `?episode_page=N` (One Piece:
  24 halaman). Endpoint `/anime/:animeId/episodes?page=N`
  mengekspos ini; UI harus loop sampai `totalEpisodes` tercapai.
- Token Blogger mati: `getEpisodeDetails` mencoba server
  berikutnya; kalau semua mati, `stream: null` (bukan error) —
  kasus nyata: Tokyo Revengers ep 1 (token tanpa `streamingData`).
- Multi-server Anoboy = multi-token Blogger, bukan multi-host:
  semua server yang dicek mengarah ke `blogger.com/video.g`.
- Pencarian: `/?s=<keyword>`, kartu `a.abch-card.abch-series`
  (slug + poster + judul). Terverifikasi: "one piece" → 6 kartu.
- Cloudflare: TIDAK ada tantangan dari VM (semua halaman 200,
  ~1 dtk). Kalau suatu saat muncul challenge, scraper ini akan
  gagal bersih (throw HTTP error) — bukan diam-diam kosong.

## Yang BELUM / butuh keputusan

- **Review Mus/Hermes** sebelum integrasi (wajib — ini cuma
  modul siap-review, bukan PR).
- **Domain Anoboy bisa ganti** (.be hari ini; pernah .by/.nl/
  .wiki/.io). Kalau .be mati, ubah `baseUrl` di config — tapi
  perlu yang memantau. Saran: tambahkan ke `/sumber/status`.
- **Katalog Anoboy belum dipetakan ke katalog animeku.**
  Slug Anoboy (`one-piece`) umumnya sama dengan slug animeku,
  tapi belum ada pemetaan resmi — perlu diputuskan apakah
  Anoboy jadi sumber fallback per-episode (paling masuk akal:
  ya, karena embed-nya paling mudah di-resolve) atau sumber
  katalog penuh.
- **Donghua di Anoboy: TIDAK ADA.** Kategori DonghuaList
  (`?abch_view=donghua`) kosong — "Belum ada judul yang diberi
  kategori ini." (dicek 2026-12-06 malam). Jangan pakai Anoboy
  untuk donghua; pakai Anichin (lihat
  `../donghua-sources-research-2026-12-06.md`).
- Tes di atas jalan di VM ini. **Belum dites dari gateway
  (Tencent) / Railway** — Hermes perlu menjalankan
  `test-anoboy.ts` atau memanggil endpoint setelah integrasi,
  karena egress bisa berbeda (ingat: Sanka 403 dari semua
  egress, AnimeSail mati dari VM).
