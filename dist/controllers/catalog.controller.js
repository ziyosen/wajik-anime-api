import { parse } from "node-html-parser";
import samehadakuConfig from "../configs/samehadaku.config.js";
import setPayload from "../helpers/setPayload.js";
import getHTML, { userAgent } from "../helpers/getHTML.js";
const { baseUrl } = samehadakuConfig;
const V1_URL = samehadakuConfig.mirrorUrl || "https://v1.samehadaku.si";
const PER_PAGE = 20;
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
function cleanTitle(title = "") {
    return decodeEntities(title).replace(/\s+/g, " ").trim();
}
function titleFromSlug(slug) {
    return cleanTitle(slug.replace(/-/g, " ")).replace(/\b\w/g, (c) => c.toUpperCase());
}
function genreCardFromSlug(genreSlug) {
    return {
        title: titleFromSlug(genreSlug),
        genreId: genreSlug,
        href: `/samehadaku/genres/${genreSlug}`,
        samehadakuUrl: `${baseUrl}/genres/${genreSlug}/`,
    };
}
/* Kunci kanonik union: judul dasar dibersihkan, sedangkan season/part
   dipisah dan ditempel lagi sebagai penanda. Dengan begitu
   "2nd Season", "Season 2", dan "S2" menyatu, tetapi season yang
   berbeda tidak ikut dilebur. */
