/* Validasi embed + fallback lintas sumber untuk episode Samehadaku.
 *
 * Masalah (verifikasi live 2026-12-19): 5 episode server-tunggal embed-nya
 * mati (blogger "Video is unavailable", bioskop.si/turbovidhls koneksi
 * ditutup, filedon 404) padahal serverList terisi — UI terlihat punya
 * server tapi tidak bisa diputar.
 *
 * Strategi hemat latensi:
 * - Hanya host rawan yang divalidasi server-side (blogger/blogspot,
 *   filedon, bioskop, turbovid, dood, upbolt). Host lain dianggap
 *   "unknown" = dipercaya hidup (mis. api.streamapi.info menutup koneksi
 *   dari egress server padahal di browser jalan — jangan divonis mati).
 * - Validasi paralel, timeout pendek, hasil di-cache per URL.
 * - Fallback ke sumber lain (Anoboy, Otakudesu, Animekiid, Oploverz)
 *   HANYA bila semua embed yang bisa divalidasi terbukti mati dan tidak
 *   ada embed unknown. Keempat sumber dicoba paralel dengan budget
 *   waktu, kandidat embed-nya divalidasi juga — yang terbukti mati
 *   tidak ditambahkan. Hasil fallback (termasuk negatif) di-cache +
 *   singleflight per episodeId.
 */
import { parse } from "node-html-parser";
import type { HTMLElement } from "node-html-parser";
import getHTML, { userAgent } from "@helpers/getHTML.js";
import anoboyConfig from "@configs/anoboy.config.js";
import animekiidConfig from "@configs/animekiid.config.js";
import oploverzConfig from "@configs/oploverz-backapi.config.js";
import otakudesuConfig from "@configs/otakudesu.config.js";
import anoboyParser from "@parsers/anoboy.parser.js";
import oploverzParser from "@parsers/oploverz-backapi.parser.js";
import otakudesuParser from "@parsers/otakudesu.parser.js";
import otakudesuScraper from "@scrapers/otakudesu.scraper.js";

export interface IFallbackServer {
  label: string;
  url: string;
}

type EmbedStatus = "alive" | "dead" | "unknown";

const VALIDATE_TIMEOUT_MS = 3_500;
const SOURCE_BUDGET_MS = 18_000; // Anikuya 3 fetch berurutan, 12 dtk kurang
const ALIVE_TTL_MS = 30 * 60_000;
const DEAD_TTL_MS = 10 * 60_000;
const FALLBACK_TTL_MS = 30 * 60_000;
const FALLBACK_NEGATIVE_TTL_MS = 5 * 60_000;

/* Audit luas 2026-12-19 malam (193 judul, 329 episode): default server
 * mati 56/329, host tersering kotaksb/embed2.kotaksb (30), streamapi
 * (8), helvid/turbovid/bioskop/kotakanimeid. Host-host itu sebelumnya
 * "unknown = dipercaya" sehingga fallback tidak pernah jalan dan Bos
 * kena player mati. Sekarang SEMUA host embed divalidasi; 403 tanpa
 * XFO tetap unknown (bisa bot-block egress), koneksi putus/404/5xx/
 * X-Frame-Options SAMEORIGIN|DENY = dead (desustream.net persis:
 * 403 + XFO SAMEORIGIN, browser Bos "menolak untuk terhubung"). */
const RISKY_HOST = /./;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function isRiskyEmbedHost(url: string): boolean {
  return RISKY_HOST.test(hostOf(url));
}

/* ---------- cache validasi per URL ---------- */
const statusCache = new Map<string, { status: EmbedStatus; expires: number }>();

async function readBodyCapped(res: Response, cap = 300_000): Promise<string> {
  if (!res.body) return (await res.text().catch(() => "")).slice(0, cap);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      total += value.length;
      if (total >= cap) break;
    }
  } catch {
    /* body terputus di tengah: pakai yang sudah terbaca */
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks).toString("utf-8").slice(0, cap);
}

async function probeEmbed(url: string): Promise<EmbedStatus> {
  const host = hostOf(url);
  if (host === "players.myplayerku.my.id") {
    /* MP4 MyNimeku: cukup verifikasi redirect ke file video; mengikuti
       redirect penuh sering timeout dari egress server padahal di
       browser Bos jalan. */
    try {
      const r = await fetch(url, {
        headers: { "User-Agent": userAgent },
        signal: AbortSignal.timeout(VALIDATE_TIMEOUT_MS),
        redirect: "manual",
      });
      await r.body?.cancel().catch(() => undefined);
      const loc = r.headers.get("location") || "";
      if ((r.status === 301 || r.status === 302) && /\.mp4|googleapis\.com|myplayerku/.test(loc)) return "alive";
      return r.ok ? "alive" : "unknown";
    } catch {
      return "unknown";
    }
  }
  if (!host || !/^https?:\/\//i.test(url)) return "unknown";
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { "User-Agent": userAgent, Referer: "https://samehadaku.li/", Range: "bytes=0-1023" },
      signal: AbortSignal.timeout(VALIDATE_TIMEOUT_MS),
      redirect: "follow",
    });
  } catch {
    /* Koneksi ditutup/gagal/timeout pada host rawan = mati
       (bioskop.si & turbovidhls persis begini). */
    return "dead";
  }
  if (res.status === 404 || res.status === 410) {
    await res.body?.cancel().catch(() => undefined);
    return "dead";
  }
  if (res.status >= 500) {
    await res.body?.cancel().catch(() => undefined);
    return "dead";
  }
  if (res.status === 401 || res.status === 403) {
    const xfo403 = (res.headers.get("x-frame-options") || "").toLowerCase();
    await res.body?.cancel().catch(() => undefined);
    /* 403 + XFO SAMEORIGIN (desustream) = pasti tidak bisa di-iframe. */
    return xfo403.includes("sameorigin") || xfo403.includes("deny")
      ? "dead"
      : "unknown";
  }
  const xfo = (res.headers.get("x-frame-options") || "").toLowerCase();
  const csp = (res.headers.get("content-security-policy") || "").toLowerCase();
  if (xfo.includes("sameorigin") || xfo.includes("deny") ||
      (/frame-ancestors/.test(csp) && !/frame-ancestors[^;]*\*/.test(csp))) {
    await res.body?.cancel().catch(() => undefined);
    return "dead";
  }
  if ((res.headers.get("content-type") || "").startsWith("video/")) {
    await res.body?.cancel().catch(() => undefined);
    return "alive"; // MP4 langsung (MyNimeku myplayerku)
  }
  const body = await readBodyCapped(res);
  if (
    /video is unavailable|video unavailable|file not found|video not found|file (?:was )?deleted|video (?:was )?deleted/i.test(
      body,
    )
  ) {
    return "dead";
  }
  if (/(^|\.)blogger\.com$|(^|\.)blogspot\./i.test(host)) {
    /* Halaman player Blogger hidup selalu memuat streamingData/
       googlevideo; token mati hanya halaman "unavailable". */
    return /googlevideo|streamingData/.test(body) ? "alive" : "dead";
  }
  return res.ok ? "alive" : "unknown";
}

