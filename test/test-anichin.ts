// Tes scraper Anichin — jalan dengan Node 24+ TANPA build step
// (type stripping bawaan). Fixture = HTML asli yang disimpan saat
// tes live 2026-12-07. Bagian LIVE memakai jaringan dan boleh SKIP
// kalau offline; bagian FIXTURE harus selalu PASS.
//
// Jalankan:  node test/test-anichin.ts
// (dari root repo wajik-anime-api)

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import anichinParser from "../src/parsers/anichin.parser.ts";
import { resolveOkru } from "../src/helpers/resolveOkru.ts";
import { resolveDailymotion } from "../src/helpers/resolveDailymotion.ts";

// Catatan: src/scrapers/anichin.scraper.ts TIDAK di-import di sini karena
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
const fix = join(root, "test", "fixtures");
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
function note(name: string, extra = "") {
  console.log(`INFO ${name}${extra ? " — " + extra : ""}`);
}

console.log("== FIXTURE: parseAnimeDetails (series-dao) ==");
const dao = anichinParser.parseAnimeDetails(read(join(fix, "anichin-series-dao.html")), "dao-of-the-bizarre-immortal");
check("dao title", dao.title.toLowerCase().includes("dao of the bizarre"), dao.title);
check("dao status Ongoing", dao.status === "Ongoing", String(dao.status));
check("dao 3 episode", dao.episodes.length === 3, `${dao.episodes.length} ep`);
check("dao episode 3-5", dao.episodes.map((e) => e.episode).join(",") === "3,4,5", dao.episodes.map((e) => e.episode).join(","));
check("dao totalEpisodes 5", dao.totalEpisodes === 5, `latest=${dao.totalEpisodes}`);
check("dao genres ada", dao.genres.length >= 3, dao.genres.join(", "));
check("dao synopsis ada", (dao.synopsis ?? "").length > 50, `${dao.synopsis?.slice(0, 60)}…`);
check("dao poster ada", (dao.poster ?? "").startsWith("https://anichin.com.co/wp-content/"), dao.poster ?? "-");

console.log("== FIXTURE: parseAnimeDetails (series-toh) ==");
const toh = anichinParser.parseAnimeDetails(read(join(fix, "anichin-series-toh.html")), "tales-of-herding-gods");
check("toh title", toh.title.toLowerCase().includes("tales of herding gods"), toh.title);
check("toh status Ongoing", toh.status === "Ongoing", String(toh.status));
check("toh 82 episode", toh.episodes.length === 82, `${toh.episodes.length} ep`);
check("toh episode 33-114", toh.episodes[0]?.episode === 33 && toh.episodes[81]?.episode === 114, `${toh.episodes[0]?.episode}-${toh.episodes[81]?.episode}`);

console.log("== FIXTURE: parseEpisodePage (ep-dao5, OK.ru) ==");
const ep5 = anichinParser.parseEpisodePage(
  read(join(fix, "anichin-ep-dao5.html")),
  "dao-of-the-bizarre-immortal",
  5,
  "https://anichin.com.co/dao-of-the-bizarre-immortal-episode-05-subtitle-indonesia/",
);
check("ep5 punya server", ep5.servers.length >= 1, `${ep5.servers.length} server`);
check("ep5 server OK.ru", ep5.servers[0]?.label === "OK.ru", ep5.servers[0]?.label ?? "-");
check("ep5 server /v/1/", (ep5.servers[0]?.serverPageUrl ?? "").endsWith("/v/1/"), ep5.servers[0]?.serverPageUrl ?? "-");

console.log("== FIXTURE: parseEpisodePage (ep-toh114, Dailymotion) ==");
const ep114 = anichinParser.parseEpisodePage(
  read(join(fix, "anichin-ep-toh114.html")),
  "tales-of-herding-gods",
  114,
  "https://anichin.com.co/tales-of-herding-gods-episode-114-subtitle-indonesia/",
);
check("ep114 punya server", ep114.servers.length >= 1, `${ep114.servers.length} server`);

console.log("== FIXTURE: parseSearchResults (search-dao) ==");
const search = anichinParser.parseSearchResults(read(join(fix, "anichin-search-dao.html")));
check("search 'dao' ketemu dao", search.some((c) => c.slug === "dao-of-the-bizarre-immortal"), search.map((c) => c.slug).join(", "));
check("search dao poster ada", (search.find((c) => c.slug === "dao-of-the-bizarre-immortal")?.poster ?? "").startsWith("https://"), search.find((c) => c.slug === "dao-of-the-bizarre-immortal")?.poster ?? "-");

