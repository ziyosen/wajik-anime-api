import { parse } from "node-html-parser";
import samehadakuConfig from "../configs/samehadaku.config.js";
import setPayload from "../helpers/setPayload.js";
import getHTML, { userAgent } from "../helpers/getHTML.js";
const { baseUrl, apiBaseUrl } = samehadakuConfig;
const SAMEHADAKU_V2_URL = "https://v2.samehadaku.how";
/* Fallback mirror v2 (riset Hermes 1 Des 2026):
   samehadaku.li TIDAK menyimpan halaman series untuk banyak judul
   (mis. boruto-naruto-next-generations 404 di .li) dan beberapa episode
   hanya ada di mirror v2 — sedangkan v2.samehadaku.how punya semuanya.
   Detail anime & episode di .li yang kosong/404 dicoba ulang di v2. */
async function getHTMLV2(pathname, ref) {
    return getHTML(SAMEHADAKU_V2_URL, pathname, ref);
}
function unescapeEmbedAttr(value = "") {
    return value
        .replace(/&quot;/g, '"')
        .replace(/&#039;|&apos;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&");
}
/* Server v2: tombolnya memakai atribut data-embed berisi markup iframe
   ter-escape + label di <span> dalam elemen yang sama. */
function parseV2Servers(root) {
    const seen = new Set();
    return root.querySelectorAll("[data-embed]")
        .map((el) => {
        const label = textOf(el.querySelector("span")) || "Server";
        const embedHtml = unescapeEmbedAttr(el.getAttribute("data-embed") || "");
        const src = embedHtml.match(/src="([^"]+)"/)?.[1] || "";
        return { label, url: src.trim() };
    })
        .filter((server) => server.url && !seen.has(server.url) && seen.add(server.url));
}
function parseV2DefaultEmbed(root) {
    const iframe = root.querySelector("#pembed iframe, .player-embed iframe");
    const url = iframe?.getAttribute("src") || "";
    return url && url !== "about:blank" ? url : "";
}
/* Dekode serverId engine (riset 3 Des 2026):
   serverId = enrawr(`${post}-${nume}-${type}`) — Caesar shift +5 pada
   [A-Za-z0-9] (karakter lain lolos apa adanya), replikasi persis dari
   enrawr/derawr di bellonime-api (src/scrapers/AnimeScraper.ts). */
function derawrServerId(serverId) {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const shift = 5;
    let decoded = "";
    for (const char of serverId) {
        const index = chars.indexOf(char);
        decoded += index !== -1 ? chars[(index - shift + chars.length) % chars.length] : char;
    }
    const [post = "", nume = "", type = ""] = decoded.split("-");
    if (!/^\d+$/.test(post) || !nume || !type)
        return null;
    return { post, nume, type };
}
/* Cari URL embed satu server di halaman episode v2 dari triple
   (post, nume, type): tombol .east_player_option membawa ketiga atribut
   itu PLUS data-embed berisi iframe final — tanpa admin-ajax.php.
   Cocok persis dulu (post+nume+type), lalu longgar ke post+nume. */
function findV2ServerEmbed(root, triple) {
    const buttons = root.querySelectorAll("[data-embed]");
    const pick = (strict) => {
        for (const el of buttons) {
            const post = el.getAttribute("data-post") || "";
            const nume = el.getAttribute("data-nume") || "";
            const type = el.getAttribute("data-type") || "";
            if (post !== triple.post || nume !== triple.nume)
                continue;
            if (strict && type !== triple.type)
                continue;
            const embedHtml = unescapeEmbedAttr(el.getAttribute("data-embed") || "");
            const src = embedHtml.match(/src="([^"]+)"/)?.[1] || "";
            if (!src.trim())
                continue;
            return { label: textOf(el.querySelector("span")) || "Server", url: src.trim() };
        }
        return null;
    };
    return pick(true) || pick(false);
}
/* Ambil URL embed server lewat mirror v2 (tanpa admin-ajax):
   halaman episode dicari lewat shortlink WordPress `/?p=<post>` — WP
   me-redirect ke permalink episode (terverifikasi live 3 Des 2026:
   ?p=55722 -> .../kikansha-no-mahou-wa-tokubetsu-desu-season-2-episode-9/).
   Kembalikan null bila halaman/server tidak ketemu supaya pemanggil
   bisa jatuh ke jalur lama (proxy engine). */