export async function validateEmbed(url: string): Promise<EmbedStatus> {
  if (!isRiskyEmbedHost(url)) return "unknown";
  const cached = statusCache.get(url);
  if (cached && cached.expires > Date.now()) return cached.status;
  const status = await probeEmbed(url);
  if (statusCache.size > 500) statusCache.clear();
  statusCache.set(url, {
    status,
    expires: Date.now() + (status === "alive" ? ALIVE_TTL_MS : DEAD_TTL_MS),
  });
  return status;
}

/* Validasi daftar embed: 3 pertama paralel dulu (kasus sehat berhenti
 * di sini), sisanya hanya bila ketiganya mati. URL yang tidak sempat
 * divalidasi berstatus "unknown". */
export async function validateEmbeds(
  urls: string[],
): Promise<Map<string, EmbedStatus>> {
  const unique = [...new Set(urls.filter(Boolean))];
  const result = new Map<string, EmbedStatus>();
  const risky = unique.filter(isRiskyEmbedHost);
  for (const url of unique) if (!isRiskyEmbedHost(url)) result.set(url, "unknown");
  const probeBatch = async (batch: string[]) => {
    const statuses = await Promise.all(batch.map((u) => validateEmbed(u)));
    batch.forEach((u, i) => result.set(u, statuses[i]!));
  };
  await probeBatch(risky.slice(0, 6));
  const firstAlive = risky.slice(0, 6).some((u) => result.get(u) === "alive");
  if (!firstAlive && risky.length > 6) await probeBatch(risky.slice(6, 14));
  for (const url of risky) if (!result.has(url)) result.set(url, "unknown");
  return result;
}

/* ---------- parsing slug episode ---------- */
export interface IEpisodeRef {
  baseSlug: string;
  episode: number | null; // null = movie / tanpa nomor
  isMovie: boolean;
  titleQuery: string;
  shortQuery: string;
}

export function parseEpisodeRef(episodeId: string, title = ""): IEpisodeRef {
  const clean = episodeId.replace(/-subtitle-indonesia$/i, "");
  const match = clean.match(/^(.*?)-episode-(\d+(?:\.\d+)?)(?:-|$)/i);
  const baseSlug = (match?.[1] || clean).replace(/-+$/, "");
  const episode = match ? Number(match[2]) : null;
  const isMovie = episode === null || /(^|-)movie(-|$)/.test(baseSlug);
  const titleQuery =
    title
      .replace(/\s*[-–—:]?\s*episode\s+[\d.]+\b.*$/i, "")
      .replace(/\s*subtitle indonesia\s*$/i, "")
      .replace(/\s*\[(?:end|batch)\]\s*$/i, "")
      .trim() || baseSlug.replace(/-/g, " ");
  const shortQuery = titleQuery.split(/\s+/).slice(0, 2).join(" ");
  return { baseSlug, episode, isMovie, titleQuery, shortQuery };
}

/* ---------- pencocokan kandidat lintas sumber ---------- */
const STOPWORDS = new Set([
  "subtitle", "indonesia", "sub", "indo", "episode", "the", "a", "an",
  "batch", "end", "bd", "tv",
]);

function tokensOf(text: string): Set<string> {
  const normalized = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/(\d+)(?:st|nd|rd|th)\s+season/g, " s$1 ")
    .replace(/season\s+(\d+)/g, " s$1 ")
    .replace(/[^a-z0-9]+/g, " ");
  const tokens = new Set<string>();
  for (const token of normalized.split(/\s+/)) {
    if (!token || STOPWORDS.has(token)) continue;
    if (/^\d+$/.test(token)) continue; // nomor episode/rentang, bukan identitas
    tokens.add(token);
  }
  return tokens;
}

function seasonOf(tokens: Set<string>): number | null {
  for (const token of tokens) {
    const m = token.match(/^s(\d+)$/);
    if (m) return Number(m[1]);
  }
  return null;
}