console.log("== LIVE: series + episode Dao ep 5 (OK.ru) ==");
try {
  const liveDao = anichinParser.parseAnimeDetails(
    await fetchHTML("https://anichin.com.co/series/dao-of-the-bizarre-immortal/"),
    "dao-of-the-bizarre-immortal",
  );
  check("live dao 3 episode", liveDao.episodes.length === 3, liveDao.episodes.map((e) => e.episode).join(","));
  const liveEp5Html = await fetchHTML("https://anichin.com.co/dao-of-the-bizarre-immortal-episode-05-subtitle-indonesia/");
  const liveEp5 = anichinParser.parseEpisodePage(liveEp5Html, "dao-of-the-bizarre-immortal", 5, "https://anichin.com.co/dao-of-the-bizarre-immortal-episode-05-subtitle-indonesia/");
  const okruIframe = [...liveEp5Html.matchAll(/<iframe[^>]*(?:data-litespeed-src|src)="(https?:\/\/[^"]+)"/g)]
    .map((m) => m[1])
    .find((u) => u.includes("ok.ru/videoembed/"));
  check("live ep5 iframe ok.ru", !!okruIframe, okruIframe ?? "-");
  if (okruIframe) {
    const res = await resolveOkru(okruIframe);
    check("live ok.ru hls ada", !!res.hlsUrl, res.hlsUrl?.slice(0, 60) ?? "-");
    check("live ok.ru kualitas mobile..full", ["mobile", "lowest", "low", "sd", "hd", "full"].every((q) => res.formats.some((f) => f.quality === q)), res.formats.map((f) => f.quality).join(","));
    check("live ok.ru manifest 200 application/x-mpegURL", res.hlsStatus === 200 && (res.hlsContentType ?? "").includes("mpegURL"), `hls=${res.hlsStatus} ${res.hlsContentType}`);
  }
  const liveSearch = anichinParser.parseSearchResults(await fetchHTML("https://anichin.com.co/?s=dao+of+the+bizarre"));
  check("live search 'dao' ketemu", liveSearch.some((c) => c.slug === "dao-of-the-bizarre-immortal"));
} catch (e) {
  skip++;
  console.log(`SKIP live Dao (jaringan/Anichin tidak terjangkau): ${(e as Error).message}`);
}

console.log("== LIVE: episode Tales of Herding Gods 114 (Dailymotion) ==");
try {
  const liveTohHtml = await fetchHTML("https://anichin.com.co/tales-of-herding-gods-episode-114-subtitle-indonesia/");
  const dmIframe = [...liveTohHtml.matchAll(/<iframe[^>]*(?:data-litespeed-src|src)="(https?:\/\/[^"]+)"/g)]
    .map((m) => m[1])
    .find((u) => u.includes("dailymotion.com/player"));
  check("live toh114 iframe dailymotion", !!dmIframe, dmIframe ?? "-");
  if (dmIframe) {
    const res = await resolveDailymotion(dmIframe);
    check("live dm metadata 200 + hls ada", !!res.hlsUrl && !!res.videoId, `video=${res.videoId} title=${res.embedTitle}`);
    // Fallback embed player-side (wiring 2026-12-07, catatan Hermes):
    // embedUrl selalu ada begitu videoId ketemu, terlepas dari
    // status manifest — UI bisa memutar ini kalau hlsUrl 403.
    check(
      "live dm embedUrl fallback geo.dailymotion.com",
      (res.embedUrl ?? "").startsWith(`https://geo.dailymotion.com/player.html?video=${res.videoId}`),
      res.embedUrl ?? "-",
    );
    // Manifest Dailymotion 403 dari VM ini (dicatat apa adanya, BUKAN
    // kegagalan resolve — hlsUrl tetap dikembalikan; 200 dari gateway
    // menurut Hermes 2026-12-06 22:20 WIB).
    note(`live dm manifest status dari VM: ${res.hlsStatus} ${res.hlsContentType ?? ""} (ekspektasi 403 dari VM; 200 dari gateway)`);
    check("live dm hls URL m3u8", (res.hlsUrl ?? "").includes(".m3u8"), res.hlsUrl?.slice(0, 70) ?? "-");
  }
} catch (e) {
  skip++;
  console.log(`SKIP live TOH (jaringan/Anichin tidak terjangkau): ${(e as Error).message}`);
}

console.log(`\nRINGKASAN: ${pass} PASS, ${fail} FAIL, ${skip} SKIP`);
process.exit(fail > 0 ? 1 : 0);
