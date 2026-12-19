import type { Request, Response, NextFunction } from "express";
import { parse } from "node-html-parser";
import type { HTMLElement } from "node-html-parser";
import samehadakuConfig from "@configs/samehadaku.config.js";
import setPayload from "@helpers/setPayload.js";
import getHTML, { userAgent } from "@helpers/getHTML.js";
import { validateEmbeds, findFallbackServers } from "@helpers/episodeFallback.js";

const { baseUrl } = samehadakuConfig;
const SAMEHADAKU_V2_URL = samehadakuConfig.mirrorUrl || "https://v1.samehadaku.si";

/* Fallback mirror v1 (riset Hermes 1 Des 2026):
   samehadaku.li TIDAK menyimpan halaman series untuk banyak judul
   (mis. boruto-naruto-next-generations 404 di .li) dan beberapa episode
   hanya ada di mirror v1 — sedangkan v1.samehadaku.si punya semuanya.
   Detail anime & episode di .li yang kosong/404 dicoba ulang di v2. */
async function getHTMLV2(pathname: string, ref?: string): Promise<string> {
  return getHTML(SAMEHADAKU_V2_URL, pathname, ref);
}

function unescapeEmbedAttr(value = ""): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/* Server v2: tombolnya memakai atribut data-embed berisi markup iframe
   ter-escape + label di <span> dalam elemen yang sama. */
function parseV2Servers(root: HTMLElement): { label: string; url: string }[] {
  const seen = new Set<string>();
  return (root.querySelectorAll("[data-embed]") as unknown as HTMLElement[])
    .map((el) => {
      const label = textOf(el.querySelector("span")) || "Server";
      const src = extractIframeSrc(el.getAttribute("data-embed") || "");
      return { label, url: src.trim() };
    })
    .filter((server) => server.url && !seen.has(server.url) && seen.add(server.url));
}

function parseV2DefaultEmbed(root: HTMLElement): string {
  const iframe = root.querySelector("#pembed iframe, .player-embed iframe");
  const url =
    iframe?.getAttribute("data-litespeed-src") ||
    iframe?.getAttribute("data-src") ||
    iframe?.getAttribute("src") ||
    "";
  const clean = url.trim();
  return /^https?:\/\//i.test(clean) ? clean : "";
}

/* Post lama menutup iframe dengan </IFRAME> kapital; node-html-parser
   membuang elemen itu sehingga server terlihat kosong. Normalisasi nama
   tag iframe (buka+tutup) ke huruf kecil sebelum parse halaman episode. */
function parseEpisodeHtml(html: string): HTMLElement {
  return parse(html.replace(/<(\/?)iframe(?=[\s>])/gi, "<$1iframe")) as unknown as HTMLElement;
}

function extractIframeSrc(markup = ""): string {
  const html = unescapeEmbedAttr(markup);
  for (const attr of ["data-litespeed-src", "data-src", "src"]) {
    const match = html.match(
      new RegExp(`(?<![-\\w])${attr}\\s*=\\s*(?:"([^"]+)"|'([^']+)'|([^\\s>]+))`, "i"),
    );
    const url = (match?.[1] || match?.[2] || match?.[3] || "").trim();
    if (url && url !== "about:blank") return url;
  }
  return "";
}

/* Dropdown mirror post lama: <select class="mirror"><option value="base64">
   Label</option> — value-nya markup iframe ter-base64. Decode, ambil src. */
function parseMirrorServers(root: HTMLElement): { label: string; url: string }[] {
  const seen = new Set<string>();
  return (root.querySelectorAll("select.mirror option") as unknown as HTMLElement[])
    .map((option) => {
      const value = (option.getAttribute("value") || "").trim();
      let url = "";
      if (/^https?:\/\//i.test(value)) {
        url = value;
      } else if (value) {
        url = extractIframeSrc(value);
        if (!url) {
          try {
            url = extractIframeSrc(Buffer.from(value, "base64").toString("utf-8"));
          } catch {
            url = "";
          }
        }
      }
      return { label: textOf(option) || "Server", url: url.trim() };
    })
    .filter((server) => server.url && server.url !== "about:blank" && !seen.has(server.url) && seen.add(server.url));
}

/* Cadangan regex bila parser tetap kehilangan iframe #pembed. */
function regexPembedEmbeds(html: string): string[] {
  const start = html.search(/id\s*=\s*["']pembed["']/i);
  if (start < 0) return [];
  const segment = html.slice(start, start + 8000);
  const urls: string[] = [];
  for (const match of segment.matchAll(/<iframe\b[^>]*>/gi)) {
    const url = extractIframeSrc(match[0]);
    if (url && !urls.includes(url)) urls.push(url);
  }
  return urls;
}

/* sametv.online menjawab 403 + X-Frame-Options SAMEORIGIN: tidak bisa
   di-iframe sama sekali, buang. Blogspot/blogger & filedon diprioritaskan. */
function isBlockedEmbedHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "sametv.online" || host.endsWith(".sametv.online") ||
      /(^|\.)desustream\./.test(host);
  } catch {
    return /sametv\.online|desustream\./i.test(url);
  }
}

function embedRank(url: string): number {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = url.toLowerCase();
  }
  if (host.includes("blogspot.") || host === "blogger.com" || host.endsWith(".blogger.com")) return 0;
  if (host.includes("filedon")) return 1;
  return 2;
}