async function getNativeServerUrl(serverId) {
    if (/^https?:\/\//.test(serverId))
        return { label: "Server", url: serverId };
    const triple = derawrServerId(serverId);
    if (!triple)
        return null;
    const html = await getHTMLV2(`/?p=${triple.post}`);
    const root = parse(html);
    return findV2ServerEmbed(root, triple);
}
/* Samehadaku di wajik (riset 2026-10-08):
   Parser Samehadaku yang terbukti jalan ada di bellonime-api-backup
   (fetch ala browser + parser Cheerio lengkap), sedangkan parser
   Samehadaku bawaan wajik masih kosong. Supaya UI bellonime-same bisa
   langsung menampung dari wajik, route /samehadaku/* diteruskan ke
   engine bellonime (SAMEHADAKU_API_BASE_URL, default service internal
   127.0.0.1:3002). Balasan diteruskan apa adanya — bentuk datanya sama
   persis dengan yang UI harapkan. Port native parser ke wajik adalah
   langkah riset berikutnya, bukan sekarang. */
async function readRawBody(req) {
    if (req.method === "GET" || req.method === "HEAD")
        return undefined;
    const chunks = [];
    for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return chunks.length ? Buffer.concat(chunks) : undefined;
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
function decodeEntities(text = "") {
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
function slugify(text) {
    return text
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}
function titleFromSlug(slug) {
    return decodeEntities(slug.replace(/-/g, " ")).replace(/\b\w/g, (c) => c.toUpperCase());
}
function genreCardFromSlug(genreSlug) {
    return {
        title: titleFromSlug(genreSlug),
        genreId: genreSlug,
        href: `/samehadaku/genres/${genreSlug}`,
        samehadakuUrl: `${baseUrl}/genres/${genreSlug}/`,
    };
}
function genreListFromClasses(classes = []) {
    return classes
        .filter((cls) => cls.startsWith("genres-"))
        .map((cls) => cls.replace(/^genres-/, ""))
        .filter(Boolean)
        .map(genreCardFromSlug);
}
function makePagination(page, hasNextPage, totalPages = null) {
    return {
        currentPage: page,
        prevPage: page > 1 ? page - 1 : null,
        hasPrevPage: page > 1,
        nextPage: hasNextPage ? page + 1 : null,
        hasNextPage,
        totalPages,
    };
}
function textOf(el) {
    return decodeEntities(el?.text || "");
}
function realImageUrl(img) {
    if (!img)
        return "";
    const dataSrc = img.getAttribute("data-src") || "";
    if (dataSrc.startsWith("http"))
        return dataSrc;
    const src = img.getAttribute("src") || "";
    return src.startsWith("http") ? src : "";
}
function slugFromAnimeUrl(url = "") {
    try {
        const parts = new URL(url, baseUrl).pathname.split("/").filter(Boolean);
        const idx = parts.indexOf("anime");
        return idx >= 0 ? parts[idx + 1] || "" : parts[parts.length - 1] || "";
    }
    catch {
        return "";
    }
}
function slugFromRootUrl(url = "") {
    try {
        const parts = new URL(url, baseUrl).pathname.split("/").filter(Boolean);
        return parts[parts.length - 1] || "";
    }
    catch {
        return "";
    }
}
function parseArchiveCards(root) {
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
async function fetchNativeArchive(pathname, page) {
    const html = await getHTML(baseUrl, pathname);
    const root = parse(html);
    const animeList = parseArchiveCards(root);
    const hasNextPage = root
        .querySelectorAll("a")
        .some((a) => (a.getAttribute("href") || "").includes(`page=${page + 1}`));
    return { animeList, pagination: makePagination(page, hasNextPage) };
}
function archivePath(params) {
    const search = new URLSearchParams(params);
    return `/anime/?${search.toString()}`;
}
function stripHtmlToParagraphs(html = "") {
    const root = parse(html || "");
    const paragraphs = root
        .querySelectorAll("p")
        .map((p) => textOf(p))
        .filter(Boolean);
    if (paragraphs.length)
        return paragraphs;
    const text = textOf(root);
    return text ? [text] : [];
}
async function fetchWpJson(pathname) {
    const url = new URL(pathname, baseUrl);
    /* REST adalah API JSON publik; coba fetch biasa dulu (cepat), dan
       hanya jatuh ke pengambil ala browser bila diblokir/gagal. */
    try {
        const response = await fetch(url, {
            headers: { Accept: "application/json", "User-Agent": userAgent },
            signal: AbortSignal.timeout(20_000),
        });
        const text = await response.text();
        if (!response.ok)
            throw new Error(`REST menjawab ${response.status}`);
        return JSON.parse(text);
    }
    catch {
        const raw = await getHTML(baseUrl, pathname);
        return JSON.parse(raw);
    }
}
async function posterMap(items) {
    const ids = [...new Set(items.map((item) => item.featured_media).filter(Boolean))];
    const map = new Map();
    if (!ids.length)
        return map;
    try {
        const media = await fetchWpJson(`/wp-json/wp/v2/media?include=${ids.join(",")}&per_page=${ids.length}&_fields=id,source_url`);
        if (Array.isArray(media)) {
            media.forEach((item) => {
                if (item?.id && item?.source_url)
                    map.set(Number(item.id), String(item.source_url));
            });
        }
    }
    catch {
        /* Poster hanya pelengkap; gagal ambil poster tidak menggagalkan pencarian. */
    }
    return map;
}
function wpAnimeToCard(item, posters) {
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
async function searchSamehadakuRest(q, page) {
    const params = new URLSearchParams({
        search: q,
        page: String(page),
        per_page: String(SEARCH_PER_PAGE),
        _fields: "slug,link,title,featured_media,class_list",
    });
    // PATCH DEPLOY 26 Nov 2026: WP REST /wp/v2/anime di samehadaku.li mati
    // (rest_no_route 404) -> fetchWpJson melempar; tangkap supaya fallback
    // HTML v2 di bawah tetap jalan, bukan 404.
    let items = [];
    try {
        const rawItems = await fetchWpJson(`/wp-json/wp/v2/anime?${params.toString()}`);
        items = Array.isArray(rawItems) ? rawItems : [];
        /* WP REST kadang melewatkan judul yang slug-nya persis sama dengan
           kata kunci tanpa spasi (mis. "onepiece"). Coba slug langsung. */
        if (!items.length) {
            const slug = slugify(q);
            if (slug) {
                const bySlug = await fetchWpJson(`/wp-json/wp/v2/anime?slug=${encodeURIComponent(slug)}&_fields=slug,link,title,featured_media,class_list`);
                if (Array.isArray(bySlug))
                    items = bySlug;
            }
        }
    }
    catch {
        items = [];
    }
    const posters = await posterMap(items);
    const animeList = items.map((item) => wpAnimeToCard(item, posters));
    const hasNextPage = items.length === SEARCH_PER_PAGE;
    /* Fallback riset 2026-10-09: samehadaku.li memang tidak menyimpan
       beberapa judul (mis. "naruto"), tetapi mirror v2.samehadaku.how
       punya semuanya. Kalau WP REST kosong, coba HTML v2 (pola sama
       dengan parser batch native). Selector v2: .animepost langsung. */
    if (!animeList.length) {
        const v2Pathname = page > 1 ? `/page/${page}/?s=${encodeURIComponent(q)}` : `/?s=${encodeURIComponent(q)}`;
        const html = await getHTML(SAMEHADAKU_V2_URL, v2Pathname);
        const root = parse(html);
        const v2List = root
            .querySelectorAll(".animpost .animepost, .animepost")
            .map((card) => {
            const anchor = card.querySelector(".animposx a, a[href*='/anime/']");
            const sourceUrl = anchor?.getAttribute("href") || "";
            const animeId = slugFromRootUrl(sourceUrl);
            return {
                title: decodeEntities(textOf(card.querySelector(".animposx .data .title"))) ||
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
function pageFromRequest(req) {
    return Math.max(1, Number.parseInt(String(req.query.page || "1"), 10) || 1);
}
function orderFromRequest(req, fallback = "update") {
    const order = String(req.query.order || fallback).toLowerCase();
    return ["title", "titlereverse", "update", "latest", "popular", "rating"].includes(order) ? order : fallback;
}
async function getNativeArchive(kind, req) {
    const page = pageFromRequest(req);
    const order = orderFromRequest(req, kind === "popular" ? "popular" : "update");
    const params = { status: "", type: "", order, page: String(page) };
    if (kind === "ongoing")
        params.status = "Ongoing";
    if (kind === "completed")
        params.status = "Completed";
    if (kind === "movies")
        params.type = "Movie";
    if (kind === "popular")
        params.order = "popular";
    return fetchNativeArchive(archivePath(params), page);
}
async function getNativeGenres() {
    const html = await getHTML(baseUrl, "/anime/");
    const root = parse(html);
    const seen = new Map();
    root.querySelectorAll('input[name="genre[]"]').forEach((input) => {
        const slug = String(input.getAttribute("value") || "").trim();
        if (slug)
            seen.set(slug, genreCardFromSlug(slug));
    });
    return { genreList: [...seen.values()] };
}
async function getNativeGenreAnimes(genreId, page) {
    const slug = slugify(genreId);
    const pathname = page > 1 ? `/genres/${slug}/page/${page}/` : `/genres/${slug}/`;
    const html = await getHTML(baseUrl, pathname);
    const root = parse(html);
    const animeList = parseArchiveCards(root);
    const hasNextPage = root
        .querySelectorAll("a")
        .some((a) => (a.getAttribute("href") || "").includes(`/genres/${slug}/page/${page + 1}/`));
    return { animeList, pagination: makePagination(page, hasNextPage) };
}
function parseSpe(root) {
    const info = {};
    root.querySelectorAll(".spe span").forEach((span) => {
        const key = textOf(span.querySelector("b")).replace(/:$/, "").trim();
        if (!key)
            return;
        info[key.toLowerCase()] = textOf(span).replace(new RegExp(`^${key}:?`, "i"), "").trim();
    });
    return info;
}
async function getNativeAnimeDetails(animeId) {
    const slug = slugify(animeId);
    const [wpItems, html] = await Promise.all([
        fetchWpJson(`/wp-json/wp/v2/anime?slug=${encodeURIComponent(slug)}`).catch(() => []),
        getHTML(baseUrl, `/anime/${slug}/`).catch(() => ""),
    ]);
    const wpItem = Array.isArray(wpItems) ? wpItems[0] : undefined;
    /* Fallback mirror v2: .li sering tidak menyimpan halaman series
       (boruto-naruto-next-generations 404) — v2 punya datanya. */
    let activeRoot = parse(html);
    let mirror = "samehadaku.li";
    if (!html || !activeRoot.querySelectorAll(".spe span, .epl-num, a[href*='episode']").length) {
        try {
            const v2Html = await getHTMLV2(`/anime/${slug}/`);
            const v2Root = parse(v2Html);
            if (v2Root.querySelectorAll("a[href]").length) {
                activeRoot = v2Root;
                mirror = "v2.samehadaku.how";
            }
        }
        catch {
            /* tetap pakai halaman .li (mungkin kosong) */
        }
    }
    const root = activeRoot;
    const posters = wpItem ? await posterMap([wpItem]) : new Map();
    const poster = (wpItem && posters.get(Number(wpItem.featured_media))) || realImageUrl(root.querySelector(".thumb img") || root.querySelector(".postbody img"));
    const info = parseSpe(root);
    const title = textOf(root.querySelector("h1.entry-title")) || decodeEntities(wpItem?.title?.rendered || "") || titleFromSlug(slug);
    const paragraphs = stripHtmlToParagraphs(wpItem?.content?.rendered || root.querySelector(".entry-content")?.outerHTML || "");
    const genreList = wpItem ? genreListFromClasses(wpItem.class_list || []) : [];
    if (!genreList.length) {
        root.querySelectorAll('a[href*="/genres/"]').forEach((a) => {
            const href = a.getAttribute("href") || "";
            const genreSlug = href.split("/genres/")[1]?.replace(/\/$/, "");
            if (genreSlug)
                genreList.push(genreCardFromSlug(genreSlug));
        });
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
    /* Fallback daftar episode di mirror v2: tema v2 tidak memakai .epl-num,
       episode-nya berupa tautan `<a href=".../<slug>-episode-<n>.../">N</a>`. */
    if (!episodeList.length) {
        const epPattern = /^(https?:\/\/[^/]+)?\/([a-z0-9-]+-episode-[\d.]+[^/]*)\/?$/i;
        const seenEps = new Set();
        root.querySelectorAll("a").forEach((a) => {
            const href = a.getAttribute("href") || "";
            const match = href.match(epPattern);
            if (!match)
                return;
            const episodeId = match[2];
            if (seenEps.has(episodeId))
                return;
            const numText = textOf(a).match(/\d+(\.\d+)?/)?.[0] || episodeId.match(/-episode-([\d.]+)/i)?.[1] || "";
            const num = Number.parseFloat(numText);
            seenEps.add(episodeId);
            episodeList.push({
                title: Number.isFinite(num) ? num : null,
                episodeId,
                href: `/samehadaku/episode/${episodeId}`,
                samehadakuUrl: new URL(`/${episodeId}/`, mirror === "v2.samehadaku.how" ? SAMEHADAKU_V2_URL : baseUrl).toString(),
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
            const lastEp = numbered[numbered.length - 1];
            const lastNum = Number(lastEp.title);
            for (let nextNum = lastNum + 1; nextNum <= lastNum + 3; nextNum += 1) {
                const candidateId = lastEp.episodeId.replace(new RegExp(`-episode-${lastNum}(-|$)`), `-episode-${nextNum}$1`);
                if (candidateId === lastEp.episodeId)
                    break;
                try {
                    const epHtml = await getHTML(baseUrl, `/${candidateId}/`);
                    if (!epHtml || !epHtml.includes(candidateId))
                        break;
                    episodeList.push({
                        title: nextNum,
                        episodeId: candidateId,
                        href: `/samehadaku/episode/${candidateId}`,
                        samehadakuUrl: `${baseUrl}/${candidateId}/`,
                        releasedOn: "",
                    });
                }
                catch {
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
function parseBatchCards(root) {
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
async function getNativeBatches(page) {
    const pathname = page > 1 ? `/daftar-batch/page/${page}/` : "/daftar-batch/";
    const html = await getHTML(SAMEHADAKU_V2_URL, pathname);
    const root = parse(html);
    const batchList = parseBatchCards(root);
    const hasNextPage = root
        .querySelectorAll("a")
        .some((a) => (a.getAttribute("href") || "").includes(`/daftar-batch/page/${page + 1}/`));
    return { batchList, pagination: makePagination(page, hasNextPage) };
}
function parseBatchDownloadFormats(root) {
    const box = root.querySelector("#downloadb");
    if (!box)
        return [];
    const formats = [];
    let current = null;
    for (const child of box.childNodes) {
        const tag = String(child.tagName || "").toUpperCase();
        if (tag === "P") {
            const title = textOf(child) || "Download";
            current = { title, qualities: [] };
            formats.push(current);
            continue;
        }
        if (tag !== "UL")
            continue;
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
            if (urls.length)
                current?.qualities.push({ title: quality, urls });
        });
    }
    return formats.filter((format) => format.qualities.length);
}
async function getNativeBatchDetails(batchId) {
    const slug = slugify(batchId);
    const html = await getHTML(SAMEHADAKU_V2_URL, `/batch/${slug}/`);
    const root = parse(html);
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
        source: "Samehadaku v2",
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
    const root = parse(html);
    const days = root
        .querySelectorAll("div[x-show]")
        .map((block) => {
        const show = block.getAttribute("x-show") || "";
        const daySlug = show.match(/activeDay\s*===\s*'([a-z]+)'/)?.[1] || "";
        if (!daySlug)
            return null;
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
    async getRoot(req, res, next) {
        const routes = [
            { method: "GET", path: "/samehadaku/home", description: "Halaman utama (engine bellonime)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/samehadaku/anime", description: "Daftar semua anime (engine bellonime)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/samehadaku/ongoing", description: "Anime ongoing (native samehadaku.li)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/samehadaku/completed", description: "Anime completed (native samehadaku.li)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/samehadaku/popular", description: "Anime popular (native samehadaku.li)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/samehadaku/movies", description: "Anime movie (native samehadaku.li)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/samehadaku/genres", description: "Semua genre (native samehadaku.li)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/samehadaku/genres/{genreId}", description: "Anime per genre (native samehadaku.li)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/samehadaku/schedule", description: "Jadwal rilis (native v2.samehadaku.how)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/samehadaku/search", description: "Pencarian (native samehadaku.li)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/samehadaku/anime/{animeId}", description: "Detail anime (native samehadaku.li)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/samehadaku/batch", description: "Daftar batch (native v2.samehadaku.how)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/samehadaku/batch/{batchId}", description: "Detail batch + link unduhan (native v2.samehadaku.how)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/samehadaku/episode/{episodeId}", description: "Detail episode (native samehadaku.li)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/samehadaku/server/{serverId}", description: "URL embed satu server (native v2.samehadaku.how, fallback engine bellonime)", pathParams: [], queryParams: [] },
        ];
        res.json(setPayload(res, {
            message: "Status: OK (engine bellonime via tampung wajik)",
            data: { sourceUrl: baseUrl, engine: apiBaseUrl, routes },
        }));
    },
    async searchNative(req, res, next) {
        try {
            const q = String(req.query.q || req.query.search || "").trim();
            const page = Math.max(1, Number.parseInt(String(req.query.page || "1"), 10) || 1);
            if (!q) {
                res.status(400).json(setPayload(res, { message: "query q wajib diisi" }));
                return;
            }
            const { animeList, pagination } = await searchSamehadakuRest(q, page);
            res.json(setPayload(res, { data: { animeList }, pagination }));
        }
        catch (err) {
            next(err);
        }
    },
    async ongoingNative(req, res, next) {
        try {
            const { animeList, pagination } = await getNativeArchive("ongoing", req);
            res.json(setPayload(res, { data: { animeList }, pagination }));
        }
        catch (err) {
            next(err);
        }
    },
    async completedNative(req, res, next) {
        try {
            const { animeList, pagination } = await getNativeArchive("completed", req);
            res.json(setPayload(res, { data: { animeList }, pagination }));
        }
        catch (err) {
            next(err);
        }
    },
    async popularNative(req, res, next) {
        try {
            const { animeList, pagination } = await getNativeArchive("popular", req);
            res.json(setPayload(res, { data: { animeList }, pagination }));
        }
        catch (err) {
            next(err);
        }
    },
    async moviesNative(req, res, next) {
        try {
            const { animeList, pagination } = await getNativeArchive("movies", req);
            res.json(setPayload(res, { data: { animeList }, pagination }));
        }
        catch (err) {
            next(err);
        }
    },
    async genresNative(req, res, next) {
        try {
            const data = await getNativeGenres();
            res.json(setPayload(res, { data }));
        }
        catch (err) {
            next(err);
        }
    },
    async genreAnimesNative(req, res, next) {
        try {
            const { animeList, pagination } = await getNativeGenreAnimes(String(req.params.genreId || ""), pageFromRequest(req));
            res.json(setPayload(res, { data: { animeList }, pagination }));
        }
        catch (err) {
            next(err);
        }
    },
    async animeDetailsNative(req, res, next) {
        try {
            const data = await getNativeAnimeDetails(String(req.params.animeId || ""));
            res.json(setPayload(res, { data }));
        }
        catch (err) {
            next(err);
        }
    },
    async scheduleNative(req, res, next) {
        try {
            const data = await getNativeSchedule();
            res.json(setPayload(res, { data }));
        }
        catch (err) {
            next(err);
        }
    },
    async batchesNative(req, res, next) {
        try {
            const { batchList, pagination } = await getNativeBatches(pageFromRequest(req));
            res.json(setPayload(res, { data: { batchList }, pagination }));
        }
        catch (err) {
            next(err);
        }
    },
    async batchDetailsNative(req, res, next) {
        try {
            const data = await getNativeBatchDetails(String(req.params.batchId || ""));
            res.json(setPayload(res, { data }));
        }
        catch (err) {
            next(err);
        }
    },
    /* Detail episode native (riset Hermes 2026-10-09):
       Tema v2 samehadaku.li menyajikan 1 iframe default (#pembed .player-embed)
       dan navigasi prev/next (.naveps). Daftar server eksternal kini dimuat
       via ajax tema (tsMedia) sehingga tidak lagi ada di HTML statis —
       server hanya dilaporkan bila benar-benar ada di markup. */
    async episodeNative(req, res, next) {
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
            }
            catch {
                html = "";
            }
            /* Fallback mirror v2: episode banyak judul tidak ada di .li (boruto
               dst) dan hanya ada di v2. Kalau .li gagal, coba v2 langsung. */
            if (!html) {
                html = await getHTMLV2(pathname);
                activeBase = SAMEHADAKU_V2_URL;
            }
            let root = parse(html);
            let mirrorNote = activeBase === SAMEHADAKU_V2_URL ? "mirror v2.samehadaku.how" : "native samehadaku.li";
            const title = textOf(root.querySelector("h1.entry-title") || root.querySelector(".title h1") || root.querySelector("title"));
            const nav = {
                all: root.querySelector('.naveps .nvsc a')?.getAttribute("href") || "",
                next: root.querySelector('a[rel="next"]')?.getAttribute("href") || "",
                prev: root.querySelector('a[rel="prev"]')?.getAttribute("href") || "",
            };
            /* LiteSpeed menaruh URL embed asli di data-litespeed-src dan
               menyisakan src="about:blank"; jangan laporkan placeholder itu
               sebagai embed. */
            const embedList = root
                .querySelectorAll("#pembed iframe, .player-embed iframe")
                .map((f) => f.getAttribute("data-litespeed-src") || f.getAttribute("data-src") || f.getAttribute("src") || "")
                .map((url) => url.trim())
                .filter((url) => url && url !== "about:blank");
            const iframeEl = embedList[0] || "";
            const serverList = root
                .querySelectorAll(".serverlist li a, .servers li a, .server-option a")
                .map((a) => ({
                label: textOf(a),
                url: a.getAttribute("href") || "",
            }))
                .filter((s) => s.url);
            /* Fallback server mirror v2: tema v2 memuat server sebagai tombol
               [data-embed] (markup iframe ter-escape) tanpa tautan biasa.
               Dipakai juga untuk MEMPERKAYA episode .li yang cuma punya embed
               default tanpa daftar server (v2 biasanya punya server lebih banyak). */
            const v2Servers = parseV2Servers(root);
            if (!v2Servers.length && (!serverList.length || embedList.length <= 1)) {
                /* v2 memakai slug alias: banyak episode .li berakhiran
                   "-subtitle-indonesia", di v2 akhiran itu dibuang. */
                const v2Paths = [pathname];
                const alias = pathname.replace(/-subtitle-indonesia(?=\/|$)/i, "");
                if (alias !== pathname)
                    v2Paths.push(alias);
                for (const v2Path of v2Paths) {
                    try {
                        const v2Html = await getHTMLV2(v2Path);
                        const v2Root = parse(v2Html);
                        const v2Extra = parseV2Servers(v2Root);
                        for (const server of v2Extra) {
                            if (!serverList.some((s) => s.url === server.url))
                                serverList.push(server);
                            if (!embedList.includes(server.url))
                                embedList.push(server.url);
                        }
                        if (v2Extra.length) {
                            mirrorNote = "samehadaku.li + server mirror v2.samehadaku.how";
                            break;
                        }
                    }
                    catch {
                        /* coba path alias berikutnya */
                    }
                }
            }
            if (v2Servers.length) {
                serverList.push(...v2Servers);
                for (const server of v2Servers) {
                    if (!embedList.includes(server.url))
                        embedList.push(server.url);
                }
                if (!iframeEl) {
                    const withIframe = v2Servers.find((s) => s.url.includes("blogger.com") || s.url.includes("video.g"));
                    const fallbackEmbed = parseV2DefaultEmbed(root) || withIframe?.url || v2Servers[0].url;
                    if (fallbackEmbed)
                        embedList.unshift(fallbackEmbed);
                }
            }
            const speReleased = parseSpe(root)["released on"] || "";
            const episodeDate = (root.querySelector(".headlist")?.text || "").match(/Eps\s+\d+\s*-\s*([A-Za-z]+\s+\d{1,2},\s+\d{4})/)?.[1] || "";
            const releasedOn = textOf(root.querySelector(".epxdate, .released, .lftinfo span em")) || episodeDate || speReleased;
            res.json(setPayload(res, {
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
                        ? `Sumber ${mirrorNote}`
                        : "Server eksternal tidak tersedia di HTML statis (dimuat via ajax tema)",
                },
            }));
        }
        catch (err) {
            next(err);
        }
    },
    /* URL embed satu server, native v2 (patch parser v2, 3 Des 2026):
       Jalur lama (/server/:serverId -> proxy -> engine -> POST
       admin-ajax.php action=player_ajax di samehadaku.li) mati 403
       per-endpoint oleh Cloudflare walau cookie cf_clearance baru — jadi
       server diambil dari tombol [data-embed] mirror v2.samehadaku.how
       (pola yang sama dengan episodeNative/parseV2Servers): serverId
       engine di-decode ke triple post-nume-type, halaman episode dibuka
       lewat shortlink WP `/?p=<post>`, lalu dicari tombol yang cocok.
       Bila v2 gagal (fetch error / tombol tidak ketemu / serverId bukan
       triple valid), jatuh ke proxy engine seperti semula — perilaku lama
       dipertahankan sebagai fallback, bukan dihapus. */
    async serverNative(req, res, next) {
        try {
            const serverId = String(req.params.serverId || "").trim();
            if (!serverId) {
                res.status(400).json(setPayload(res, { message: "serverId wajib diisi" }));
                return;
            }
            let found = null;
            try {
                found = await getNativeServerUrl(serverId);
            }
            catch {
                found = null;
            }
            if (found) {
                res.json(setPayload(res, {
                    data: {
                        url: found.url,
                        label: found.label,
                        serverId,
                        source: "v2.samehadaku.how",
                    },
                }));
                return;
            }
            /* Fallback aman: teruskan ke engine persis seperti sebelum patch. */
            await samehadakuController.proxy(req, res, next);
        }
        catch (err) {
            next(err);
        }
    },
    async proxy(req, res, next) {
        try {
            const target = new URL(`/samehadaku${req.path}`, apiBaseUrl);
            for (const [key, value] of Object.entries(req.query)) {
                if (Array.isArray(value))
                    value.forEach((v) => target.searchParams.append(key, String(v)));
                else if (value != null)
                    target.searchParams.set(key, String(value));
            }
            const body = await readRawBody(req);
            const upstream = await fetch(target, {
                method: req.method,
                headers: {
                    Accept: "application/json",
                    "User-Agent": userAgent,
                    ...(body && req.headers["content-type"] ? { "Content-Type": String(req.headers["content-type"]) } : {}),
                },
                ...(body ? { body } : {}),
            });
            const text = await upstream.text();
            const contentType = upstream.headers.get("content-type") || "";
            res.status(upstream.status);
            if (contentType.includes("application/json")) {
                res.json(text ? JSON.parse(text) : null);
            }
            else {
                res.type(contentType || "text/plain").send(text);
            }
        }
        catch (err) {
            next(err);
        }
    },
};
export default samehadakuController;
