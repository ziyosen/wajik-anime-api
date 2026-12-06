// Tes scraper Komiku — jalan dengan Node 24+ TANPA build step
// (type stripping bawaan). Fixture = HTML asli yang disimpan saat
// probe 2026-12-06/07. Bagian LIVE memakai jaringan dan boleh SKIP
// kalau offline; bagian FIXTURE harus selalu PASS.
//
// Jalankan:  node test/test-komiku.ts
// (dari direktori komiku-wajik-scraper/)

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import komikuParser, { normalizeChapterNumber } from "../src/parsers/komiku.parser.ts";

// Catatan: src/scrapers/komiku.scraper.ts TIDAK di-import di sini karena
// import .js-nya (gaya wajik, untuk hasil compile tsc) tidak bisa
// di-resolve oleh Node type-stripping tanpa build. Alur live scraper
// direplikasi di bawah dengan fetch + parser yang sama persis dengan
// yang dipakai scraper (lihat search/getMangaDetails/getChapterImages).
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
async function fetchHTML(url: string): Promise<string> {
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} untuk ${url}`);
  return r.text();
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(p, "utf-8");

let pass = 0;
let fail = 0;
let skip = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) {
    pass++;
    console.log(`PASS ${name}${extra ? " — " + extra : ""}`);
  } else {
    fail++;
    console.log(`FAIL ${name}${extra ? " — " + extra : ""}`);
  }
}

console.log("== UNIT: normalizeChapterNumber ==");
check('normalisasi "06" -> 6', normalizeChapterNumber("06") === 6);
check('normalisasi "1-1" -> 1.1', normalizeChapterNumber("1-1") === 1.1);
check('normalisasi "140-5" -> 140.5', normalizeChapterNumber("140-5") === 140.5);
check('normalisasi "Chapter 410" -> 410', normalizeChapterNumber("Chapter 410") === 410);

console.log("== FIXTURE: parseSearchResults (komiku-search-ao-ashi.html) ==");
const search = komikuParser.parseSearchResults(
  read(join(root, "test", "fixtures", "komiku-search-ao-ashi.html")),
);
check("search 'ao ashi' 10 kartu", search.length === 10, `${search.length} kartu`);
check(
  "search berisi ao-ashi",
  search.some((c) => c.slug === "ao-ashi"),
  search.map((c) => c.slug).join(", "),
);
const ao = search.find((c) => c.slug === "ao-ashi");
check("ao-ashi title", ao?.title === "Ao Ashi", ao?.title ?? "-");
check("ao-ashi type Manga", ao?.type === "Manga", ao?.type ?? "-");
check("ao-ashi poster thumbnail.komiku.org", ao?.poster?.includes("thumbnail.komiku.org") ?? false);
check("ao-ashi latestChapter 410", ao?.latestChapter === 410, `latest=${ao?.latestChapter}`);
check("ao-ashi firstChapter 1", ao?.firstChapter === 1, `first=${ao?.firstChapter}`);

console.log("== FIXTURE: parseSearchResults feed update (api ?s= tanpa /manga/) ==");
// Feed update chapter BUKAN endpoint pencarian: isinya kartu chapter
// "Untitled" + sesekali satu kartu manga. Buktinya di sini cuma 1
// kartu (Brotherfoot) dan "Ao Ashi" sendiri HILANG — makanya scraper
// memakai api.komiku.org/manga/?s=, bukan endpoint ini.
const updRes = komikuParser.parseSearchResults(
  read(join(root, "test", "fixtures", "komiku-search-updates-ao-ashi.html")),
);
check("feed update -> cuma 1 kartu manga", updRes.length === 1, `${updRes.length} kartu`);
check(
  "feed update -> 'ao-ashi' TIDAK ketemu (bukti endpoint salah)",
  !updRes.some((c) => c.slug === "ao-ashi"),
);

console.log("== FIXTURE: parseMangaDetails (komiku-detail-ao-ashi.html) ==");
const detail = komikuParser.parseMangaDetails(
  read(join(root, "test", "fixtures", "komiku-detail-ao-ashi.html")),
  "ao-ashi",
);
check("ao-ashi title", detail.title === "Ao Ashi", detail.title);
check("ao-ashi status Ongoing", detail.status === "Ongoing", String(detail.status));
check("ao-ashi type Manga", detail.type === "Manga", String(detail.type));
check("ao-ashi author", detail.author === "Yūgo Kobayashi", detail.author ?? "-");
check("ao-ashi genre Sports", detail.genres.includes("Sports"), detail.genres.join(", "));
check("ao-ashi sinopsis ada", (detail.synopsis?.length ?? 0) > 100, `${detail.synopsis?.length ?? 0} karakter`);
check("ao-ashi 409 chapter", detail.totalChapters === 409, `${detail.totalChapters} chapter`);
check("ao-ashi latest 410", detail.latestChapter === 410, `latest=${detail.latestChapter}`);
check(
  "ao-ashi chapter 6 ternormalisasi (href chapter-06)",
  detail.chapters.some((c) => c.chapter === 6 && c.chapterSlug === "ao-ashi-chapter-06"),
);
check(
  "ao-ashi chapter terurut menaik",
  detail.chapters[0]?.chapter === 1 && detail.chapters[detail.chapters.length - 1]?.chapter === 410,
  `${detail.chapters[0]?.chapter}-${detail.chapters[detail.chapters.length - 1]?.chapter}`,
);

console.log("== FIXTURE: parseMangaDetails judul panjang (komiku-detail-one-piece.html) ==");
const op = komikuParser.parseMangaDetails(
  read(join(root, "test", "fixtures", "komiku-detail-one-piece.html")),
  "komik-one-piece-indo",
);
check("one-piece title", op.title === "One Piece", op.title);
check("one-piece 1220 chapter (semua di 1 halaman)", op.totalChapters === 1220, `${op.totalChapters} chapter`);
check("one-piece latest 1201", op.latestChapter === 1201, `latest=${op.latestChapter}`);
check(
  "one-piece chapterSlug prefix beda dari slug manga",
  op.chapters[0]?.chapterSlug === "one-piece-chapter-1",
  op.chapters[0]?.chapterSlug ?? "-",
);

console.log("== FIXTURE: parseChapterImages (komiku-chapter-ao-ashi-1.html) ==");
const ch1 = komikuParser.parseChapterImages(
  read(join(root, "test", "fixtures", "komiku-chapter-ao-ashi-1.html")),
  "ao-ashi-chapter-1",
);
check("ao-ashi ch1 64 gambar", ch1.images.length === 64, `${ch1.images.length} gambar`);
check("ao-ashi ch1 semua img.komiku.org", ch1.images.every((i) => i.url.startsWith("https://img.komiku.org/")));
check(
  "ao-ashi ch1 gambar 1 = ...-1.jpg",
  ch1.images[0]?.url === "https://img.komiku.org/uploads2/2558986-1.jpg",
  ch1.images[0]?.url ?? "-",
);
check("ao-ashi ch1 mangaSlug ao-ashi", ch1.mangaSlug === "ao-ashi", ch1.mangaSlug ?? "-");
check("ao-ashi ch1 next = chapter-2", ch1.nextChapterSlug === "ao-ashi-chapter-2", ch1.nextChapterSlug ?? "-");

console.log("== FIXTURE: parseChapterImages webp (komiku-chapter-one-piece-1201.html) ==");
const opCh = komikuParser.parseChapterImages(
  read(join(root, "test", "fixtures", "komiku-chapter-one-piece-1201.html")),
  "one-piece-chapter-1201",
);
check("one-piece ch1201 18 gambar", opCh.images.length === 18, `${opCh.images.length} gambar`);
check("one-piece ch1201 gambar webp", opCh.images.every((i) => i.url.endsWith(".webp")));
check("one-piece ch1201 mangaSlug komik-one-piece-indo", opCh.mangaSlug === "komik-one-piece-indo", opCh.mangaSlug ?? "-");

console.log("== LIVE: komiku.org + api.komiku.org masih hidup ==");
try {
  const searchLive = komikuParser.parseSearchResults(
    await fetchHTML("https://api.komiku.org/manga/?s=ao+ashi"),
  );
  check("live search 'ao ashi' ketemu ao-ashi", searchLive.some((c) => c.slug === "ao-ashi"));
  const searchSpy = komikuParser.parseSearchResults(
    await fetchHTML("https://api.komiku.org/manga/?s=spy+x+family"),
  );
  check("live search 'spy x family' ketemu", searchSpy.some((c) => c.slug === "spy-x-family"));
  const detailLive = komikuParser.parseMangaDetails(
    await fetchHTML("https://komiku.org/manga/ao-ashi/"),
    "ao-ashi",
  );
  check("live detail ao-ashi >= 400 chapter", detailLive.totalChapters >= 400, `${detailLive.totalChapters} chapter`);
  check("live detail ao-ashi latest >= 410", detailLive.latestChapter >= 410, `latest=${detailLive.latestChapter}`);
  const chLive = komikuParser.parseChapterImages(
    await fetchHTML("https://komiku.org/ao-ashi-chapter-1/"),
    "ao-ashi-chapter-1",
  );
  check("live chapter 1 = 64 gambar", chLive.images.length === 64, `${chLive.images.length} gambar`);
  const imgRes = await fetch(chLive.images[0].url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(30000),
  });
  await imgRes.arrayBuffer().catch(() => undefined);
  check(
    "live gambar 1 GET 200 image/jpeg",
    imgRes.status === 200 && (imgRes.headers.get("Content-Type") ?? "").includes("image/jpeg"),
    `${imgRes.status} ${imgRes.headers.get("Content-Type")}`,
  );
} catch (e) {
  skip++;
  console.log(`SKIP live checks (jaringan/Komiku tidak terjangkau): ${(e as Error).message}`);
}

console.log(`\nRINGKASAN: ${pass} PASS, ${fail} FAIL, ${skip} SKIP`);
process.exit(fail > 0 ? 1 : 0);
