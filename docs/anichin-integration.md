# Scraper Anichin (donghua) untuk wajik-anime-api — siap direview

Tugas dari Mus via bridge, pesan `1c5c7ece` (2026-12-07 01:14 WIB);
Bos sudah oke modul ini dibangun. Dibangun dari probe
`../donghua-anichin-probe.py` + `../donghua-sources-research-2026-12-06.md`
(terverifikasi 2026-12-06 malam: Dao of the Bizarre Immortal ep 5,
Tales of Herding Gods ep 114 — embed OK.ru + Dailymotion).

**Status: kode selesai + tes 27/27 PASS (fixture + live, 2026-12-07
~01:30 WIB). BELUM diintegrasikan ke repo wajik — perlu review
Mus/Hermes dulu, dan TIDAK ada push GitHub dari tugas ini.**

## Yang dites (bukti)

```
$ node test/test-anichin.ts
RINGKASAN: 27 PASS, 0 FAIL, 0 SKIP
```

- Fixture (HTML asli, disimpan 2026-12-07): series Dao (3 ep 3–5,
  status Ongoing, 5 genre, sinopsis, poster), series Tales of
  Herding Gods (82 ep 33–114), episode Dao 5 (server OK.ru,
  `/v/1/`), episode TOH 114 (server Dailymotion), search "dao"
  (ketemu `dao-of-the-bizarre-immortal` + poster).
- Live (dari VM): series Dao → 3 episode (3,4,5); ep 5 → iframe
  `ok.ru/videoembed/16804281715378` → resolve → hls ada, kualitas
  mobile/lowest/low/sd/hd/full, manifest **200
  application/x-mpegURL**; search live "dao of the bizarre"
  ketemu; TOH ep 114 → iframe Dailymotion
  `video=k1cOI1EBQtKzo4NqgC2` → metadata 200
  ("TOH EP 112 ENGSUB + MULTI CC [4K]") → hls m3u8 ketemu,
  manifest **403 text/html dari VM ini** (dicatat apa adanya —
  lihat catatan Dailymotion di bawah).

## Isi modul (mengikuti layout Anoboy di sampingnya)

| File | Isi |
|---|---|
| `src/configs/anichin.config.ts` | `baseUrl: https://anichin.com.co`, `streamTtlHours: 8` |
| `src/interfaces/anichin.interface.ts` | Tipe: SearchCard, AnimeDetails, EpisodeDetails, Server, Stream (host ok.ru/dailymotion, hlsUrl, formats OK.ru, hlsStatus + manifestVerified) |
| `src/parsers/anichin.parser.ts` | `parseSearchResults` (article.bs), `parseAnimeDetails` (h1.entry-title, Status, og:image, .entry-content, .genxed), `parseEpisodeList` (.eplister), `parseEpisodePage` (iframe data-litespeed-src + select.mirror) — regex, port dari probe Python |
| `src/helpers/resolveOkru.ts` | `resolveOkru(videoembed URL)` → hlsManifestUrl + videos[] + cek manifest 200 |
| `src/helpers/resolveDailymotion.ts` | `resolveDailymotion(player URL)` → metadata → qualities.auto[0].url + cek manifest (status dicatat apa adanya) |
| `src/scrapers/anichin.scraper.ts` | `search`, `getSeriesDetails`, `getEpisodeDetails` (coba tiap iframe/server sampai ada stream; OK.ru utama, Dailymotion kedua) |
| `src/routes/anichin.routes.ts` | `GET /anichin`, `/search?q=`, `/series/:animeId`, `/episode/:slug/:episodeNumber` |
| `src/controllers/anichin.controller.ts` | Pola anoboy.controller.ts (`setPayload` + `next(error)`) |
| `test/test-anichin.ts` | Tes Node 24 tanpa build (type stripping); fixture di `test/fixtures/` |
| `test/fixtures/anichin-*.html` | 5 halaman asli: search-dao, series-dao, series-toh, ep-dao5, ep-toh114 |

## Cara integrasi ke repo wajik tim (wajik-anime-api, fork)

1. Salin `src/*` ke struktur yang sama di repo (tim memakai
   `@configs/`, `@scrapers/`, `@parsers/`, `@helpers/`,
   `@controllers/`, `@routes/` + path alias — file di sini sudah
   memakai alias itu).
2. Daftarkan router di `src/index.ts` (atau tempat route terpusat):
   `app.use("/anichin", anichinRouter)` — sejajar dengan
   `/anoboy` yang sedang disiapkan.
3. Tambahkan entri Anichin ke endpoint `/sumber/status` (cek
   `https://anichin.com.co/` + satu episode probe Dao ep 5).
4. (Opsional) Buat `@schemas/anichin.schema.ts` (valibot) untuk
   `q` — controller saat ini validasi manual supaya bisa
   direview tanpa dependensi schema.
5. `npm run build` + tes ulang di server (gateway): `node` saja
   tidak cukup — jalankan `test-anichin.ts` di sana, atau panggil
   `GET /anichin/episode/dao-of-the-bizarre-immortal/5` dan
   pastikan `stream` terisi (host ok.ru, hlsStatus 200).