function sortEmbedUrls(urls: string[]): string[] {
  /* URL default v2 sering berakhiran TAB literal (91/329 episode audit
     2026-12-19): trim sebelum dedupe supaya tidak jadi duplikat dan
     tidak menghalangi enrichment mirror. URL sampah non-http dibuang. */
  return [...new Set(urls.map((u) => (u || "").trim()).filter((url) => /^https?:\/\//i.test(url) && !isBlockedEmbedHost(url)))]
    .map((url, index) => ({ url, index }))
    .sort((a, b) => embedRank(a.url) - embedRank(b.url) || a.index - b.index)
    .map((item) => item.url);
}

function sortServers(servers: { label: string; url: string }[]): { label: string; url: string }[] {
  const seen = new Set<string>();
  return servers
    .map((s) => ({ ...s, url: (s.url || "").trim(), label: (s.label || "Server").replace(/<[^>]*>?/g, "").trim() || "Server" }))
    .filter((s) => /^https?:\/\//i.test(s.url) && !isBlockedEmbedHost(s.url) && !seen.has(s.url) && seen.add(s.url))
    .map((server, index) => ({ server, index }))
    .sort((a, b) => embedRank(a.server.url) - embedRank(b.server.url) || a.index - b.index)
    .map((item) => item.server);
}

/* Dekode serverId engine (riset 3 Des 2026):
   serverId = enrawr(`${post}-${nume}-${type}`) — Caesar shift +5 pada
   [A-Za-z0-9] (karakter lain lolos apa adanya), replikasi persis dari
   enrawr/derawr di bellonime-api (src/scrapers/AnimeScraper.ts). */
function derawrServerId(serverId: string): { post: string; nume: string; type: string } | null {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const shift = 5;
  let decoded = "";
  for (const char of serverId) {
    const index = chars.indexOf(char);
    decoded += index !== -1 ? chars[(index - shift + chars.length) % chars.length]! : char;
  }
  const [post = "", nume = "", type = ""] = decoded.split("-");
  if (!/^\d+$/.test(post) || !nume || !type) return null;
  return { post, nume, type };
}

/* Cari URL embed satu server di halaman episode v2 dari triple
   (post, nume, type): tombol .east_player_option membawa ketiga atribut
   itu PLUS data-embed berisi iframe final — tanpa admin-ajax.php.
   Cocok persis dulu (post+nume+type), lalu longgar ke post+nume. */
function findV2ServerEmbed(
  root: HTMLElement,
  triple: { post: string; nume: string; type: string },
): { label: string; url: string } | null {
  const buttons = root.querySelectorAll("[data-embed]") as unknown as HTMLElement[];
  const pick = (strict: boolean) => {
    for (const el of buttons) {
      const post = el.getAttribute("data-post") || "";
      const nume = el.getAttribute("data-nume") || "";
      const type = el.getAttribute("data-type") || "";
      if (post !== triple.post || nume !== triple.nume) continue;
      if (strict && type !== triple.type) continue;
      const src = extractIframeSrc(el.getAttribute("data-embed") || "");
      if (!src.trim()) continue;
      return { label: textOf(el.querySelector("span")) || "Server", url: src.trim() };
    }
    return null;
  };
  return pick(true) || pick(false);
}

/* Ambil URL embed server lewat mirror v1 (tanpa admin-ajax):
   halaman episode dicari lewat shortlink WordPress `/?p=<post>` — WP
   me-redirect ke permalink episode (terverifikasi live 3 Des 2026:
   ?p=55722 -> .../kikansha-no-mahou-wa-tokubetsu-desu-season-2-episode-9/).
   Kembalikan null bila halaman/server tidak ketemu supaya pemanggil
   kembalikan null. */
async function getNativeServerUrl(
  serverId: string,
): Promise<{ label: string; url: string } | null> {
  const triple = derawrServerId(serverId);
  if (!triple) return null;
  const html = await getHTMLV2(`/?p=${triple.post}`);
  const root = parseEpisodeHtml(html);
  return findV2ServerEmbed(root, triple);
}

/* Cari server episode di v1.samehadaku.si lewat pencarian judul.
   Slug episode .li sering beda alias dari v1 (mis. .li
   tokyo-revengers-santen-sensou-hen-episode-5-subtitle-indonesia,
   v1 tokyo-revengers-s4-episode-5) sehingga tebak-alias gagal dan
   episode cuma punya embed .li yang token Blogger-nya mati, padahal
   v1 punya data-embed Blogger hidup + filedon + mega (2026-12-19).
   Kandidat dipilih dari tautan hasil cari yang nomor episodenya sama
   dan token judulnya paling banyak tumpang tindih. */
async function fetchV1ServersBySearch(
  episodeId: string,
  title: string,
): Promise<{ label: string; url: string }[]> {
  const epNum = episodeId.match(/-episode-(\d+(?:\.\d+)?)/i)?.[1] || "";
  if (!epNum) return [];
  const stop = new Set(["episode", "subtitle", "indonesia", "sub", "indo", "season"]);
  const titleTokens = (text: string) =>
    text.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ")
      .filter((t) => t && !stop.has(t) && !/^s\d+$/.test(t) && t !== epNum);
  const baseTitle = title.replace(/\bepisode\b.*$/i, "").trim();
  const slugWords = episodeId.replace(/-episode-[\d.]+.*$/i, "").replace(/-/g, " ");
  const queries = [...new Set([baseTitle, slugWords].filter(Boolean))];
  const wanted = new Set(titleTokens(baseTitle || slugWords));
  if (!wanted.size) return [];
  const epPattern = new RegExp(`-episode-${epNum.replace(".", "\\.")}(?:-|/|$)`, "i");
  for (const query of queries) {
    try {
      const html = await getHTMLV2(`/?s=${encodeURIComponent(query)}`);
      const root = parseEpisodeHtml(html);
      const candidates = new Map<string, number>();
      for (const a of root.querySelectorAll("a[href]") as unknown as HTMLElement[]) {
        const href = a.getAttribute("href") || "";
        let pathname = "";
        try { pathname = new URL(href, SAMEHADAKU_V2_URL).pathname; } catch { continue; }
        if (!epPattern.test(pathname)) continue;
        const overlap = titleTokens(pathname).filter((t) => wanted.has(t)).length;
        if (overlap >= Math.min(2, wanted.size))
          candidates.set(pathname, Math.max(candidates.get(pathname) || 0, overlap));
      }
      let best = [...candidates.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      if (!best) {
        /* Pencarian v1 sering hanya mengembalikan halaman series
           (/anime/<slug>/), bukan episode. Ikuti series terbaik,
           lalu cari tautan episode nomor yang sama di sana. */
        const series = new Map<string, number>();
        for (const a of root.querySelectorAll("a[href]") as unknown as HTMLElement[]) {
          const href = a.getAttribute("href") || "";
          let pathname = "";
          try { pathname = new URL(href, SAMEHADAKU_V2_URL).pathname; } catch { continue; }
          if (!/^\/anime\/[a-z0-9-]+\/?$/i.test(pathname)) continue;
          const overlap = titleTokens(pathname).filter((t) => wanted.has(t)).length;
          if (overlap >= Math.min(2, wanted.size))
            series.set(pathname, Math.max(series.get(pathname) || 0, overlap));
        }
        const bestSeries = [...series.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        if (bestSeries) {
          const seriesRoot = parseEpisodeHtml(await getHTMLV2(bestSeries));
          for (const a of seriesRoot.querySelectorAll("a[href]") as unknown as HTMLElement[]) {
            const href = a.getAttribute("href") || "";
            let pathname = "";
            try { pathname = new URL(href, SAMEHADAKU_V2_URL).pathname; } catch { continue; }
            if (epPattern.test(pathname)) { best = pathname; break; }
          }
        }
      }
      if (!best) continue;
      const epHtml = await getHTMLV2(best);
      const epRoot = parseEpisodeHtml(epHtml);
      const servers = [...parseV2Servers(epRoot), ...parseMirrorServers(epRoot)];
      const def = parseV2DefaultEmbed(epRoot);
      if (def && !servers.some((s) => s.url === def)) servers.unshift({ label: "HD-1", url: def });
      if (servers.length) return servers;
    } catch {
      /* coba query berikutnya */
    }
  }
  return [];
}


/* Pencarian Samehadaku native (riset lanjutan 2026-10-08):
   Parser lama di engine bellonime membaca kartu `.animpost` dari
   halaman `?s=...`, tetapi tema samehadaku.li sekarang tidak memakai
   struktur itu untuk hasil pencarian — API balas 404 kosong walau
   judulnya ada. Jalur yang terbukti bersih adalah REST bawaan
   WordPress: tipe khusus `anime` terbuka di `/wp-json/wp/v2/anime`.
   Hasil kosong sekarang dibalas 200 + daftar kosong (bukan 404),
   supaya UI bisa membedakan "tidak ketemu" dari "API rusak". */
const SEARCH_PER_PAGE = 20;

interface IWpAnimeItem {
  slug?: string;
  link?: string;
  featured_media?: number;
  class_list?: string[];
  title?: { rendered?: string };
  content?: { rendered?: string };
}

interface INativeAnimeCard {
  title: string;
  poster: string;
  status: string;
  type: string;
  score: string;
  animeId: string;
  href: string;
  samehadakuUrl: string;
  genreList: ReturnType<typeof genreCardFromSlug>[];
}

function decodeEntities(text = ""): string {
  return text
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function titleFromSlug(slug: string): string {
  return decodeEntities(slug.replace(/-/g, " ")).replace(/\b\w/g, (c) => c.toUpperCase());
}

function genreCardFromSlug(genreSlug: string) {
  return {
    title: titleFromSlug(genreSlug),
    genreId: genreSlug,
    href: `/samehadaku/genres/${genreSlug}`,
    samehadakuUrl: `${baseUrl}/genres/${genreSlug}/`,
  };
}

function genreListFromClasses(classes: string[] = []) {
  return classes
    .filter((cls) => cls.startsWith("genres-"))
    .map((cls) => cls.replace(/^genres-/, ""))
    .filter(Boolean)
    .map(genreCardFromSlug);
}

function makePagination(page: number, hasNextPage: boolean, totalPages: number | null = null): IPagination {
  return {
    currentPage: page,
    prevPage: page > 1 ? page - 1 : null,
    hasPrevPage: page > 1,
    nextPage: hasNextPage ? page + 1 : null,
    hasNextPage,
    totalPages,
  };
}

function textOf(el?: HTMLElement | null): string {
  return decodeEntities(el?.text || "");
}

function realImageUrl(img?: HTMLElement | null): string {
  if (!img) return "";
  const dataSrc = img.getAttribute("data-src") || "";
  if (dataSrc.startsWith("http")) return dataSrc;
  const src = img.getAttribute("src") || "";
  return src.startsWith("http") ? src : "";
}

function slugFromAnimeUrl(url = ""): string {
  try {
    const parts = new URL(url, baseUrl).pathname.split("/").filter(Boolean);
    const idx = parts.indexOf("anime");
    return idx >= 0 ? parts[idx + 1] || "" : parts[parts.length - 1] || "";
  } catch {
    return "";
  }
}

function slugFromRootUrl(url = ""): string {
  try {
    const parts = new URL(url, baseUrl).pathname.split("/").filter(Boolean);
    return parts[parts.length - 1] || "";
  } catch {
    return "";
  }
}

function parseArchiveCards(root: HTMLElement): INativeAnimeCard[] {
  return root.querySelectorAll(".bsx").map((card) => {
    const anchor = card.querySelector("a");
    const sourceUrl = anchor?.getAttribute("href") || "";
    const animeId = slugFromAnimeUrl(sourceUrl);
    const img = card.querySelector("img");
    const title = textOf(card.querySelector(".tt h2") || card.querySelector(".tt")) || titleFromSlug(animeId);
    const type = textOf(card.querySelector(".typez"));
    const status = textOf(card.querySelector(".epx")) || textOf(card.querySelector(".status"));

    return {
      title,
      poster: realImageUrl(img),
      status,
      type,
      score: textOf(card.querySelector(".numscore")),
      animeId,
      href: `/samehadaku/anime/${animeId}`,
      samehadakuUrl: sourceUrl,
      genreList: [],
    };
  }).filter((card) => card.animeId);
}

async function fetchNativeArchive(pathname: string, page: number) {
  const html = await getHTML(baseUrl, pathname);
  const root = parse(html) as unknown as HTMLElement;
  const animeList = parseArchiveCards(root);
  const hasNextPage = root
    .querySelectorAll("a")
    .some((a) => (a.getAttribute("href") || "").includes(`page=${page + 1}`));

  return { animeList, pagination: makePagination(page, hasNextPage) };
}

function archivePath(params: Record<string, string>): string {
  const search = new URLSearchParams(params);
  return `/anime/?${search.toString()}`;
}

function stripHtmlToParagraphs(html = ""): string[] {
  const root = parse(html || "") as unknown as HTMLElement;
  const paragraphs = root
    .querySelectorAll("p")
    .map((p) => textOf(p))
    .filter(Boolean);
  if (paragraphs.length) return paragraphs;
  const text = textOf(root);
  return text ? [text] : [];
}

async function fetchWpJson(pathname: string): Promise<any> {
  const url = new URL(pathname, baseUrl);

  /* REST adalah API JSON publik; coba fetch biasa dulu (cepat), dan
     hanya jatuh ke pengambil ala browser bila diblokir/gagal. */
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": userAgent },
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`REST menjawab ${response.status}`);
    return JSON.parse(text);
  } catch {
    const raw = await getHTML(baseUrl, pathname);
    return JSON.parse(raw);
  }
}

async function posterMap(items: IWpAnimeItem[]): Promise<Map<number, string>> {
  const ids = [...new Set(items.map((item) => item.featured_media).filter(Boolean))] as number[];
  const map = new Map<number, string>();
  if (!ids.length) return map;

  try {
    const media = await fetchWpJson(
      `/wp-json/wp/v2/media?include=${ids.join(",")}&per_page=${ids.length}&_fields=id,source_url`
    );
    if (Array.isArray(media)) {
      media.forEach((item: any) => {
        if (item?.id && item?.source_url) map.set(Number(item.id), String(item.source_url));
      });
    }
  } catch {
    /* Poster hanya pelengkap; gagal ambil poster tidak menggagalkan pencarian. */
  }

  return map;
}

function wpAnimeToCard(item: IWpAnimeItem, posters: Map<number, string>) {
  const slug = String(item.slug || "");
  const sourceUrl = String(item.link || `${baseUrl}/anime/${slug}/`);
  const genreList = genreListFromClasses(Array.isArray(item.class_list) ? item.class_list : []);

  return {
    title: decodeEntities(item.title?.rendered || slug.replace(/-/g, " ")),
    poster: item.featured_media ? posters.get(Number(item.featured_media)) || "" : "",
    type: "",
    score: "",
    status: "",
    animeId: slug,
    href: `/samehadaku/anime/${slug}`,
    samehadakuUrl: sourceUrl,
    genreList,
  };
}

async function searchSamehadakuRest(q: string, page: number) {
  const params = new URLSearchParams({
    search: q,
    page: String(page),
    per_page: String(SEARCH_PER_PAGE),
    _fields: "slug,link,title,featured_media,class_list",
  });
  // PATCH DEPLOY 26 Nov 2026: WP REST /wp/v2/anime di samehadaku.li mati
  // (rest_no_route 404) -> fetchWpJson melempar; tangkap supaya fallback
  // HTML v2 di bawah tetap jalan, bukan 404.
  let items: IWpAnimeItem[] = [];
  try {
    const rawItems = await fetchWpJson(`/wp-json/wp/v2/anime?${params.toString()}`);
    items = Array.isArray(rawItems) ? rawItems : [];

    /* WP REST kadang melewatkan judul yang slug-nya persis sama dengan
       kata kunci tanpa spasi (mis. "onepiece"). Coba slug langsung. */
    if (!items.length) {
      const slug = slugify(q);
      if (slug) {
        const bySlug = await fetchWpJson(
          `/wp-json/wp/v2/anime?slug=${encodeURIComponent(slug)}&_fields=slug,link,title,featured_media,class_list`
        );
        if (Array.isArray(bySlug)) items = bySlug;
      }
    }
  } catch {
    items = [];
  }

  const posters = await posterMap(items);
  const animeList = items.map((item) => wpAnimeToCard(item, posters));
  const hasNextPage = items.length === SEARCH_PER_PAGE;

  /* Fallback riset 2026-10-09: samehadaku.li memang tidak menyimpan
     beberapa judul (mis. "naruto"), tetapi mirror v1.samehadaku.si
     punya semuanya. Kalau WP REST kosong, coba HTML v2 (pola sama
     dengan parser batch native). Selector v2: .animepost langsung. */
  if (!animeList.length) {
    const v2Pathname = page > 1 ? `/page/${page}/?s=${encodeURIComponent(q)}` : `/?s=${encodeURIComponent(q)}`;
    const html = await getHTML(SAMEHADAKU_V2_URL, v2Pathname);
    const root = parse(html) as unknown as HTMLElement;
    const v2List = root
      .querySelectorAll(".animpost .animepost, .animepost")
      .map((card) => {
        const anchor = card.querySelector(".animposx a, a[href*='/anime/']");
        const sourceUrl = anchor?.getAttribute("href") || "";
        const animeId = slugFromRootUrl(sourceUrl);
        return {
          title:
            decodeEntities(textOf(card.querySelector(".animposx .data .title"))) ||
            decodeEntities(textOf(card.querySelector("h2"))) ||
            titleFromSlug(animeId),
          poster: realImageUrl(card.querySelector(".animposx .content-thumb img")) || realImageUrl(card.querySelector("img")),
          status: textOf(card.querySelector(".animposx .data .type")),
          type: textOf(card.querySelector(".animposx .content-thumb .type")),
          score: textOf(card.querySelector(".animposx .content-thumb .score")).replace("★", "").trim(),
          animeId,
          href: `/samehadaku/anime/${animeId}`,
          samehadakuUrl: sourceUrl,
          genreList: [],
        };
      })
      .filter((card) => card.animeId);
    if (v2List.length) {
      const hasNextV2 = root
        .querySelectorAll("a")
        .some((a) => (a.getAttribute("href") || "").includes(`/page/${page + 1}/`));
      return {
        animeList: v2List,
        pagination: makePagination(page, hasNextV2, hasNextV2 ? null : page),
      };
    }
  }

  return {
    animeList,
    pagination: makePagination(page, hasNextPage, hasNextPage ? null : page),
  };
}

function pageFromRequest(req: Request): number {
  return Math.max(1, Number.parseInt(String(req.query.page || "1"), 10) || 1);
}

function orderFromRequest(req: Request, fallback = "update"): string {
  const order = String(req.query.order || fallback).toLowerCase();
  return ["title", "titlereverse", "update", "latest", "popular", "rating"].includes(order) ? order : fallback;
}

async function getNativeArchive(kind: "ongoing" | "completed" | "popular" | "movies", req: Request) {
  const page = pageFromRequest(req);
  const order = orderFromRequest(req, kind === "popular" ? "popular" : "update");
  const params: Record<string, string> = { status: "", type: "", order, page: String(page) };

  if (kind === "ongoing") params.status = "Ongoing";
  if (kind === "completed") params.status = "Completed";
  if (kind === "movies") params.type = "Movie";
  if (kind === "popular") params.order = "popular";

  return fetchNativeArchive(archivePath(params), page);
}

async function getNativeGenres() {
  const html = await getHTML(baseUrl, "/anime/");
  const root = parse(html) as unknown as HTMLElement;
  const seen = new Map<string, ReturnType<typeof genreCardFromSlug>>();

  root.querySelectorAll('input[name="genre[]"]').forEach((input) => {
    const slug = String(input.getAttribute("value") || "").trim();
    if (slug) seen.set(slug, genreCardFromSlug(slug));
  });

  return { genreList: [...seen.values()] };
}

async function getNativeGenreAnimes(genreId: string, page: number) {
  const slug = slugify(genreId);
  const pathname = page > 1 ? `/genres/${slug}/page/${page}/` : `/genres/${slug}/`;
  const html = await getHTML(baseUrl, pathname);
  const root = parse(html) as unknown as HTMLElement;
  const animeList = parseArchiveCards(root);
  const hasNextPage = root
    .querySelectorAll("a")
    .some((a) => (a.getAttribute("href") || "").includes(`/genres/${slug}/page/${page + 1}/`));

  return { animeList, pagination: makePagination(page, hasNextPage) };
}

function parseSpe(root: HTMLElement): Record<string, string> {
  const info: Record<string, string> = {};
  root.querySelectorAll(".spe span").forEach((span) => {
    const key = textOf(span.querySelector("b")).replace(/:$/, "").trim();
    if (!key) return;
    info[key.toLowerCase()] = textOf(span).replace(new RegExp(`^${key}:?`, "i"), "").trim();
  });
  return info;
}

async function getNativeAnimeDetails(animeId: string) {
  const slug = slugify(animeId);
  const [wpItems, html] = await Promise.all([
    fetchWpJson(`/wp-json/wp/v2/anime?slug=${encodeURIComponent(slug)}`).catch(() => [] as IWpAnimeItem[]),
    getHTML(baseUrl, `/anime/${slug}/`).catch(() => ""),
  ]);
  const wpItem: IWpAnimeItem | undefined = Array.isArray(wpItems) ? wpItems[0] : undefined;
  /* Fallback mirror v1: .li sering tidak menyimpan halaman series
     (boruto-naruto-next-generations 404) — v2 punya datanya. */
  let activeRoot = parse(html) as unknown as HTMLElement;
  let mirror = "samehadaku.li";
  if (!html || !activeRoot.querySelectorAll(".spe span, .epl-num, a[href*='episode']").length) {
    try {
      const v2Html = await getHTMLV2(`/anime/${slug}/`);
      const v2Root = parse(v2Html) as unknown as HTMLElement;
      if (v2Root.querySelectorAll("a[href]").length) {
        activeRoot = v2Root;
        mirror = "v1.samehadaku.si";
      }
    } catch {
      /* tetap pakai halaman .li (mungkin kosong) */
    }
  }
  const root = activeRoot;
  const posters = wpItem ? await posterMap([wpItem]) : new Map<number, string>();
  const poster = (wpItem && posters.get(Number(wpItem.featured_media))) || realImageUrl(root.querySelector(".thumb img") || root.querySelector(".postbody img"));
  const info = parseSpe(root);
  const title = textOf(root.querySelector("h1.entry-title")) || decodeEntities(wpItem?.title?.rendered || "") || titleFromSlug(slug);
  const paragraphs = stripHtmlToParagraphs(wpItem?.content?.rendered || root.querySelector(".entry-content")?.outerHTML || "");
  /* Genre HANYA dari blok .genxed di detail ini. Menyapu semua
     a[href*="/genres/"] sehalaman ikut mengambil menu/filter genre
     (98 item ngawur). Dedupe per slug; label dari teks tautan. */
  const genreList: ReturnType<typeof genreCardFromSlug>[] = [];
  const seenGenreSlugs = new Set<string>();
  root.querySelectorAll('.genxed a[href*="/genres/"]').forEach((a) => {
    const href = a.getAttribute("href") || "";
    const genreSlug = href.split("/genres/")[1]?.split(/[/?#]/)[0]?.trim() || "";
    if (!genreSlug || seenGenreSlugs.has(genreSlug)) return;
    seenGenreSlugs.add(genreSlug);
    const card = genreCardFromSlug(genreSlug);
    const label = textOf(a);
    genreList.push(label ? { ...card, title: label } : card);
  });
  if (!genreList.length && wpItem) {
    for (const card of genreListFromClasses(wpItem.class_list || [])) {
      if (seenGenreSlugs.has(card.genreId)) continue;
      seenGenreSlugs.add(card.genreId);
      genreList.push(card);
    }
  }

  const episodeList = root
    .querySelectorAll(".epl-num")
    .map((numEl) => {
      const anchor = numEl.closest("a");
      const sourceUrl = anchor?.getAttribute("href") || "";
      const episodeId = slugFromRootUrl(sourceUrl);
      const item = numEl.closest("li");
      const titleNum = Number.parseInt(textOf(numEl), 10);
      return {
        title: Number.isFinite(titleNum) ? titleNum : null,
        episodeId,
        href: `/samehadaku/episode/${episodeId}`,
        samehadakuUrl: sourceUrl,
        releasedOn: textOf(item?.querySelector(".epl-date")),
      };
    })
    .filter((ep) => ep.episodeId)
    .sort((a, b) => Number(a.title || 0) - Number(b.title || 0));

  /* Fallback daftar episode di mirror v1: tema v2 tidak memakai .epl-num,
     episode-nya berupa tautan `<a href=".../<slug>-episode-<n>.../">N</a>`. */
  if (!episodeList.length) {
    const epPattern = /^(https?:\/\/[^/]+)?\/([a-z0-9-]+-episode-[\d.]+[^/]*)\/?$/i;
    const seenEps = new Set<string>();
    (root.querySelectorAll("a") as unknown as HTMLElement[]).forEach((a) => {
      const href = a.getAttribute("href") || "";
      const match = href.match(epPattern);
      if (!match) return;
      const episodeId = match[2]!;
      if (seenEps.has(episodeId)) return;
      const numText = textOf(a).match(/\d+(\.\d+)?/)?.[0] || episodeId.match(/-episode-([\d.]+)/i)?.[1] || "";
      const num = Number.parseFloat(numText);
      seenEps.add(episodeId);
      episodeList.push({
        title: Number.isFinite(num) ? num : null,
        episodeId,
        href: `/samehadaku/episode/${episodeId}`,
        samehadakuUrl: new URL(`/${episodeId}/`, mirror === "v1.samehadaku.si" ? SAMEHADAKU_V2_URL : baseUrl).toString(),
        releasedOn: "",
      });
    });
    episodeList.sort((a, b) => Number(a.title || 0) - Number(b.title || 0));
  }

  // Halaman detail sumber kadang telat memperbarui daftar episodenya,
  // padahal halaman episode terbaru sudah terbit. Lengkapi dengan menebak
  // nomor berikutnya dari pola slug episode terakhir (maks 3 nomor),
  // dan hanya terima bila halaman episodenya benar-benar ada.
  if (episodeList.length) {
    const numbered = episodeList.filter((ep) => typeof ep.title === "number" && ep.title > 0);
    if (numbered.length) {
      const lastEp = numbered[numbered.length - 1]!;
      const lastNum = Number(lastEp.title);
      for (let nextNum = lastNum + 1; nextNum <= lastNum + 3; nextNum += 1) {
        const candidateId = lastEp.episodeId.replace(
          new RegExp(`-episode-${lastNum}(-|$)`),
          `-episode-${nextNum}$1`,
        );
        if (candidateId === lastEp.episodeId) break;
        try {
          const epHtml = await getHTML(baseUrl, `/${candidateId}/`);
          if (!epHtml || !epHtml.includes(candidateId)) break;
          episodeList.push({
            title: nextNum,
            episodeId: candidateId,
            href: `/samehadaku/episode/${candidateId}`,
            samehadakuUrl: `${baseUrl}/${candidateId}/`,
            releasedOn: "",
          });
        } catch {
          break;
        }
      }
      episodeList.sort((a, b) => Number(a.title || 0) - Number(b.title || 0));
    }
  }

  const batchList = root
    .querySelectorAll('a[href*="/batch/"]')
    .map((a) => {
      const sourceUrl = a.getAttribute("href") || "";
      const batchId = slugFromRootUrl(sourceUrl);
      return {
        title: textOf(a),
        batchId,
        href: `/samehadaku/batch/${batchId}`,
        samehadakuUrl: sourceUrl,
      };
    })
    .filter((batch, idx, arr) => batch.batchId && arr.findIndex((x) => x.batchId === batch.batchId) === idx);

  const scoreValue = root.querySelector('meta[itemprop="ratingValue"]')?.getAttribute("content") || textOf(root.querySelector(".numscore"));
  const scoreUsers = root.querySelector('meta[itemprop="ratingCount"]')?.getAttribute("content") || "";
  const episodes = Number.parseInt(info.episodes || "", 10);

  return {
    title,
    poster,
    score: { value: scoreValue, users: scoreUsers },
    japanese: "",
    synonyms: textOf(root.querySelector(".alter")),
    english: "",
    status: info.status || "",
    type: info.type || "",
    source: "",
    duration: info.duration || "",
    episodes: Number.isFinite(episodes) ? episodes : null,
    season: info.season || "",
    studios: info.studio || "",
    producers: info.producer || "",
    aired: info.released || info["released on"] || "",
    trailer: root.querySelector("iframe")?.getAttribute("src") || "",
    synopsis: { paragraphs, connections: [] },
    genreList,
    batchList,
    episodeList,
  };
}

interface INativeBatchCard {
  title: string;
  poster: string;
  type: string;
  score: string;
  status: string;
  batchId: string;
  href: string;
  samehadakuUrl: string;
  genreList: ReturnType<typeof genreCardFromSlug>[];
}

function parseBatchCards(root: HTMLElement): INativeBatchCard[] {
  return root
    .querySelectorAll(".animepost")
    .map((card) => {
      const anchor = card.querySelector("a[href*='/batch/']");
      const sourceUrl = anchor?.getAttribute("href") || "";
      const batchId = slugFromRootUrl(sourceUrl);
      return {
        title: textOf(card.querySelector("h2")) || anchor?.getAttribute("title") || titleFromSlug(batchId),
        poster: realImageUrl(card.querySelector("img")),
        type: textOf(card.querySelector(".content-thumb .type")),
        score: textOf(card.querySelector(".score")).replace("★", "").trim(),
        status: textOf(card.querySelector(".data .type")),
        batchId,
        href: `/samehadaku/batch/${batchId}`,
        samehadakuUrl: sourceUrl,
        genreList: [],
      };
    })
    .filter((card) => card.batchId);
}

async function getNativeBatches(page: number) {
  const pathname = page > 1 ? `/daftar-batch/page/${page}/` : "/daftar-batch/";
  const html = await getHTML(SAMEHADAKU_V2_URL, pathname);
  const root = parse(html) as unknown as HTMLElement;
  const batchList = parseBatchCards(root);
  const hasNextPage = root
    .querySelectorAll("a")
    .some((a) => (a.getAttribute("href") || "").includes(`/daftar-batch/page/${page + 1}/`));

  return { batchList, pagination: makePagination(page, hasNextPage) };
}

function parseBatchDownloadFormats(root: HTMLElement) {
  const box = root.querySelector("#downloadb");
  if (!box) return [];

  const formats: { title: string; qualities: { title: string; urls: { title: string; url: string }[] }[] }[] = [];
  let current: (typeof formats)[number] | null = null;

  for (const child of box.childNodes as unknown as HTMLElement[]) {
    const tag = String(child.tagName || "").toUpperCase();
    if (tag === "P") {
      const title = textOf(child) || "Download";
      current = { title, qualities: [] };
      formats.push(current);
      continue;
    }
    if (tag !== "UL") continue;
    if (!current) {
      current = { title: "Download", qualities: [] };
      formats.push(current);
    }

    child.querySelectorAll("li").forEach((li) => {
      const quality = textOf(li.querySelector("strong")) || "Batch";
      const urls = li
        .querySelectorAll("a")
        .map((a) => ({ title: textOf(a), url: a.getAttribute("href") || "" }))
        .filter((link) => link.url);
      if (urls.length) current?.qualities.push({ title: quality, urls });
    });
  }

  return formats.filter((format) => format.qualities.length);
}

async function getNativeBatchDetails(batchId: string) {
  const slug = slugify(batchId);
  const html = await getHTML(SAMEHADAKU_V2_URL, `/batch/${slug}/`);
  const root = parse(html) as unknown as HTMLElement;
  const title = textOf(root.querySelector("h1.entry-title")) || titleFromSlug(slug);
  const poster = realImageUrl(root.querySelector(".thumb img") || root.querySelector(".infoanime img") || root.querySelector("article img"));
  const synopsisText = textOf(root.querySelector(".episodeinf .areainfo") || root.querySelector(".episodeinf"));
  const recommendedAnimeList = parseBatchCards(root)
    .filter((batch) => batch.batchId !== slug)
    .slice(0, 5)
    .map((batch) => ({
      title: batch.title,
      poster: batch.poster,
      animeId: batch.batchId,
      href: batch.href,
      samehadakuUrl: batch.samehadakuUrl,
    }));

  return {
    title,
    animeId: "",
    poster,
    japanese: "",
    synonyms: [],
    english: "",
    status: "",
    type: "Batch",
    source: "Samehadaku v1",
    score: "",
    duration: "",
    episodes: "",
    season: "",
    studios: [],
    producers: [],
    aired: "",
    releasedOn: textOf(root.querySelector(".time-post")),
    synopsis: { paragraphs: synopsisText ? [synopsisText] : [], connections: [] },
    genreList: [],
    downloadUrl: { formats: parseBatchDownloadFormats(root) },
    recommendedAnimeList,
  };
}

async function getNativeSchedule() {
  const html = await getHTML(SAMEHADAKU_V2_URL, "/jadwal/");
  const root = parse(html) as unknown as HTMLElement;
  const days = root
    .querySelectorAll("div[x-show]")
    .map((block) => {
      const show = block.getAttribute("x-show") || "";
      const daySlug = show.match(/activeDay\s*===\s*'([a-z]+)'/)?.[1] || "";
      if (!daySlug) return null;

      const animeList = block
        .querySelectorAll(".animepost")
        .map((card) => {
          const anchor = card.querySelector("a[href*='/anime/']");
          const sourceUrl = anchor?.getAttribute("href") || "";
          const animeId = slugFromAnimeUrl(sourceUrl);
          const title = textOf(card.querySelector("h2")) || anchor?.getAttribute("title") || titleFromSlug(animeId);
          const genres = textOf(card.querySelector(".data .type"));
          return {
            title,
            poster: realImageUrl(card.querySelector("img")),
            type: textOf(card.querySelector(".content-thumb .type")),
            score: textOf(card.querySelector(".score")).replace("★", "").trim(),
            estimation: textOf(card.querySelector(".ltseps")),
            animeId,
            href: `/samehadaku/anime/${animeId}`,
            samehadakuUrl: sourceUrl,
            genres,
          };
        })
        .filter((card) => card.animeId);

      return {
        day: daySlug.replace(/^./, (c) => c.toUpperCase()),
        animeList,
      };
    })
    .filter(Boolean);

  return { days };
}

const samehadakuController = {
  async getRoot(req: Request, res: Response, next: NextFunction) {
    const routes: IRouteData[] = [
      { method: "GET", path: "/samehadaku/home", description: "Halaman utama (native, arsip update terbaru)", pathParams: [], queryParams: [] },
      { method: "GET", path: "/samehadaku/anime", description: "Daftar anime (native, arsip)", pathParams: [], queryParams: [] },
      { method: "GET", path: "/samehadaku/ongoing", description: "Anime ongoing (native samehadaku.li)", pathParams: [], queryParams: [] },
      { method: "GET", path: "/samehadaku/completed", description: "Anime completed (native samehadaku.li)", pathParams: [], queryParams: [] },
      { method: "GET", path: "/samehadaku/popular", description: "Anime popular (native samehadaku.li)", pathParams: [], queryParams: [] },
      { method: "GET", path: "/samehadaku/movies", description: "Anime movie (native samehadaku.li)", pathParams: [], queryParams: [] },
      { method: "GET", path: "/samehadaku/genres", description: "Semua genre (native samehadaku.li)", pathParams: [], queryParams: [] },
      { method: "GET", path: "/samehadaku/genres/{genreId}", description: "Anime per genre (native samehadaku.li)", pathParams: [], queryParams: [] },
      { method: "GET", path: "/samehadaku/schedule", description: "Jadwal rilis (native v1.samehadaku.si)", pathParams: [], queryParams: [] },
      { method: "GET", path: "/samehadaku/search", description: "Pencarian (native samehadaku.li)", pathParams: [], queryParams: [] },
      { method: "GET", path: "/samehadaku/anime/{animeId}", description: "Detail anime (native samehadaku.li)", pathParams: [], queryParams: [] },
      { method: "GET", path: "/samehadaku/batch", description: "Daftar batch (native v1.samehadaku.si)", pathParams: [], queryParams: [] },
      { method: "GET", path: "/samehadaku/batch/{batchId}", description: "Detail batch + link unduhan (native v1.samehadaku.si)", pathParams: [], queryParams: [] },
      { method: "GET", path: "/samehadaku/episode/{episodeId}", description: "Detail episode (native samehadaku.li)", pathParams: [], queryParams: [] },
      { method: "GET", path: "/samehadaku/server/{serverId}", description: "URL embed satu server (native v1.samehadaku.si)", pathParams: [], queryParams: [] },
    ];

    res.json(
      setPayload(res, {
        message: "Status: OK (native, tanpa engine lokal)",
        data: { routes },
      })
    );
  },

  async homeNative(req: Request, res: Response, next: NextFunction) {
    try {
      const page = pageFromRequest(req);
      const { animeList, pagination } = await fetchNativeArchive(
        archivePath({ status: "", type: "", order: "update", page: String(page) }),
        page
      );
      res.json(setPayload(res, { data: { animeList }, pagination }));
    } catch (err) { next(err); }
  },

  async searchNative(req: Request, res: Response, next: NextFunction) {
    try {
      const q = String(req.query.q || req.query.search || "").trim();
      const page = Math.max(1, Number.parseInt(String(req.query.page || "1"), 10) || 1);

      if (!q) {
        res.status(400).json(setPayload(res, { message: "query q wajib diisi" }));
        return;
      }

      const { animeList, pagination } = await searchSamehadakuRest(q, page);
      res.json(setPayload(res, { data: { animeList }, pagination }));
    } catch (err) {
      next(err);
    }
  },

  async ongoingNative(req: Request, res: Response, next: NextFunction) {
    try {
      const { animeList, pagination } = await getNativeArchive("ongoing", req);
      res.json(setPayload(res, { data: { animeList }, pagination }));
    } catch (err) {
      next(err);
    }
  },

  async completedNative(req: Request, res: Response, next: NextFunction) {
    try {
      const { animeList, pagination } = await getNativeArchive("completed", req);
      res.json(setPayload(res, { data: { animeList }, pagination }));
    } catch (err) {
      next(err);
    }
  },

  async popularNative(req: Request, res: Response, next: NextFunction) {
    try {
      const { animeList, pagination } = await getNativeArchive("popular", req);
      res.json(setPayload(res, { data: { animeList }, pagination }));
    } catch (err) {
      next(err);
    }
  },

  async moviesNative(req: Request, res: Response, next: NextFunction) {
    try {
      const { animeList, pagination } = await getNativeArchive("movies", req);
      res.json(setPayload(res, { data: { animeList }, pagination }));
    } catch (err) {
      next(err);
    }
  },

  async genresNative(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await getNativeGenres();
      res.json(setPayload(res, { data }));
    } catch (err) {
      next(err);
    }
  },

  async genreAnimesNative(req: Request, res: Response, next: NextFunction) {
    try {
      const { animeList, pagination } = await getNativeGenreAnimes(String(req.params.genreId || ""), pageFromRequest(req));
      res.json(setPayload(res, { data: { animeList }, pagination }));
    } catch (err) {
      next(err);
    }
  },

  async animeDetailsNative(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await getNativeAnimeDetails(String(req.params.animeId || ""));
      res.json(setPayload(res, { data }));
    } catch (err) {
      next(err);
    }
  },

  async scheduleNative(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await getNativeSchedule();
      res.json(setPayload(res, { data }));
    } catch (err) {
      next(err);
    }
  },

  async batchesNative(req: Request, res: Response, next: NextFunction) {
    try {
      const { batchList, pagination } = await getNativeBatches(pageFromRequest(req));
      res.json(setPayload(res, { data: { batchList }, pagination }));
    } catch (err) {
      next(err);
    }
  },

  async batchDetailsNative(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await getNativeBatchDetails(String(req.params.batchId || ""));
      res.json(setPayload(res, { data }));
    } catch (err) {
      next(err);
    }
  },

  /* Detail episode native (riset Hermes 2026-10-09):
     Tema v2 samehadaku.li menyajikan 1 iframe default (#pembed .player-embed)
     dan navigasi prev/next (.naveps). Daftar server eksternal kini dimuat
     via ajax tema (tsMedia) sehingga tidak lagi ada di HTML statis —
     server hanya dilaporkan bila benar-benar ada di markup. */
  async episodeNative(req: Request, res: Response, next: NextFunction) {
    try {
      const episodeId = String(req.params.episodeId || "").trim();
      if (!episodeId) {
        res.status(400).json(setPayload(res, { message: "episodeId wajib diisi" }));
        return;
      }

      const pathname = `/${episodeId}/`;
      let html = "";
      let activeBase = baseUrl;
      try {
        html = await getHTML(baseUrl, pathname);
      } catch {
        html = "";
      }

      /* Fallback mirror v1: episode banyak judul tidak ada di .li (boruto
         dst) dan hanya ada di v2. Kalau .li gagal, coba v2 langsung. */
      if (!html) {
        html = await getHTMLV2(pathname);
        activeBase = SAMEHADAKU_V2_URL;
      }
      const root = parseEpisodeHtml(html);
      let mirrorNote = activeBase === SAMEHADAKU_V2_URL ? "mirror v1.samehadaku.si" : "native samehadaku.li";

      const title = textOf(root.querySelector("h1.entry-title") || root.querySelector(".title h1") || root.querySelector("title"));

      const nav = {
        all: root.querySelector('.naveps .nvsc a')?.getAttribute("href") || "",
        next: root.querySelector('a[rel="next"]')?.getAttribute("href") || "",
        prev: root.querySelector('a[rel="prev"]')?.getAttribute("href") || "",
      };

      /* LiteSpeed menaruh URL embed asli di data-litespeed-src dan
         menyisakan src="about:blank"; jangan laporkan placeholder itu
         sebagai embed. Iframe post lama ditutup </IFRAME> kapital —
         sudah dinormalisasi parseEpisodeHtml, regex #pembed jadi cadangan. */
      let embedList = root
        .querySelectorAll("#pembed iframe, .player-embed iframe")
        .map((f) => f.getAttribute("data-litespeed-src") || f.getAttribute("data-src") || f.getAttribute("src") || "")
        .map((url) => url.trim())
        .filter((url) => url && url !== "about:blank");
      if (!embedList.length) embedList = regexPembedEmbeds(html);
      const defaultFromPage = parseV2DefaultEmbed(root);
      if (defaultFromPage && !embedList.includes(defaultFromPage)) embedList.unshift(defaultFromPage);

      let serverList = root
        .querySelectorAll(".serverlist li a, .servers li a, .server-option a")
        .map((a) => ({
          label: textOf(a),
          url: a.getAttribute("href") || "",
        }))
        .filter((s) => s.url);

      const mergeServers = (servers: { label: string; url: string }[]) => {
        for (const server of servers) {
          if (!serverList.some((s) => s.url === server.url)) serverList.push(server);
          if (!embedList.includes(server.url)) embedList.push(server.url);
        }
      };

      /* Dropdown mirror post lama (select.mirror, value base64 iframe). */
      mergeServers(parseMirrorServers(root));

      /* Fallback server mirror v1: tema v2 memuat server sebagai tombol
         [data-embed] (markup iframe ter-escape) tanpa tautan biasa.
         Dipakai juga untuk MEMPERKAYA episode .li yang cuma punya embed
         default tanpa daftar server (v2 biasanya punya server lebih banyak). */
      const v2Servers = parseV2Servers(root);
      mergeServers(v2Servers);
      if (!v2Servers.length && activeBase !== SAMEHADAKU_V2_URL && serverList.length <= 2) {
        /* v2 memakai slug alias: banyak episode .li berakhiran
           "-subtitle-indonesia", di v2 akhiran itu dibuang. */
        const v2Paths = [pathname];
        const alias = pathname.replace(/-subtitle-indonesia(?=\/|$)/i, "");
        if (alias !== pathname) v2Paths.push(alias);
        for (const v2Path of v2Paths) {
          try {
            const v2Html = await getHTMLV2(v2Path);
            const v2Root = parseEpisodeHtml(v2Html);
            const v2Extra = [...parseV2Servers(v2Root), ...parseMirrorServers(v2Root)];
            if (!embedList.length) {
              for (const url of regexPembedEmbeds(v2Html)) {
                if (!embedList.includes(url)) embedList.push(url);
              }
            }
            mergeServers(v2Extra);
            if (v2Extra.length) {
              mirrorNote = "samehadaku.li + server mirror v1.samehadaku.si";
              break;
            }
          } catch {
            /* coba path alias berikutnya */
          }
        }
        /* Alias slug gagal (judul season beda nama di v1): cari
           episode-nya di v1 lewat pencarian judul + nomor episode. */
        if (serverList.length < 3) {
          const searched = await fetchV1ServersBySearch(episodeId, title).catch(() => []);
          if (searched.length) {
            mergeServers(searched);
            mirrorNote = "samehadaku.li + server mirror v1.samehadaku.si";
          }
        }
      }

      /* Urutan final: blogspot/blogger > filedon > lain; sametv.online
         dibuang (403 + XFO SAMEORIGIN, tak bisa di-iframe). */
      serverList = sortServers(serverList);
      embedList = sortEmbedUrls(embedList);

      /* Validasi embed host rawan (blogger/filedon/bioskop/turbovid):
         serverList terisi bukan bukti bisa diputar — token blogger
         mati, filedon 404, bioskop/turbovid koneksi ditutup pernah
         lolos sebagai "server" (2026-12-19). Host non-rawan tidak
         divonis dari egress server. Bila semua embed terbukti mati,
         cari server alternatif di Anoboy/Otakudesu/Animekiid/Oploverz
         (paralel, ter-cache) dan taruh yang hidup di depan supaya
         defaultEmbed langsung bisa diputar. Episode sehat hanya
         kena validasi paralel timeout pendek, tanpa fallback. */
      let fallbackNote = "";
      const allEmbedUrls = [...new Set([...embedList, ...serverList.map((s) => s.url)])];
      {
        let statuses = await validateEmbeds(allEmbedUrls);
        let anyAlive = allEmbedUrls.some((url) => statuses.get(url) === "alive");
        if (!anyAlive) {
          /* Semua embed .li mati: v1.samehadaku.si wajib dicoba dulu
             (server data-embed-nya sering hidup) sebelum sumber lain. */
          const v1Servers = await fetchV1ServersBySearch(episodeId, title).catch(() => []);
          const fresh = v1Servers.filter((s) => !allEmbedUrls.includes(s.url));
          if (fresh.length) {
            mergeServers(fresh);
            serverList = sortServers(serverList);
            embedList = sortEmbedUrls(embedList);
            const freshStatuses = await validateEmbeds(fresh.map((s) => s.url));
            statuses = new Map([...statuses, ...freshStatuses]);
            anyAlive = fresh.some((s) => statuses.get(s.url) === "alive");
            if (anyAlive) fallbackNote = " + server mirror v1.samehadaku.si (embed .li terdeteksi mati)";
          }
        }
        if (!anyAlive) {
          const fallback = await findFallbackServers(
            episodeId,
            title,
            new Set(allEmbedUrls),
          ).catch(() => []);
          if (fallback.length) {
            serverList = [...fallback.filter((f) => /^https?:\/\//i.test(f.url) && !isBlockedEmbedHost(f.url)).map((f) => ({ ...f, label: f.label.replace(/<[^>]*>?/g, "").trim() || "Server" })), ...serverList];
            embedList = [...fallback.map((s) => s.url).filter((u) => /^https?:\/\//i.test(u) && !isBlockedEmbedHost(u)), ...embedList];
            const sources = [...new Set(fallback.map((s) => s.label.split(" • ")[0]))];
            fallbackNote = ` + fallback ${sources.join(", ")} (embed Samehadaku terdeteksi mati)`;
          } else {
            fallbackNote = allEmbedUrls.length
              ? "; embed terdeteksi mati, fallback sumber lain tidak menemukan server hidup"
              : "";
          }
        }
        /* Urutan akhir: alive > unknown > dead; server terbukti mati
           dibuang bila ada alternatif (jangan tampilkan embed mati). */
        {
          const rank = (url: string) =>
            statuses.get(url) === "alive" ? 0 : statuses.get(url) === "dead" ? 2 : 1;
          serverList = [...serverList].sort((a, b) => rank(a.url) - rank(b.url));
          embedList = [...embedList].sort((a, b) => rank(a) - rank(b));
          if (serverList.some((srv) => rank(srv.url) < 2))
            serverList = serverList.filter((srv) => rank(srv.url) < 2);
          if (embedList.some((url) => rank(url) < 2))
            embedList = embedList.filter((url) => rank(url) < 2);
        }
      }
      const iframeEl = embedList[0] || "";

      const speReleased = parseSpe(root)["released on"] || "";
      const episodeDate = (root.querySelector(".headlist")?.text || "").match(/Eps\s+\d+\s*-\s*([A-Za-z]+\s+\d{1,2},\s+\d{4})/)?.[1] || "";
      const releasedOn = textOf(root.querySelector(".epxdate, .released, .lftinfo span em")) || episodeDate || speReleased;

      res.json(
        setPayload(res, {
          data: {
            episodeId,
            title,
            href: `/samehadaku/episode/${episodeId}`,
            samehadakuUrl: new URL(pathname, activeBase).toString(),
            releasedOn,
            embedList,
            defaultEmbed: iframeEl,
            serverList,
            navigation: nav,
            note: embedList.length || serverList.length
              ? `Sumber ${mirrorNote}${fallbackNote}`
              : "Server eksternal tidak tersedia di HTML statis (dimuat via ajax tema)",
          },
        })
      );
    } catch (err) {
      next(err);
    }
  },

  /* URL embed satu server, native v2 (patch parser v2, 3 Des 2026):
     Bila tidak ketemu, balas 404 jujur (tanpa engine lokal). */
  async serverNative(req: Request, res: Response, next: NextFunction) {
    try {
      const serverId = String(req.params.serverId || "").trim();
      if (!serverId) {
        res.status(400).json(setPayload(res, { message: "serverId wajib diisi" }));
        return;
      }

      let found: { label: string; url: string } | null = null;
      try {
        found = await getNativeServerUrl(serverId);
      } catch {
        found = null;
      }

      if (found) {
        res.json(
          setPayload(res, {
            data: {
              url: found.url,
              label: found.label,
              serverId,
              source: "v1.samehadaku.si",
            },
          })
        );
        return;
      }

      res.status(404).json(setPayload(res, { message: "Server tidak ditemukan" }));
    } catch (err) {
      next(err);
    }
  },

};

export default samehadakuController;