/* Skor = proporsi token kandidat yang ada di judul/slug asal.
 * Penjaga salah-season/salah-movie:
 * - season eksplisit beda di kedua sisi -> tolak;
 * - kandidat season >1 sedangkan asal tanpa season -> butuh overlap
 *   kuat (>=0.75), supaya arc bernama lain tidak nyangkut season salah;
 * - movie asal hanya cocok kandidat movie, dan sebaliknya. */
function candidateScore(ref: IEpisodeRef, candidateTitle: string, candidateSlug: string): number {
  const baseTokens = new Set([...tokensOf(ref.baseSlug), ...tokensOf(ref.titleQuery)]);
  const candTokens = new Set([...tokensOf(candidateTitle), ...tokensOf(candidateSlug)]);
  if (!candTokens.size || !baseTokens.size) return 0;
  const candIsMovie = candTokens.has("movie") || candTokens.has("gekijouban");
  if (ref.isMovie !== candIsMovie && ref.episode === null) return 0;
  if (!ref.isMovie && candIsMovie) return 0;
  const baseSeason = seasonOf(baseTokens);
  const candSeason = seasonOf(candTokens);
  if (baseSeason !== null && candSeason !== null && baseSeason !== candSeason) return 0;
  let matched = 0;
  for (const token of candTokens) if (baseTokens.has(token)) matched += 1;
  if (matched < Math.min(2, candTokens.size)) return 0;
  const score = matched / candTokens.size;
  if (baseSeason === null && candSeason !== null && candSeason > 1 && score < 0.75) return 0;
  return score;
}

function pickBest<T extends { title: string; slug: string }>(
  ref: IEpisodeRef,
  candidates: T[],
): T | null {
  let best: T | null = null;
  let bestScore = 0;
  for (const candidate of candidates) {
    /* Slug persis sama = pasti judul yang sama, tanpa skor. */
    if (candidate.slug === ref.baseSlug) return candidate;
    const score = candidateScore(ref, candidate.title, candidate.slug);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return bestScore >= 0.5 ? best : null;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("timeout sumber fallback")), ms),
    ),
  ]);
}