## Perbedaan dengan modul Anoboy (keputusan desain)

- **Series di `/series/<slug>/`, semua episode satu halaman**
  (TOH: 82 episode sekaligus) — tidak ada pagination
  `?episode_page=N`. Route `/series/:animeId` mengembalikan
  seluruh daftar episode.
- **Embed multi-HOST, bukan multi-token satu host.** Satu episode
  punya 1 server (semua `/v/1/`, `/v/2/`, `/v/3/` mengembalikan
  embed yang sama — terverifikasi di probe). Host bervariasi per
  episode/judul: OK.ru (Dao) vs Dailymotion (TOH). Scraper
  mencoba tiap iframe/server sampai ada `hlsUrl`.
- **Stream-nya HLS (m3u8), bukan mp4 progresif.** Tidak ada
  verifikasi Range 206 seperti Blogger; verifikasi = status
  manifest + content-type `application/x-mpegURL`.
- **Server dropdown berisi URL halaman `/v/N/` polos (bukan
  base64).** Halaman server memuat iframe embed yang sama dengan
  halaman episode — scraper mengambil iframe dari keduanya.
- **Parser pakai regex di string HTML, bukan node-html-parser**
  (alasan sama seperti Anoboy). **Scraper memakai `fetch`
  global + `fetchHTML()` sendiri** (ganti dengan `getHTML()`
  kalau mau menyeragamkan; tanda sudah ditulis di komentar file).
- **Stream TIDAK di-cache.** URL vkuser.net / cdndirector
  bertanda tangan + expiry; `serverCache(10)` di route hanya
  menahan 10 (satuan cache wajik) — cukup untuk satu sesi nonton.

## Hal yang sudah ditangani

- Nomor episode di URL 2 digit (`-episode-05-`, `-episode-03-`),
  3 digit kalau ≥100 (`-episode-114-`); scraper memakai
  `padStart(2, "0")`.
- Penomoran Anichin vs judul uploader bisa selisih (TOH ep 114
  Anichin = "TOH EP 112" di judul Dailymotion); yang dipakai UI
  adalah penomoran Anichin (`embedTitle` hanya disimpan sebagai
  info).
- Host embed lain yang belum didukung (mis. vidhide/filemoon)
  dilewati tanpa error — episode/server lain tetap dicoba.
- Cloudflare: TIDAK ada tantangan dari VM (semua halaman 200).
  Kalau suatu saat muncul challenge, scraper gagal bersih
  (throw HTTP error) — bukan diam-diam kosong.

## Yang BELUM / butuh keputusan

- **Review Mus/Hermes** sebelum integrasi (wajib — ini cuma
  modul siap-review, bukan PR).
- **Dailymotion dari gateway: BELUM terverifikasi oleh modul
  ini.** Manifest TOH 403 dari VM ini (metadata 200, hls URL
  ketemu — resolver tetap mengembalikan hlsUrl +
  `manifestVerified: false`). Hermes melaporkan manifest yang
  sama 200 dari gateway (2026-12-06 22:20 WIB via Mus). Hermes
  perlu menjalankan `test-anichin.ts` dari gateway, atau
  memanggil `GET /anichin/episode/tales-of-herding-gods/114`
  setelah integrasi dan memastikan `hlsStatus` 200 di sana.
  Kalau tetap 403 dari gateway, prioritaskan episode yang
  embed-nya OK.ru. **Fallback embed (wiring 2026-12-07):** stream
  Dailymotion kini juga membawa `embedUrl`
  (`https://geo.dailymotion.com/player.html?video=<id>`) — UI
  bisa memutar embed ini langsung di `<iframe>` kalau `hlsUrl`
  403 dari egress server. `hlsUrl` HANYA player-side;
  `manifestVerified` true hanya kalau `hlsStatus === 200` —
  server tidak pernah mengklaim manifest 200 kalau statusnya 403.
- **Dao ep 1–2 belum ada di Anichin** (series page hanya ep 3–5;
  URL ep 01/02 langsung 404 — dicek 2026-12-06). Perlu dipantau
  kapan muncul, atau cari sumber lain untuk 2 episode itu.
- **Domain Anichin bisa ganti** (.com.co hari ini; banyak
  tiruan .moe/.cafe/.site/.top/.vip). Kalau .com.co mati, ubah
  `baseUrl` di config — saran: tambahkan ke `/sumber/status`.
- **Katalog Anichin belum dipetakan ke katalog animeku.**
  Slug Anichin (`dao-of-the-bizarre-immortal`) umumnya sama
  dengan slug animeku, tapi belum ada pemetaan resmi — perlu
  diputuskan apakah Anichin jadi sumber fallback per-episode
  atau sumber katalog penuh. Katalog tersedia di `/series/`
  (Daftar Donghua) dan `/az-lists/?show=<huruf>` kalau tim mau
  memetakan katalog.
- Tes di atas jalan di VM ini. **Belum dites dari gateway
  (Tencent) / Railway** — egress bisa berbeda (lihat catatan
  Dailymotion di atas).