export function canonicalTitleKey(rawTitle) {
    let title = cleanTitle(rawTitle)
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "");
    let season = null;
    let part = null;
    const seasonMatch = title.match(/\bseason\s*(\d{1,2})\b/) ||
        title.match(/\b(\d{1,2})(?:st|nd|rd|th)\s*season\b/) ||
        title.match(/\bs\s*(\d{1,2})\b/);
    if (seasonMatch?.[1])
        season = Number.parseInt(seasonMatch[1], 10);
    const partMatch = title.match(/\bpart\s*(\d{1,2})\b/);
    if (partMatch?.[1])
        part = Number.parseInt(partMatch[1], 10);
    title = title
        .replace(/\bseason\s*\d{1,2}\b/g, " ")
        .replace(/\b\d{1,2}(?:st|nd|rd|th)\s*season\b/g, " ")
        .replace(/\bs\s*\d{1,2}\b/g, " ")
        .replace(/\bpart\s*\d{1,2}\b/g, " ")
        .replace(/[^a-z0-9]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    return {
        key: `${title}|s${season ?? ""}|p${part ?? ""}`,
        baseTitle: title,
        season,
        part,
    };
}
function makePagination(page, hasNextPage) {
    return {
        currentPage: page,
        prevPage: page > 1 ? page - 1 : null,
        hasPrevPage: page > 1,
        nextPage: hasNextPage ? page + 1 : null,
        hasNextPage,
        totalPages: null,
    };
}
async function fetchWpJson(pathname) {
    const url = new URL(pathname, baseUrl);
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
        /* Poster pelengkap saja. */
    }
    return map;
}
function wpItemToCard(item, posters) {
    const slug = String(item.slug || "");
    const classes = Array.isArray(item.class_list) ? item.class_list : [];
    return {
        title: decodeEntities(item.title?.rendered || titleFromSlug(slug)),
        poster: item.featured_media ? posters.get(Number(item.featured_media)) || "" : "",
        animeId: slug,
        samehadakuUrl: String(item.link || `${baseUrl}/anime/${slug}/`),
        genreList: classes
            .filter((cls) => cls.startsWith("genres-"))
            .map((cls) => cls.replace(/^genres-/, ""))
            .filter(Boolean)
            .map(genreCardFromSlug),
    };
}
async function fetchLiLatest(page) {
    const params = new URLSearchParams({
        page: String(page),
        per_page: String(PER_PAGE),
        orderby: "modified",
        order: "desc",
        _fields: "slug,link,title,featured_media,class_list",
    });
    try {
        const items = await fetchWpJson(`/wp-json/wp/v2/anime?${params.toString()}`);
        const list = Array.isArray(items) ? items : [];
        const posters = await posterMap(list);
        return list.map((item) => wpItemToCard(item, posters));
    }
    catch {
        // PATCH DEPLOY 26 Nov 2026 (2): WP REST /wp/v2/anime di samehadaku.li mati
        // (rest_no_route 404) -> fallback scrape homepage .li (daftar update terbaru, kartu .bsx).
        const html = await getHTML(baseUrl, page > 1 ? `/page/${page}/` : '/');
        const root = parse(html);
        return root
            .querySelectorAll('.bsx')
            .map((card) => {
            const anchor = card.querySelector('a');
            const sourceUrl = anchor?.getAttribute('href') || '';
            // PATCH DEPLOY 26 Nov 2026 (3): kartu homepage .li menaut ke halaman
            // EPISODE ("...-episode-8-subtitle-indonesia") -> normalisasi ke slug
            // + judul anime supaya kartu /terbaru menaut ke detail anime.
            const episodeSlug = slugFromAnimeUrl(sourceUrl);
            const animeId = episodeSlug.replace(/-episode-\d+.*$/i, '');
            const rawTitle = textOf(card.querySelector('.tt h2') || card.querySelector('.tt')) || titleFromSlug(animeId);
            return {
                title: rawTitle.replace(/\s*episode\s+\d+.*$/i, '') || rawTitle,
                poster: realImageUrl(card.querySelector('img')),
                type: textOf(card.querySelector('.typez')),
                status: textOf(card.querySelector('.epx')) || textOf(card.querySelector('.status')),
                animeId,
                samehadakuUrl: sourceUrl,
                genreList: [],
            };
        })
            .filter((card) => card.animeId);
    }
}
async function fetchLiSearch(q, page) {
    const params = new URLSearchParams({
        search: q,
        page: String(page),
        per_page: String(PER_PAGE),
        _fields: "slug,link,title,featured_media,class_list",
    });
    let items;
    try {
        items = await fetchWpJson(`/wp-json/wp/v2/anime?${params.toString()}`);
    }
    catch {
        // PATCH DEPLOY 26 Nov 2026: WP REST /wp/v2/anime di samehadaku.li mati
        // (rest_no_route 404) -> sisi .li kosong, biarkan kartu engine v2 mengisi gabungan.
        return [];
    }
    const list = Array.isArray(items) ? items : [];
    const posters = await posterMap(list);
    return list.map((item) => wpItemToCard(item, posters));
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
async function fetchLiArchive(kind, page) {
    const params = new URLSearchParams({
        status: kind === "ongoing" ? "Ongoing" : "Completed",
        type: "",
        order: "update",
        page: String(page),
    });
    const html = await getHTML(baseUrl, `/anime/?${params.toString()}`);
    const root = parse(html);
    return root
        .querySelectorAll(".bsx")
        .map((card) => {
        const anchor = card.querySelector("a");
        const sourceUrl = anchor?.getAttribute("href") || "";
        const animeId = slugFromAnimeUrl(sourceUrl);
        return {
            title: textOf(card.querySelector(".tt h2") || card.querySelector(".tt")) || titleFromSlug(animeId),
            poster: realImageUrl(card.querySelector("img")),
            type: textOf(card.querySelector(".typez")),
            status: textOf(card.querySelector(".epx")) || textOf(card.querySelector(".status")),
            animeId,
            samehadakuUrl: sourceUrl,
            genreList: [],
        };
    })
        .filter((card) => card.animeId);
}
/* Sisi kedua katalog: scrape native mirror v1 (tanpa engine lokal). */
async function fetchV1Cards(pathname) {
    try {
        const html = await getHTML(V1_URL, pathname);
        const root = parse(html);
        const seen = new Set();
        return root
            .querySelectorAll(".animepost")
            .map((card) => {
            const anchor = card.querySelector("a[href*='/anime/']") || card.querySelector("a");
            const sourceUrl = anchor?.getAttribute("href") || "";
            const animeId = slugFromAnimeUrl(sourceUrl).replace(/-episode-\d+.*$/i, "");
            return {
                title: textOf(card.querySelector("h2")) || titleFromSlug(animeId),
                poster: realImageUrl(card.querySelector("img")),
                type: textOf(card.querySelector(".content-thumb .type")),
                score: textOf(card.querySelector(".score")).replace("★", "").trim(),
                status: textOf(card.querySelector(".data .type")),
                animeId,
                samehadakuUrl: sourceUrl,
                genreList: [],
            };
        })
            .filter((card) => card.animeId && !seen.has(card.animeId) && seen.add(card.animeId));
    }
    catch {
        return [];
    }
}
function toCatalogItem(card, source, priority) {
    const parsed = canonicalTitleKey(card.title);
    return {
        key: parsed.key,
        title: card.title,
        aliases: [],
        season: parsed.season,
        part: parsed.part,
        poster: card.poster || "",
        type: card.type || "",
        score: card.score || "",
        status: card.status || "",
        genreList: card.genreList || [],
        sources: [
            {
                source,
                animeId: card.animeId,
                href: `/samehadaku/anime/${card.animeId}`,
                samehadakuUrl: card.samehadakuUrl,
                priority,
            },
        ],
    };
}
function mergeCatalog(primary, secondary, includeSecondaryOnly = false) {
    const byKey = new Map();
    primary.forEach((card) => {
        const item = toCatalogItem(card, "samehadaku-li", 1);
        byKey.set(item.key, item);
    });
    secondary.forEach((card) => {
        const item = toCatalogItem(card, "samehadaku-v1", 2);
        const existing = byKey.get(item.key);
        if (!existing) {
            if (includeSecondaryOnly)
                byKey.set(item.key, item);
            return;
        }
        if (!existing.aliases.includes(item.title) && existing.title !== item.title)
            existing.aliases.push(item.title);
        if (!existing.poster && item.poster)
            existing.poster = item.poster;
        if (!existing.type && item.type)
            existing.type = item.type;
        if (!existing.score && item.score)
            existing.score = item.score;
        if (!existing.status && item.status)
            existing.status = item.status;
        if (!existing.genreList.length && item.genreList.length)
            existing.genreList = item.genreList;
        const sourceRef = item.sources[0];
        if (sourceRef)
            existing.sources.push(sourceRef);
    });
    return [...byKey.values()];
}
function pageFromRequest(req) {
    return Math.max(1, Number.parseInt(String(req.query.page || "1"), 10) || 1);
}
const catalogController = {
    async getRoot(req, res, next) {
        try {
            res.json(setPayload(res, {
                message: "Katalog gabungan Samehadaku (.li + v1.samehadaku.si). Judul sama ditampilkan sekali; season/part berbeda tidak dilebur.",
                data: {
                    routes: [
                        { method: "GET", path: "/katalog/terbaru", description: "Terbaru gabungan", pathParams: [], queryParams: [] },
                        { method: "GET", path: "/katalog/search", description: "Pencarian gabungan", pathParams: [], queryParams: [] },
                        { method: "GET", path: "/katalog/ongoing", description: "Ongoing gabungan", pathParams: [], queryParams: [] },
                        { method: "GET", path: "/katalog/completed", description: "Completed gabungan", pathParams: [], queryParams: [] },
                    ],
                },
            }));
        }
        catch (err) {
            next(err);
        }
    },
    async latest(req, res, next) {
        try {
            const page = pageFromRequest(req);
            const [liCards, v2Cards] = await Promise.all([fetchLiLatest(page), fetchV1Cards("/")]);
            const animeList = mergeCatalog(liCards, v2Cards);
            res.json(setPayload(res, { data: { animeList }, pagination: makePagination(page, liCards.length === PER_PAGE) }));
        }
        catch (err) {
            next(err);
        }
    },
    async search(req, res, next) {
        try {
            const q = String(req.query.q || req.query.search || "").trim();
            const page = pageFromRequest(req);
            if (!q) {
                res.status(400).json(setPayload(res, { message: "query q wajib diisi" }));
                return;
            }
            const [liCards, v2Cards] = await Promise.all([
                fetchLiSearch(q, page),
                fetchV1Cards(`/?s=${encodeURIComponent(q)}`),
            ]);
            const animeList = mergeCatalog(liCards, v2Cards, true);
            res.json(setPayload(res, { data: { animeList }, pagination: makePagination(page, liCards.length === PER_PAGE) }));
        }
        catch (err) {
            next(err);
        }
    },
    async ongoing(req, res, next) {
        try {
            const page = pageFromRequest(req);
            const [liCards, v2Cards] = await Promise.all([fetchLiArchive("ongoing", page), fetchV1Cards("/")]);
            const animeList = mergeCatalog(liCards, v2Cards);
            res.json(setPayload(res, { data: { animeList }, pagination: makePagination(page, liCards.length >= 20) }));
        }
        catch (err) {
            next(err);
        }
    },
    async completed(req, res, next) {
        try {
            const page = pageFromRequest(req);
            const [liCards, v2Cards] = await Promise.all([fetchLiArchive("completed", page), fetchV1Cards("/")]);
            const animeList = mergeCatalog(liCards, v2Cards);
            res.json(setPayload(res, { data: { animeList }, pagination: makePagination(page, liCards.length >= 20) }));
        }
        catch (err) {
            next(err);
        }
    },
};
export default catalogController;
