// Tes scraper Oploverz backapi — jalan dengan Node 24+ TANPA build
// step (type stripping bawaan). Fixture = JSON asli backapi yang
// diambil 2026-12-07 dini hari. Bagian LIVE memakai jaringan dan
// boleh SKIP kalau offline; bagian FIXTURE harus selalu PASS.
//
// Jalankan:  node test/test-oploverz-backapi.ts
// (dari direktori oploverz-backapi-wajik-scraper/)
//
// Catatan: src/scrapers/oploverz-backapi.scraper.ts TIDAK di-import
// di sini karena import .js-nya (gaya wajik, untuk hasil compile
// tsc) tidak bisa di-resolve oleh Node type-stripping tanpa build.
// Alur live scraper direplikasi di bawah dengan fetch + parser +
// resolver yang sama persis dengan yang dipakai scraper (lihat
// getEpisodeDetails()).

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import oploverzBackapiParser from "../src/parsers/oploverz-backapi.parser.ts";
import { resolveBlogger } from "../src/helpers/resolveBlogger.ts";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const BASE = "https://backapi.oploverz.ac";
async function fetchJSON(url: string): Promise<unknown> {
  const r = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} untuk ${url}`);
  return r.json();
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fx = join(root, "test", "fixtures");
const read = (p: string) => JSON.parse(readFileSync(p, "utf-8"));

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

console.log("== FIXTURE: parseSeriesList (search-one-piece.json) ==");
const search = oploverzBackapiParser.parseSeriesList(read(join(fx, "search-one-piece.json")));
check("search 'one piece' 9 hasil", search.series.length === 9, `${search.series.length} hasil`);
check("search total 9", search.meta?.total === 9, `total=${search.meta?.total}`);
check(
  "search berisi slug one-piece",
  search.series.some((s) => s.slug === "one-piece"),
  search.series.map((s) => s.slug).join(", "),
);
check(
  "search one-piece 1180 episode",
  search.series.find((s) => s.slug === "one-piece")?.totalEpisodes === 1180,
);

console.log("== FIXTURE: parseSeriesList kosong (search-demons-crest.json) ==");
const searchDc = oploverzBackapiParser.parseSeriesList(read(join(fx, "search-demons-crest.json")));
check("search 'demons crest' 0 hasil", searchDc.series.length === 0, `total=${searchDc.meta?.total}`);

console.log("== FIXTURE: parseSeriesDetails (detail-one-piece.json) ==");
const detail = oploverzBackapiParser.parseSeriesDetails(read(join(fx, "detail-one-piece.json")));
check("one-piece title", detail.title === "One Piece", detail.title);
check("one-piece status Ongoing", detail.status === "Ongoing", String(detail.status));
check("one-piece totalEpisodes 1180", detail.totalEpisodes === 1180, `total=${detail.totalEpisodes}`);
check("one-piece episodePages 118", detail.episodePages === 118, `pages=${detail.episodePages}`);
check("one-piece studio Toei Animation", detail.studio === "Toei Animation", String(detail.studio));

console.log("== FIXTURE: parseEpisodePage p1 (episodes-one-piece-p1.json) ==");
const p1 = oploverzBackapiParser.parseEpisodePage(read(join(fx, "episodes-one-piece-p1.json")));
check("p1 10 episode", p1.episodes.length === 10, `${p1.episodes.length} ep`);
check("p1 episode pertama 1180", p1.episodes[0]?.episode === 1180, `ep=${p1.episodes[0]?.episode}`);
check("p1 episode terakhir 1171", p1.episodes[9]?.episode === 1171, `ep=${p1.episodes[9]?.episode}`);
check("p1 meta total 1180 lastPage 118", p1.total === 1180 && p1.lastPage === 118, `total=${p1.total} last=${p1.lastPage}`);
check(
  "p1 ep1180 stream upbolt 3 server",
  p1.episodes[0]?.streamSources.length === 3 &&
    p1.episodes[0].streamSources.every((s) => s.host === "upbolt"),
  p1.episodes[0]?.streamSources.map((s) => `${s.host}:${s.source}`).join(", ") ?? "-",
);
check(
  "p1 upbolt ditandai belum terverifikasi",
  p1.episodes[0]?.streamSources.every((s) => s.verified === false) ?? false,
);

console.log("== FIXTURE: parseEpisodePage p118 (episodes-one-piece-p118.json) ==");
const p118 = oploverzBackapiParser.parseEpisodePage(read(join(fx, "episodes-one-piece-p118.json")));
check("p118 episode pertama 10", p118.episodes[0]?.episode === 10, `ep=${p118.episodes[0]?.episode}`);
check("p118 episode terakhir 1", p118.episodes[9]?.episode === 1, `ep=${p118.episodes[9]?.episode}`);
check(
  "p118 ep10 stream blogger",
  p118.episodes[0]?.streamSources.some((s) => s.host === "blogger") ?? false,
  p118.episodes[0]?.streamSources.map((s) => s.url.slice(0, 50)).join(" | ") ?? "-",
);
check(
  "p118 blogger ditandai terverifikasi",
  p118.episodes[0]?.streamSources.find((s) => s.host === "blogger")?.verified === true,
);
check(
  "p118 ep9 stream filedon",
  p118.episodes[1]?.streamSources.some((s) => s.host === "filedon") ?? false,
);

console.log("== FIXTURE: episodePageFor (matematika pagination) ==");
check("ep 1180 -> hal 1", oploverzBackapiParser.episodePageFor(1180, 1180) === 1);
check("ep 1171 -> hal 1", oploverzBackapiParser.episodePageFor(1180, 1171) === 1);
check("ep 1170 -> hal 2", oploverzBackapiParser.episodePageFor(1180, 1170) === 2);
check("ep 10 -> hal 118", oploverzBackapiParser.episodePageFor(1180, 10) === 118);
check("ep 1 -> hal 118", oploverzBackapiParser.episodePageFor(1180, 1) === 118);

console.log("== LIVE: backapi masih hidup + resolve Blogger ep 10 ==");
try {
  const liveSearch = oploverzBackapiParser.parseSeriesList(
    (await fetchJSON(`${BASE}/api/series?q=one%20piece`)) as never,
  );
  check("live search 'one piece' ketemu one-piece", liveSearch.series.some((s) => s.slug === "one-piece"));
  const liveDetail = oploverzBackapiParser.parseSeriesDetails(
    (await fetchJSON(`${BASE}/api/series/one-piece`)) as never,
  );
  check("live detail one-piece 1180 ep", liveDetail.totalEpisodes === 1180, `total=${liveDetail.totalEpisodes}`);
  const liveP1 = oploverzBackapiParser.parseEpisodePage(
    (await fetchJSON(`${BASE}/api/series/one-piece/episodes`)) as never,
  );
  check("live p1 episode pertama 1180", liveP1.episodes[0]?.episode === 1180);
  // Alur getEpisodeDetails(..., 10): hitung halaman, ambil, resolve Blogger.
  const page = oploverzBackapiParser.episodePageFor(liveDetail.totalEpisodes, 10);
  const liveP118 = oploverzBackapiParser.parseEpisodePage(
    (await fetchJSON(`${BASE}/api/series/one-piece/episodes?page=${page}`)) as never,
  );
  const ep10 = liveP118.episodes.find((e) => e.episode === 10);
  check("live ep10 ketemu di halaman hitung", !!ep10, `page=${page}`);
  const token = ep10?.streamSources.find((s) => s.host === "blogger")?.url ?? "";
  check("live ep10 punya token blogger", token.includes("blogger.com/video.g"));
  const res = await resolveBlogger(token);
  check("live resolve format ada", res.formats.length > 0, `itags=[${res.formats.map((f) => f.itag).join(",")}]`);
  // Token Blogger LAMA Oploverz (ep 1-10) cuma sediakan itag 18 (360p)
  // — dicek juga ep 8: itag 13+18, best 18. Beda dengan token Anoboy
  // ep 1180 yang punya itag 22. Stream tetap bisa diputar (Range 206).
  check("live format itag 18 (360p, token lama)", res.formats.some((f) => f.itag === 18));
  check("live bestItag 18", res.bestItag === 18, `best=${res.bestItag}`);
  check("live Range 206 video/mp4", res.rangeStatus === 206, `range=${res.rangeStatus} ${res.rangeContentType}`);
  // Status upbolt dari VM — dokumentasi keadaan saat ini (2026-12-06: 403).
  const upboltUrl = liveP1.episodes[0]?.streamSources.find((s) => s.host === "upbolt")?.url ?? "";
  const up = await fetch(upboltUrl, {
    headers: { "User-Agent": UA, Referer: "https://aku.oploverz.diy/series/one-piece/episode/1180" },
    signal: AbortSignal.timeout(30000),
  }).catch((e: Error) => ({ status: 0, _err: e.message }) as unknown as Response);
  check(
    "live upbolt masih 403 dari VM (berubah = kabar baik, update README)",
    up.status === 403,
    `status=${up.status}`,
  );
} catch (e) {
  skip++;
  console.log(`SKIP live checks (jaringan/backapi tidak terjangkau): ${(e as Error).message}`);
}

console.log(`\nRINGKASAN: ${pass} PASS, ${fail} FAIL, ${skip} SKIP`);
process.exit(fail > 0 ? 1 : 0);
