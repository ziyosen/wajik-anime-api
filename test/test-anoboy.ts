// Tes scraper Anoboy — jalan dengan Node 24+ TANPA build step
// (type stripping bawaan). Fixture = HTML asli yang disimpan saat
// prototipe 2026-12-06 + satu halaman search yang diambil malam ini.
// Bagian LIVE memakai jaringan dan boleh SKIP kalau offline; bagian
// FIXTURE harus selalu PASS.
//
// Jalankan:  node test/test-anoboy.ts
// (dari root repo wajik-anime-api)

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import anoboyParser from "../src/parsers/anoboy.parser.ts";
import { resolveBlogger } from "../src/helpers/resolveBlogger.ts";

// Catatan: src/scrapers/anoboy.scraper.ts TIDAK di-import di sini karena
// import .js-nya (gaya wajik, untuk hasil compile tsc) tidak bisa
// di-resolve oleh Node type-stripping tanpa build. Alur live scraper
// direplikasi di bawah dengan fetch + parser + resolver yang sama
// persis dengan yang dipakai scraper (lihat getEpisodeDetails()).
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
async function fetchHTML(url: string): Promise<string> {
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} untuk ${url}`);
  return r.text();
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// Fixture HTML prototipe ikut di test/fixtures (di repo tidak ada ../anoboy-proto).
const proto = join(root, "test", "fixtures");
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

console.log("== FIXTURE: parseAnimeDetails (detail-one-piece.html) ==");
const opDetail = anoboyParser.parseAnimeDetails(read(join(proto, "detail-one-piece.html")), "one-piece");
check("one-piece title", opDetail.title.toLowerCase().includes("one piece"), opDetail.title);
check("one-piece status Ongoing", opDetail.status === "Ongoing", String(opDetail.status));
check("one-piece halaman-1 >= 40 episode", opDetail.episodes.length >= 40, `${opDetail.episodes.length} ep`);
check("one-piece episode terbaru 1180", opDetail.totalEpisodes === 1180, `latest=${opDetail.totalEpisodes}`);
check("one-piece episodePages >= 20", opDetail.episodePages >= 20, `pages=${opDetail.episodePages}`);

console.log("== FIXTURE: parseEpisodeList pagination (detail-op-p2.html) ==");
const opP2 = anoboyParser.parseEpisodeList(read(join(proto, "detail-op-p2.html")), "one-piece");
check("halaman-2 ada episode", opP2.length > 0, `${opP2.length} ep`);
check(
  "halaman-2 berisi ep 1090-1133",
  opP2.length > 0 && opP2[0].episode === 1090 && opP2[opP2.length - 1].episode === 1133,
  opP2.length ? `${opP2[0].episode}-${opP2[opP2.length - 1].episode}` : "-",
);

console.log("== FIXTURE: parseEpisodePage (ep-op1180.html) ==");
const ep = anoboyParser.parseEpisodePage(
  read(join(proto, "ep-op1180.html")),
  "one-piece",
  1180,
  "https://anoboy.be/one-piece-episode-1180-subtitle-indonesia/",
);
check("ep1180 punya server", ep.servers.length >= 1, `${ep.servers.length} server`);
check(
  "ep1180 server pertama iframe blogger",
  ep.servers[0]?.iframeSrc?.includes("blogger.com/video.g") ?? false,
  ep.servers[0]?.iframeSrc?.slice(0, 60) ?? "-",
);

console.log("== FIXTURE: parseSearchResults ==");
const search = anoboyParser.parseSearchResults(
  read(join(root, "test", "fixtures", "anoboy-search-one-piece.html")),
);
check("search 'one piece' 6 kartu", search.length === 6, `${search.length} kartu`);
check(
  "search berisi one-piece-heroines",
  search.some((c) => c.slug === "one-piece-heroines"),
  search.map((c) => c.slug).join(", "),
);

console.log("== FIXTURE: judul lain (tokyo-revengers, demons-crest) ==");
const tr = anoboyParser.parseAnimeDetails(
  read(join(proto, "detail-tokyo-revengers-santen-sensou-hen.html")),
  "tokyo-revengers-santen-sensou-hen",
);
check("tokyo-revengers 10 episode", tr.totalEpisodes === 10, `latest=${tr.totalEpisodes}`);
const dc = anoboyParser.parseAnimeDetails(read(join(proto, "detail-demons-crest.html")), "demons-crest");
check("demons-crest 6 episode", dc.totalEpisodes === 6, `latest=${dc.totalEpisodes}`);

console.log("== LIVE: anoboy.be masih hidup + resolve Blogger ==");
try {
  const liveHtml = await fetchHTML("https://anoboy.be/one-piece-episode-1180-subtitle-indonesia/");
  const liveEp = anoboyParser.parseEpisodePage(liveHtml, "one-piece", 1180, "https://anoboy.be/one-piece-episode-1180-subtitle-indonesia/");
  check("live ep1180 punya server blogger", liveEp.servers.some((s) => s.iframeSrc?.includes("blogger.com/video.g")));
  const token = liveEp.servers.find((s) => s.iframeSrc?.includes("blogger.com/video.g"))?.iframeSrc ?? "";
  const res = await resolveBlogger(token);
  check("live resolve format ada", res.formats.length > 0, `itags=[${res.formats.map((f) => f.itag).join(",")}]`);
  check("live format itag 22 (720p)", res.formats.some((f) => f.itag === 22));
  check("live Range 206 video/mp4", res.rangeStatus === 206, `range=${res.rangeStatus} ${res.rangeContentType}`);
  const searchLive = anoboyParser.parseSearchResults(await fetchHTML("https://anoboy.be/?s=demons+crest"));
  check("live search 'demons crest' ketemu", searchLive.some((c) => c.slug === "demons-crest"));
} catch (e) {
  skip++;
  console.log(`SKIP live checks (jaringan/Anoboy tidak terjangkau): ${(e as Error).message}`);
}

console.log(`\nRINGKASAN: ${pass} PASS, ${fail} FAIL, ${skip} SKIP`);
process.exit(fail > 0 ? 1 : 0);
