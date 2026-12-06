# Scraper Komiku untuk wajik-anime-api — siap direview

Tugas dari Mus via bridge, pesan `1c5c7ece` (2026-12-07 01:14 WIB);
Bos sudah oke modul ini dibangun. Dibangun mengikuti pola modul
Anoboy (`../anoboy-wajik-scraper/`) dan riset sumber komik
`../komik-sources-research-2026-12-06.md` (Komiku prioritas 1).

**Status: kode selesai + tes 41/41 PASS (fixture + live, 2026-12-07
~01:30 WIB). BELUM diintegrasikan ke repo wajik — perlu review
Mus/Hermes dulu, dan TIDAK ada push GitHub dari tugas ini.
Komikstation (prioritas 2/cadangan) TIDAK dibangun di tugas ini.**

## Yang dites (bukti)

```
$ node test/test-komiku.ts
RINGKASAN: 41 PASS, 0 FAIL, 0 SKIP
```

- Fixture (HTML asli, disimpan saat probe): search "ao ashi"
  (10 kartu, Ao Ashi + Brotherfoot), detail Ao Ashi (409 chapter,
  terbaru 410, status Ongoing, author Yūgo Kobayashi), detail
  One Piece (1.220 chapter, terbaru 1201), chapter Ao Ashi 1
  (64 gambar jpg), chapter One Piece 1201 (18 gambar webp).
- Live (dari VM): search "ao ashi" dan "spy x family" ketemu;
  detail Ao Ashi 409 chapter / terbaru 410; chapter 1 = 64 gambar;
  gambar 1 `GET https://img.komiku.org/uploads2/2558986-1.jpg`
  → **200 image/jpeg** (132.779 byte).
- Sintaks semua file TS lolos esbuild (transform, tanpa bundle).

## Isi modul (mengikuti layout upstream wajik-anime-api)

| File | Isi |
|---|---|
| `src/configs/komiku.config.ts` | `baseUrl: https://komiku.org`, `apiBaseUrl: https://api.komiku.org` |
| `src/interfaces/komiku.interface.ts` | Tipe: SearchCard, MangaDetails, ChapterRef, ChapterDetails, ChapterImage |
| `src/parsers/komiku.parser.ts` | `parseSearchResults`, `parseMangaDetails`, `parseChapterList`, `parseChapterImages`, `normalizeChapterNumber` — regex, fungsi murni |
| `src/scrapers/komiku.scraper.ts` | `search`, `getMangaDetails`, `getChapterImages` (fetch + UA Chrome, timeout 30 dtk) |
| `src/routes/komiku.routes.ts` | `GET /komiku`, `/search?q=`, `/manga/:mangaId`, `/chapter/:chapterSlug` |
| `src/controllers/komiku.controller.ts` | Pola anoboy.controller.ts (`setPayload` + `next(error)`) |
| `test/test-komiku.ts` | Tes Node 24 tanpa build (type stripping); fixture di `test/fixtures/` |
| `test/fixtures/*.html` | Search Ao Ashi, detail Ao Ashi + One Piece, chapter Ao Ashi 1 + One Piece 1201, feed update (bukti endpoint salah) |

## Cara integrasi ke repo wajik tim (wajik-anime-api, fork)

1. Salin `src/*` ke struktur yang sama di repo (tim memakai
   `@configs/`, `@scrapers/`, `@parsers/`, `@controllers/`,
   `@routes/` + path alias — file di sini sudah memakai alias itu).
2. Daftarkan router di `src/index.ts` (atau tempat route terpusat):
   `app.use("/komiku", komikuRouter)` — sejajar dengan `/anoboy`
   dan sumber lain.
3. Tambahkan entri Komiku ke endpoint `/sumber/status` (cek
   `https://komiku.org/` + satu chapter probe).
4. (Opsional) Buat `@schemas/komiku.schema.ts` (valibot) untuk `q`
   — controller saat ini validasi manual supaya bisa direview
   tanpa dependensi schema.
5. `npm run build` + tes ulang di server (gateway): jalankan
   `test-komiku.ts` di sana, atau panggil
   `GET /komiku/chapter/ao-ashi-chapter-1` dan pastikan
   `images.length === 64`.

## Gambar JANGAN di-cache permanen di server

Scraper ini hanya mengembalikan URL hotlink `img.komiku.org`
untuk ditampilkan langsung oleh UI — tidak ada unduhan/penyimpanan
gambar di sisi server. Terverifikasi: gambar `GET 200 image/jpeg`
tanpa Referer maupun dengan Referer (tidak ada proteksi hotlink
yang terdeteksi). Kalau suatu saat CDN memblokir hotlink, yang
perlu diubah hanya cara UI memuat gambar (mis. proxy dengan cache
pendek), bukan scraper ini.

## Temuan penting saat membangun (sudah ditangani)

- **Pencarian judul yang benar ada di `api.komiku.org/manga/?s=`,
  BUKAN `komiku.org/?s=` / `api.komiku.org/?s=`.** Endpoint tanpa
  `/manga/` mengembalikan feed update chapter (kartu "Untitled") —
  terbukti: search "ao ashi" di sana cuma menghasilkan 1 kartu
  manga (Brotherfoot) dan "Ao Ashi" sendiri hilang. Fixture
  `komiku-search-updates-ao-ashi.html` mendokumentasikan ini.
- **Query harus kata dipisah spasi ("ao ashi"); "ao-ashi" (tanda
  hubung) mengembalikan "Tidak ada hasil pencarian yang
  ditemukan."** (dicek live 2026-12-06).