async function fetchText(
  url: string,
  timeoutMs = 8_000,
  referer = "",
): Promise<string> {
  const res = await fetch(url, {
    headers: {
      "User-Agent": userAgent,
      ...(referer ? { Referer: referer, Origin: new URL(referer).origin } : {}),
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} untuk ${url}`);
  return res.text();
}

/* ---------- Anoboy ---------- */
async function anoboyFallback(ref: IEpisodeRef): Promise<IFallbackServer[]> {
  const queries = [...new Set([ref.titleQuery, ref.baseSlug.replace(/-/g, " "), ref.shortQuery])];
  let slug = "";
  for (const q of queries) {
    const html = await fetchText(
      `${anoboyConfig.baseUrl}/?s=${encodeURIComponent(q)}`,
    ).catch(() => "");
    if (!html) continue;
    const found = pickBest(ref, anoboyParser.parseSearchResults(html));
    if (found) {
      slug = found.slug;
      break;
    }
  }
  if (!slug) slug = ref.baseSlug; // coba slug persis sebagai tebakan terakhir
  const path =
    ref.episode !== null
      ? `/${slug}-episode-${ref.episode}-subtitle-indonesia/`
      : `/${slug}-subtitle-indonesia/`;
  const html = await fetchText(`${anoboyConfig.baseUrl}${path}`);
  const parsed = anoboyParser.parseEpisodePage(
    html,
    slug,
    ref.episode ?? 1,
    `${anoboyConfig.baseUrl}${path}`,
  );
  return parsed.servers
    .filter((s) => s.iframeSrc)
    .map((s) => ({ label: `Anoboy • ${s.label}`, url: s.iframeSrc! }));
}

/* ---------- Oploverz (backapi) ---------- */
async function oploverzFallback(ref: IEpisodeRef): Promise<IFallbackServer[]> {
  const queries = [...new Set([ref.titleQuery, ref.baseSlug.replace(/-/g, " "), ref.shortQuery])];
  let slug = "";
  for (const q of queries) {
    const raw = await fetchText(
      `${oploverzConfig.baseUrl}/api/series?q=${encodeURIComponent(q)}&page=1`,
    )
      .then((t) => JSON.parse(t))
      .catch(() => null);
    if (!raw) continue;
    const found = pickBest(ref, oploverzParser.parseSeriesList(raw).series);
    if (found) {
      slug = found.slug;
      break;
    }
  }
  if (!slug) return [];
  const detailsRaw = JSON.parse(
    await fetchText(`${oploverzConfig.baseUrl}/api/series/${encodeURIComponent(slug)}`),
  );
  const details = oploverzParser.parseSeriesDetails(detailsRaw);
  const episode = ref.episode ?? 1;
  const page = oploverzParser.episodePageFor(details.totalEpisodes, episode, oploverzConfig.perPage);
  const listRaw = JSON.parse(
    await fetchText(
      `${oploverzConfig.baseUrl}/api/series/${encodeURIComponent(slug)}/episodes?page=${page}`,
    ),
  );
  const found = oploverzParser
    .parseEpisodePage(listRaw)
    .episodes.find((e) => e.episode === episode);
  if (!found) return [];
  return found.streamSources.map((s) => ({
    label: `Oploverz • ${s.source || s.host}`,
    url: s.url,
  }));
}

/* ---------- Otakudesu ---------- */
async function otakudesuFallback(ref: IEpisodeRef): Promise<IFallbackServer[]> {
  const queries = [...new Set([ref.titleQuery, ref.baseSlug.replace(/-/g, " "), ref.shortQuery])];
  let animeId = "";
  for (const q of queries) {
    try {
      const doc = await otakudesuScraper.scrapeDOM(
        `/?s=${encodeURIComponent(q)}&post_type=anime`,
        otakudesuConfig.baseUrl,
      );
      const cards = otakudesuParser
        .parseSearchedAnimes(doc)
        .map((c) => ({ title: c.title, slug: c.animeId }));
      const found = pickBest(ref, cards);
      if (found) {
        animeId = found.slug;
        break;
      }
    } catch {
      /* pencarian kosong / 403 CF: coba query berikutnya */
    }
  }
  if (!animeId) return [];
  const detailDoc = await otakudesuScraper.scrapeDOM(
    `/anime/${animeId}/`,
    otakudesuConfig.baseUrl,
  );
  const details = otakudesuParser.parseAnimeDetails(detailDoc);
  const episodeOf = (title: string, episodeId: string): number | null => {
    const m =
      title.match(/episode\s+(\d+(?:\.\d+)?)/i) ||
      episodeId.match(/(?:episode|eps?)[-_]?(\d+(?:\.\d+)?)/i);
    return m ? Number(m[1]) : null;
  };
  const target =
    ref.episode !== null
      ? details.episodeList.find(
          (ep) => episodeOf(ep.title, ep.episodeId) === ref.episode,
        )
      : details.episodeList[details.episodeList.length - 1];
  if (!target?.episodeId) return [];
  const pathname = `/episode/${target.episodeId}/`;
  const epDoc = await otakudesuScraper.scrapeDOM(pathname, otakudesuConfig.baseUrl);
  const ep = await otakudesuParser.parseEpisodeDetails(
    epDoc,
    new URL(pathname, otakudesuConfig.baseUrl).toString(),
  );
  const servers: IFallbackServer[] = [];
  if (ep.defaultStreamingUrl) {
    servers.push({ label: "Otakudesu • Video", url: ep.defaultStreamingUrl });
  }
  /* Server alternatif butuh nonce+ajax per server; coba maks 3 dan
   * hanya bila embed default tidak ada/terbukti mati. */
  const defaultStatus = ep.defaultStreamingUrl
    ? await validateEmbed(ep.defaultStreamingUrl)
    : "dead";
  if (defaultStatus === "dead") {
    const serverIds = ep.server.qualityList
      .flatMap((q) => q.serverList ?? [])
      .slice(0, 3);
    for (const server of serverIds) {
      try {
        const { url } = await withTimeout(
          otakudesuParser.parseServerDetails(server.serverId),
          6_000,
        );
        if (url && !servers.some((s) => s.url === url)) {
          servers.push({ label: `Otakudesu • ${server.title}`, url });
        }
      } catch {
        /* server ini gagal di-resolve, lanjut */
      }
    }
  }
  return servers;
}

/* ---------- Animekiid ---------- */
function animekiidCards(root: HTMLElement): { title: string; slug: string }[] {
  return (root.querySelectorAll(".bsx") as unknown as HTMLElement[])
    .map((card) => {
      const anchor = card.querySelector("a[href*='/anime/']");
      const href = anchor?.getAttribute("href") || "";
      const slug = href.split("/anime/")[1]?.split(/[/?#]/)[0] || "";
      const title =
        card.querySelector(".tt h2, .tt")?.text?.replace(/\s+/g, " ").trim() ||
        anchor?.getAttribute("title") ||
        slug;
      return { title, slug };
    })
    .filter((c) => c.slug);
}

async function animekiidEpisodeServers(episodeId: string): Promise<IFallbackServer[]> {
  const html = await getHTML(animekiidConfig.baseUrl, `/episode/${episodeId}/`);
  const root = parse(
    html.replace(/<(\/?)iframe(?=[\s>])/gi, "<$1iframe"),
  ) as unknown as HTMLElement;
  const urls = (root.querySelectorAll("iframe") as unknown as HTMLElement[])
    .map(
      (f) =>
        f.getAttribute("data-litespeed-src") ||
        f.getAttribute("data-src") ||
        f.getAttribute("src") ||
        "",
    )
    .map((u) => u.trim())
    .filter((u) => u && u !== "about:blank");
  return [...new Set(urls)].map((url, i) => ({
    label: `Animekiid • Video${urls.length > 1 ? ` ${i + 1}` : ""}`,
    url,
  }));
}

async function animekiidFallback(ref: IEpisodeRef): Promise<IFallbackServer[]> {
  /* Slug Animekiid biasanya identik pola Samehadaku: coba detail slug
   * persis dulu, baru pencarian. */
  const slugsToTry: string[] = [ref.baseSlug];
  try {
    const searchHtml = await getHTML(
      animekiidConfig.baseUrl,
      `/?s=${encodeURIComponent(ref.titleQuery)}`,
    );
    const found = pickBest(
      ref,
      animekiidCards(parse(searchHtml) as unknown as HTMLElement),
    );
    if (found && !slugsToTry.includes(found.slug)) slugsToTry.push(found.slug);
  } catch {
    /* pencarian gagal (403/koneksi): slug persis tetap dicoba */
  }
  for (const slug of slugsToTry) {
    try {
      const html = await getHTML(animekiidConfig.baseUrl, `/anime/${slug}/`);
      const root = parse(html) as unknown as HTMLElement;
      const episodes = (root.querySelectorAll(".epl-num") as unknown as HTMLElement[])
        .map((numEl) => {
          const href = numEl.closest("a")?.getAttribute("href") || "";
          const episodeId = href.split("/").filter(Boolean).pop() || "";
          return { num: Number.parseFloat(numEl.text || ""), episodeId };
        })
        .filter((ep) => ep.episodeId);
      const target =
        ref.episode !== null
          ? episodes.find((ep) => ep.num === ref.episode)
          : episodes[episodes.length - 1];
      if (target) return await animekiidEpisodeServers(target.episodeId);
      /* Movie kadang tanpa daftar episode: slug episode = slug judul. */
      if (ref.episode === null) return await animekiidEpisodeServers(slug);
    } catch {
      /* coba slug berikutnya */
    }
  }
  return [];
}

/* ---------- Anichin mirror (anichin.com.co) ----------
 * Bos minta movie dicari yang v2 (2026-12-19): v2.samehadaku.how
 * terverifikasi redirect ke v1.samehadaku.si dan 5 movie gagal
 * (Ansatsu Minna no Jikan, Conan Movie 28, Hyakuemu, Project Sekai,
 * Shibou Cloudy Beach) 404 di sana; samehadaku.today embed-nya sama
 * persis dengan .li (filedon/turbovid mati yang sama). Mirror
 * anichin.com.co katalognya tumpang tindih tapi embed-nya beda:
 * Black Clover S2 ep12, Romelia ep12, Daiseijo ep13 Blogger-nya
 * hidup (googlevideo) padahal .li upbolt 403. Slug episode pola
 * sama, nomor <10 di-pad 2 digit. */
async function anichinFallback(ref: IEpisodeRef): Promise<IFallbackServer[]> {
  const ep = ref.episode ?? 1;
  const paths = [
    `/${ref.baseSlug}-episode-${String(ep).padStart(2, "0")}-subtitle-indonesia/`,
    `/${ref.baseSlug}-episode-${ep}-subtitle-indonesia/`,
    ...(ref.isMovie
      ? [
          `/${ref.baseSlug}-movie-subtitle-indonesia/`,
          `/${ref.baseSlug}-subtitle-indonesia/`,
        ]
      : []),
  ];
  for (const path of [...new Set(paths)]) {
    try {
      const html = await fetchText(`https://anichin.com.co${path}`);
      const root = parse(html) as unknown as HTMLElement;
      const urls = (root.querySelectorAll("iframe") as unknown as HTMLElement[])
        .map(
          (f) =>
            f.getAttribute("data-litespeed-src") ||
            f.getAttribute("data-src") ||
            f.getAttribute("src") ||
            "",
        )
        .map((u) => u.trim())
        .filter((u) => /^https?:\/\//i.test(u));
      if (urls.length) {
        return [...new Set(urls)].map((url, i) => ({
          label: `Anichin • Video${urls.length > 1 ? ` ${i + 1}` : ""}`,
          url,
        }));
      }
    } catch {
      /* 404 pola slug ini: coba pola berikutnya */
    }
  }
  return [];
}

/* ---------- Anikuya (terakhir, sub Inggris) ----------
 * 5 movie gagal tidak ada di v1/v2 Samehadaku dan embed Indo di
 * Anoboy/Anichin/today sama-sama mati. Anikuya search API menemukan
 * kelimanya (judul Jepang cocok), stream megaplay.buzz hidup dan
 * bisa di-iframe, tapi subtitle-nya Inggris (sumber anikototv) —
 * hanya dipakai bila semua sumber Indo mati, label jujur. */
function slugifyTitle(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function anikuyaFallback(ref: IEpisodeRef): Promise<IFallbackServer[]> {
  const queries = [...new Set([ref.titleQuery, ref.shortQuery])];
  let slug = "";
  for (const q of queries) {
    try {
      const raw = JSON.parse(
        await fetchText(
          `https://anikuya.biz.id/api/anime/search?q=${encodeURIComponent(q)}`,
          8_000,
          "https://anikuya.biz.id/",
        ),
      );
      const items: any[] = raw?.data?.items ?? [];
      /* Skor dari judul Jepang saja; slug Inggris (100-meters,
       * shiboyugi-playing-death-games...) mengotori token match.
       * Slug sync tetap dari judul Inggris. */
      const byJapaneseSlug = new Map(
        items.map((item) => [
          slugifyTitle(String(item.japanese_title || item.title || "")),
          slugifyTitle(String(item.title || "")),
        ]),
      );
      const found = pickBest(
        ref,
        items.map((item) => ({
          title: String(item.japanese_title || item.title || ""),
          slug: slugifyTitle(String(item.japanese_title || item.title || "")),
        })),
      );
      if (found) {
        slug = byJapaneseSlug.get(found.slug) || found.slug;
        break;
      }
    } catch {
      /* coba query berikutnya */
    }
  }
  if (!slug) return [];
  const sync = JSON.parse(
    await fetchText(
      `https://anikuya.biz.id/api/anime/episodes-sync?slug=${encodeURIComponent(slug)}`,
      8_000,
      "https://anikuya.biz.id/",
    ),
  );
  const episodes: any[] = sync?.episodes ?? [];
  const target =
    episodes.find((e) => Number(e.number) === (ref.episode ?? 1)) ||
    (ref.isMovie && episodes.length === 1 ? episodes[0] : null);
  if (!target?.token) return [];
  const watch = JSON.parse(
    await fetchText(
      `https://anikuya.biz.id/api/anime/watch?v=${encodeURIComponent(target.token)}`,
      8_000,
      "https://anikuya.biz.id/",
    ),
  );
  const streams: any[] = watch?.data?.streams ?? [];
  const sub = streams.find((s) => s.type === "sub") || streams[0];
  return (sub?.servers ?? [])
    .filter((s: any) => s.iframe_url)
    .map((s: any) => ({
      label: `Anikuya • ${s.name || "Video"} (sub Inggris)`,
      url: String(s.iframe_url),
    }));
}


/* ---------- MyNimeku (sub Indo, MP4 langsung) ----------
 * Bos kasih 2026-12-19. Halaman episode WordPress:
 * /episode/<slug>-episode-<NN>-subtitle-indonesia/, tombol server
 * data-player-url ke players.myplayerku.my.id (public/drive/proxy)
 * yang redirect ke MP4 sub Indo. Kelima movie gagal + Tougen Anki
 * Nikko ep0 ada di sini. Slug series sering = slug judul (+-bd). */
async function mynimekuEpisodeServers(episodeSlug: string): Promise<IFallbackServer[]> {
  const html = await fetchText(`https://www.mynimeku.com/episode/${episodeSlug}/`, 10_000);
  const root = parse(html) as unknown as HTMLElement;
  const buttons = (root.querySelectorAll("[data-player-url]") as unknown as HTMLElement[])
    .map((b) => ({
      url: (b.getAttribute("data-player-url") || "").replace(/&#0?38;/g, "&").trim(),
      host: (b.getAttribute("data-player-host") || "").trim(),
      type: (b.getAttribute("data-player-type") || "").trim(),
    }))
    .filter((b) => /^https?:\/\//i.test(b.url));
  const rank = (b: { host: string; type: string }) => {
    const pref = ["public:CLOUD 480P", "public:DRIVE 480P", "private:PROXY 480P", "public:CLOUD 720P", "public:DRIVE 720P", "private:PROXY 720P"];
    const i = pref.indexOf(`${b.type}:${b.host.toUpperCase()}`);
    return i === -1 ? 99 : i;
  };
  return buttons
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 4)
    .map((b) => ({ label: `MyNimeku • ${b.host || "Video"}`, url: b.url }));
}

async function mynimekuFallback(ref: IEpisodeRef): Promise<IFallbackServer[]> {
  const ep = ref.episode ?? 1;
  const epPadded = String(ep).padStart(2, "0");
  const seriesSlugs = [...new Set(
    slugBases(ref).flatMap((b) => [b, `${b}-bd`, b.replace(/-bd$/, "")]),
  )];
  const episodeSlugs = seriesSlugs.flatMap((slug) => [
    `${slug}-episode-${epPadded}-subtitle-indonesia`,
    ...(ep === 0 ? [`${slug}-episode-00-2-subtitle-indonesia`] : []),
  ]);
  const guessed = await Promise.all(
    [...new Set(episodeSlugs)].map((slug) =>
      mynimekuEpisodeServers(slug).catch(() => [] as IFallbackServer[]),
    ),
  );
  const hit = guessed.find((servers) => servers.length);
  if (hit) return hit;
  /* Tebakan slug gagal: pencarian situs, cocokkan slug series.
   * Judul Inggris vs Jepang beda (Detective vs Meitantei Conan
   * Movie 27): coba beberapa query, terima kandidat movie dengan
   * nomor movie sama + token franchise sama. */
  const queries = [...new Set([
    ref.titleQuery,
    ref.titleQuery.replace(/detective/i, "meitantei"),
    ref.baseSlug.replace(/-/g, " ").replace(/detective/i, "meitantei"),
    ref.shortQuery,
  ])];
  const movieNo = ref.baseSlug.match(/movie-(\d+)/)?.[1] || ref.titleQuery.match(/movie\s+(\d+)/i)?.[1];
  for (const q of queries) {
    try {
      const html = await fetchText(
        `https://www.mynimeku.com/search/${encodeURIComponent(q).replace(/%20/g, "+")}/`,
        10_000,
      );
      const candidates = [...new Set(
        [...html.matchAll(/mynimeku\.com\/series\/([a-z0-9-]+)\//gi)].map((m) => m[1]!),
      )].map((slug) => ({ title: slug.replace(/-/g, " "), slug }));
      let found = pickBest(ref, candidates);
      if (!found && movieNo) {
        found = candidates.find((c) =>
          new RegExp(`movie-${movieNo}(?:-|$)`).test(c.slug) &&
          [...tokensOf(ref.baseSlug)].filter((t) => c.slug.split("-").includes(t)).length >= 2,
        ) || null;
      }
      if (found) {
        const servers = await mynimekuEpisodeServers(
          `${found.slug}-episode-${epPadded}-subtitle-indonesia`,
        ).catch(() => [] as IFallbackServer[]);
        if (servers.length) return servers;
      }
    } catch { /* pencarian gagal: query berikutnya */ }
  }
  return [];
}

/* ---------- Sakunime (sub Indo) ----------
 * Bos kasih 2026-12-19. Dari egress Keira 403 Cloudflare; dari
 * Railway mungkin lolos. Struktur: /search/<q>/ -> /anime/hid~<slug>
 * -> tautan watch/episode -> iframe embed. Gagal = [] (tidak
 * mengganggu sumber lain). */
async function sakunimeFallback(ref: IEpisodeRef): Promise<IFallbackServer[]> {
  const searchHtml = await fetchText(
    `https://sakunime.com/search/${encodeURIComponent(ref.titleQuery)}/`,
    10_000,
  );
  const candidates = [...new Set(
    [...searchHtml.matchAll(/sakunime\.com\/anime\/(hid~[a-z0-9-]+)/gi)].map((m) => m[1]!),
  )].map((slug) => ({ title: slug.replace(/^hid~/, "").replace(/-\d+$/, "").replace(/-/g, " "), slug }));
  const found = pickBest(ref, candidates);
  if (!found) return [];
  const detailHtml = await fetchText(`https://sakunime.com/anime/${found.slug}`, 10_000);
  const ep = ref.episode ?? 1;
  const watchLinks = [...new Set(
    [...detailHtml.matchAll(/href=["']([^"']*(?:watch|episode)[^"']*)["']/gi)].map((m) => m[1]!),
  )];
  const target =
    watchLinks.find((h) => new RegExp(`(?:ep(?:isode)?[-_=/]|[-_/])${ep}(?:[-_/&?]|$)`).test(h)) ||
    (ref.isMovie ? watchLinks[0] : undefined);
  if (!target) return [];
  const watchUrl = new URL(target.replace(/&#0?38;/g, "&"), "https://sakunime.com").toString();
  const watchHtml = await fetchText(watchUrl, 10_000);
  const root = parse(watchHtml) as unknown as HTMLElement;
  const urls = (root.querySelectorAll("iframe") as unknown as HTMLElement[])
    .map((f) => f.getAttribute("data-src") || f.getAttribute("src") || "")
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u) && !/sakunime\.com/.test(u));
  return [...new Set(urls)].slice(0, 4).map((url, i) => ({
    label: `Sakunime • Video${urls.length > 1 ? ` ${i + 1}` : ""}`,
    url,
  }));
}


/* ---------- Oploverz.ch + Oploverz.org (sub Indo) ----------
 * Bos 2026-12-19: movie ambil dari oploverz.ch, oploverz.org,
 * mynimeku.com saja. .ch situs episode WP pola slug Samehadaku,
 * embed iframe + select.mirror base64. .org katalog /<slug>/,
 * episode /anime/<slug>-episode-N-subtitle-indonesia/. Play
 * divalidasi sama seperti kandidat lain (bukan katalog saja). */
function extractEmbedUrls(html: string): string[] {
  const root = parse(html) as unknown as HTMLElement;
  const urls: string[] = [];
  for (const f of root.querySelectorAll("iframe") as unknown as HTMLElement[]) {
    const u = (f.getAttribute("data-litespeed-src") || f.getAttribute("data-src") || f.getAttribute("src") || "").trim();
    if (/^https?:\/\//i.test(u)) urls.push(u);
  }
  for (const o of root.querySelectorAll("option") as unknown as HTMLElement[]) {
    const v = (o.getAttribute("value") || "").trim();
    if (!v || v.length < 20) continue;
    try {
      const decoded = Buffer.from(v, "base64").toString("utf-8");
      const m = decoded.match(/src=["']([^"']+)["']/i);
      if (m && /^https?:\/\//i.test(m[1]!)) urls.push(m[1]!.trim());
    } catch { /* bukan base64 */ }
  }
  return [...new Set(urls)];
}

function slugBases(ref: IEpisodeRef): string[] {
  const titleSlug = slugifyTitle(ref.titleQuery);
  const raw = [ref.baseSlug, titleSlug, `${titleSlug}-bd`, titleSlug.replace(/-bd$/, "")];
  const variants = raw.flatMap((b) => [
    b,
    b.replace(/-movie(?=-|$)/, ""),
    b.includes("-movie") ? b : b.replace(/^([a-z0-9]+(?:-[a-z0-9]+)*?)(-\d+)?$/, "$1-movie$2"),
    b.replace(/^detective-/, "meitantei-"),
    b.replace(/^meitantei-/, "detective-"),
  ]);
  return [...new Set(variants.filter(Boolean))];
}

async function firstEmbedPage(
  baseUrl: string,
  paths: string[],
  minLength = 0,
): Promise<string[]> {
  const uniquePaths = [...new Set(paths)];
  const results = await Promise.all(
    uniquePaths.map(async (path) => {
      try {
        const html = await fetchText(`${baseUrl}${path}`, 10_000);
        if (html.length < minLength) return [];
        return extractEmbedUrls(html).filter((u) => !u.includes(new URL(baseUrl).hostname));
      } catch {
        return [];
      }
    }),
  );
  return results.find((urls) => urls.length) || [];
}

async function oploverzChFallback(ref: IEpisodeRef): Promise<IFallbackServer[]> {
  const ep = ref.episode ?? 1;
  const paths = slugBases(ref).flatMap((b) => [
    `/${b}-episode-${ep}-subtitle-indonesia/`,
    ...(ref.isMovie ? [`/${b}-subtitle-indonesia/`, `/${b}-movie-subtitle-indonesia/`] : []),
  ]);
  const direct = await firstEmbedPage("https://oploverz.ch", paths);
  if (direct.length) {
    return direct.slice(0, 4).map((url, i) => ({
      label: `Oploverz • Video${direct.length > 1 ? ` ${i + 1}` : ""}`,
      url,
    }));
  }
  /* Tebakan slug gagal: pencarian WP .ch, cocokkan tautan episode. */
  try {
    const html = await fetchText(
      `https://oploverz.ch/?s=${encodeURIComponent(ref.titleQuery)}`,
      10_000,
    );
    const slugs = [...new Set(
      [...html.matchAll(/oploverz\.ch\/([a-z0-9-]+)\//gi)].map((m) => m[1]!),
    )].filter((s) => !/^(page|series|az-list|wp-|category|tag)$/.test(s));
    const candidates = slugs.map((slug) => ({
      title: slug.replace(/-episode-\d+.*$/, "").replace(/-/g, " "),
      slug: slug.replace(/-episode-\d+.*$/, "").replace(/-subtitle-indonesia$/, ""),
      full: slug,
    }));
    const found = pickBest(ref, candidates);
    if (found) {
      const page = await fetchText(`https://oploverz.ch/${found.full}/`, 10_000);
      const unique = extractEmbedUrls(page);
      if (unique.length) {
        return unique.slice(0, 4).map((url, i) => ({
          label: `Oploverz • Video${unique.length > 1 ? ` ${i + 1}` : ""}`,
          url,
        }));
      }
    }
  } catch { /* pencarian gagal */ }
  return [];
}

async function oploverzOrgFallback(ref: IEpisodeRef): Promise<IFallbackServer[]> {
  const ep = ref.episode ?? 1;
  const episodePaths = slugBases(ref).flatMap((b) => [
    `/anime/${b}-episode-${ep}-subtitle-indonesia/`,
    ...(ref.isMovie ? [`/anime/${b}-subtitle-indonesia/`, `/anime/${b}-movie-subtitle-indonesia/`] : []),
  ]);
  const direct = await firstEmbedPage("https://oploverz.org", episodePaths, 30_000);
  if (direct.length) {
    return direct.slice(0, 4).map((url, i) => ({
      label: `Oploverz • Video${direct.length > 1 ? ` ${i + 1}` : ""}`,
      url,
    }));
  }
  /* Lewat halaman series: /<slug>/ memuat tautan /anime/...episode... */
  const seriesResults = await Promise.all(
    slugBases(ref).slice(0, 4).map(async (base) => {
      try {
        const html = await fetchText(`https://oploverz.org/${base}/`, 8_000);
        if (html.length < 30_000) return [];
        const links = [...new Set(
          [...html.matchAll(/href=["'](\/anime\/[a-z0-9-]+)["']/gi)].map((m) => m[1]!),
        )];
        const target =
          links.find((h) => new RegExp(`-episode-0*${ep}-`).test(h)) ||
          (ref.isMovie ? links[0] : undefined);
        if (!target) return [];
        const page = await fetchText(`https://oploverz.org${target}`, 8_000);
        return extractEmbedUrls(page).filter((u) => !/oploverz\.org/.test(u));
      } catch {
        return [];
      }
    }),
  );
  const found = seriesResults.find((urls) => urls.length) || [];
  return found.slice(0, 4).map((url, i) => ({
    label: `Oploverz • Video${found.length > 1 ? ` ${i + 1}` : ""}`,
    url,
  }));
}

/* ---------- orkestrasi + cache/singleflight ---------- */
const fallbackCache = new Map<
  string,
  { servers: IFallbackServer[]; expires: number }
>();
const fallbackInflight = new Map<string, Promise<IFallbackServer[]>>();

export async function findFallbackServers(
  episodeId: string,
  title: string,
  excludeUrls: Set<string>,
  opts: { movie?: boolean } = {},
): Promise<IFallbackServer[]> {
  /* Movie (perintah Bos 2026-12-19): sumber utama/fallback hanya
   * mynimeku.com + oploverz.ch + oploverz.org. Anikuya sub Inggris
   * tidak ikut mode movie. */
  const cacheKey = opts.movie ? `movie:${episodeId}` : episodeId;
  const cached = fallbackCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) {
    return cached.servers.filter((s) => !excludeUrls.has(s.url));
  }
  const inflight = fallbackInflight.get(cacheKey);
  if (inflight) {
    const servers = await inflight;
    return servers.filter((s) => !excludeUrls.has(s.url));
  }
  const work = (async (): Promise<IFallbackServer[]> => {
    const ref = parseEpisodeRef(episodeId, title);
    if (opts.movie) ref.isMovie = true;
    const sources = opts.movie
      ? [mynimekuFallback, oploverzChFallback, oploverzOrgFallback]
      : [mynimekuFallback, anoboyFallback, otakudesuFallback, sakunimeFallback, oploverzChFallback, oploverzOrgFallback, animekiidFallback, anichinFallback, oploverzFallback, anikuyaFallback];
    const settled = await Promise.allSettled(
      sources.map((fn) => withTimeout(fn(ref), SOURCE_BUDGET_MS)),
    );
    const candidates: IFallbackServer[] = [];
    const seen = new Set<string>();
    for (const result of settled) {
      if (result.status !== "fulfilled") continue;
      for (const server of result.value) {
        if (!/^https?:\/\//i.test(server.url || "") || seen.has(server.url)) continue;
        seen.add(server.url);
        candidates.push(server);
      }
    }
    /* Kandidat divalidasi juga: server alternatif yang terbukti mati
     * tidak ditambahkan (mis. Anoboy memakai token blogger mati yang
     * sama). Unknown (host non-rawan / 403 egress) tetap diterima. */
    const statuses = await validateEmbeds(candidates.map((c) => c.url));
    const usable = candidates
      .filter((c) => statuses.get(c.url) !== "dead")
      .sort(
        (a, b) =>
          /* Anikuya sub Inggris selalu di belakang sumber Indo. */
          (a.label.startsWith("Anikuya") ? 1 : 0) -
            (b.label.startsWith("Anikuya") ? 1 : 0) ||
          (statuses.get(a.url) === "alive" ? 0 : 1) -
            (statuses.get(b.url) === "alive" ? 0 : 1),
      );
    if (fallbackCache.size > 200) fallbackCache.clear();
    fallbackCache.set(cacheKey, {
      servers: usable,
      expires: Date.now() + (usable.length ? FALLBACK_TTL_MS : FALLBACK_NEGATIVE_TTL_MS),
    });
    return usable;
  })();
  fallbackInflight.set(cacheKey, work);
  try {
    const servers = await work;
    return servers.filter((s) => !excludeUrls.has(s.url));
  } finally {
    fallbackInflight.delete(cacheKey);
  }
}