- **Gambar chapter itu lazy-load: URL ada di `data-src`, BUKAN
  `src`.** Parser membaca `data-src` pada `<img class="klazy">`
  (fallback ke `src` kalau `data-src` tidak ada). Urutan baca dari
  atribut `id` numerik, lalu dinomori ulang 1..N.
- **Normalisasi nomor chapter:** href memakai "06" (chapter 6)
  dan "1-1"/"140-5" (chapter desimal 1.1/140.5). Parser
  menormalisasi ke angka (`normalizeChapterNumber`) dan dedupe
  berdasarkan nomor itu. Ao Ashi: 409 href unik = 409 nomor unik
  (min 1, maks 410; nomor bulat 76 dan 371 tidak ada di daftar —
  kemungkinan dihapus/dinomori ulang oleh sumber, bukan bug parser).
- **Prefix chapter bisa beda dari slug manga:** chapter
  "one-piece-..." → manga "komik-one-piece-indo". Karena itu route
  chapter memakai `:chapterSlug` lengkap ("one-piece-chapter-1201"),
  bukan slug manga + nomor. `mangaSlug` diambil dari tautan
  `/manga/` di halaman chapter.
- **Judul detail diambil dari dalam `<h1>`:** breadcrumb di atas
  halaman juga punya `<span itemprop="name">Komiku</span>` yang
  akan menang kalau dicari global (bug ini sempat membuat judul
  terbaca "Komiku" — sudah diperbaiki dan dites).
- **Daftar chapter lengkap ada di HTML statis, tanpa pagination:**
  terverifikasi untuk One Piece (1.220 chapter, semua di 1 halaman,
  `numberOfItems` meta = 1.220). Tidak ada halaman `?page=` untuk
  daftar chapter.
- **Format gambar campuran:** `.jpg` (Ao Ashi, pola
  `uploads2/<id>-<n>.jpg`) dan `.webp` (One Piece, pola
  `upload5/<slug>/<chapter>/<tanggal>/<n>.webp`). Parser tidak
  menebak pola URL — semua URL diambil dari HTML chapter.
- Cloudflare: TIDAK ada tantangan dari VM (semua halaman 200,
  ~1-3 dtk). Kalau suatu saat muncul challenge, scraper ini akan
  gagal bersih (throw HTTP error) — bukan diam-diam kosong.

## Perbedaan dengan pola wajik upstream (keputusan desain)

- **Parser pakai regex di string HTML, bukan node-html-parser.**
  Sama seperti modul Anoboy: pola markup sudah terbukti stabil
  lewat probe, dan semua fungsi parser murni (string → data).
- **Scraper memakai `fetch` global + `fetchHTML()` sendiri, bukan
  `getHTML()` bawaan wajik.** Ganti satu fungsi itu dengan
  `getHTML()` kalau mau menyeragamkan (tanda sudah ditulis di
  komentar file). Perilaku sama: UA Chrome, timeout 30 dtk,
  error kalau status bukan 2xx / body kosong.
- **Parser tidak mengimpor config saat runtime** (nilai baseUrl
  ditulis juga di parser, dengan komentar "harus sama") supaya
  `test-komiku.ts` bisa jalan dengan Node type-stripping tanpa
  build — sama seperti anoboy.parser.ts. Scraper tetap memakai
  config sebagai sumber utama.
- **`serverCache(10)` di route** mengikuti Anoboy. Catatan: cache
  ini menahan hasil scrape (daftar chapter/gambar), bukan gambar
  itu sendiri — gambar tetap hotlink ke CDN sumber.

## Yang BELUM dicek / butuh keputusan

- **Review Mus/Hermes** sebelum integrasi (wajib — ini cuma
  modul siap-review, bukan PR).
- **Domain Komiku bisa ganti** (.org hari ini; `.id` 301 ke `.org`;
  `.monster`/`.sbs` beredar tapi BELUM terverifikasi — jangan
  hardcode sebagai fallback sebelum ada yang mengeceknya hidup).
  Kalau `.org` mati, ubah `baseUrl` di config — tapi perlu yang
  memantau. Saran: tambahkan ke `/sumber/status`.
- **Pencarian mengembalikan maks. 10 kartu; pagination hasil cari
  belum dicek** (respons `/manga/?s=` tidak memuat tautan halaman
  berikut; listing `/manga/page/N/` punya pagination, tapi belum
  dipetakan apakah parameter yang sama berlaku untuk pencarian).
  Judul dengan >10 hasil yang mirip mungkin butuh halaman berikut.
- **Tipe lain selain Manga/Manhwa/Manhua** belum terlihat di sampel
  (semua kartu yang dicek bertipe Manga/Manhwa); parser menyimpan
  apa pun isi `<b>` di kartu, jadi tipe baru tidak akan merusak
  parse — tapi belum terverifikasi.
- **Tes di atas jalan di VM ini. Belum dites dari gateway
  (Tencent) / Railway** — Hermes perlu menjalankan
  `test-komiku.ts` atau memanggil endpoint setelah integrasi,
  karena egress bisa berbeda (ingat: BacaKomik/Komikcast 000
  dari VM, Sanka 403 dari semua egress).
- **Pemetaan katalog komik ke animeku belum diputuskan** (apakah
  Komiku jadi sumber baca-komik penuh di aplikasi, atau hanya
  fallback per judul). Slug Komiku umumnya judul-asli yang
  di-slugify (`ao-ashi`), tapi ada pengecualian (`komik-one-piece-indo`).
