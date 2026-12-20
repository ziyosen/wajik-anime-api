// Controller Komiku — mengikuti pola anoboy.controller.ts /
// oploverz.controller.ts di wajik (setPayload + next(error)).
// Schema valibot untuk query (q) dibuat di @schemas/komiku.schema.ts
// saat integrasi; di sini validasi minimal dilakukan manual supaya
// file ini bisa direview tanpa dependensi schema dulu.
import komikuScraper from "../scrapers/komiku.scraper.js";
import komikcastScraper from "../scrapers/komikcast.scraper.js";
import westmangaScraper from "../scrapers/westmanga.scraper.js";
import manhwadesuScraper from "../scrapers/mwland.scraper.js";
import { resolveChapterImages, resolveMangaDetails, } from "../scrapers/komik-fallback.scraper.js";
import setPayload from "../helpers/setPayload.js";
/* Katalog komik dilayani Komikcast: Komiku (komiku.org +
   api.komiku.org) menjawab 403 Cloudflare dari egress server ini
   (terverifikasi 2026-12-19, sama seperti alasan fallback search/
   detail/chapter existing), jadi markup katalognya tidak bisa
   diverifikasi dari sini dan tidak difabrikasi. Slug katalog
   Komikcast diterima /komiku/manga/:slug lewat rantai fallback
   existing. Respons membawa source:"komikcast" seperti endpoint
   lain. Kalau egress berubah dan Komiku terbuka, katalog Komiku
   bisa ditambah di depan fallback ini. */
function pageParam(req) {
    const page = Number(req.query.page ?? 1);
    if (!Number.isInteger(page) || page < 1 || page > 1000)
        throw Object.assign(new Error("Parameter page tidak valid"), { status: 400 });
    return page;
}
function paginationOf(page, r) {
    return {
        currentPage: page,
        prevPage: page > 1 ? page - 1 : null,
        hasPrevPage: page > 1,
        nextPage: r.hasNextPage ? page + 1 : null,
        hasNextPage: r.hasNextPage,
        totalPages: r.totalPages,
    };
}
/* Gabung katalog Komikcast + Westmanga (Bos 2026-12-21: sumber baru
   digabung, bukan cuma cadangan). Dedupe kunci judul ternormalisasi
   + slug bersih double-slug; urutan selang-seling biar tidak
   didominasi satu sumber. Satu sumber gagal = sumber lain tetap jalan. */
const cleanSlug = (slug) => {
    const s = String(slug || "");
    for (let i = 4; i < s.length - 3; i++) {
        const half = s.slice(0, i);
        if (s === half + half || s === half + half + s.slice(-1))
            return half;
    }
    return s;
};
function mergeCards(a, b) {
    const seen = new Set();
    const out = [];
    const push = (c) => {
        // Dedupe dua kunci sekaligus: judul ternormalisasi DAN slug
        // bersih double-slug (magic-emperormagic-emperor = magic-emperor),
        // supaya judul sama beda ejaan judul tetap satu kartu.
        const titleKey = "t:" + String(c.title || "").toLowerCase()
            .replace(/[^a-z0-9]+/g, " ").trim();
        const slugKey = "s:" + cleanSlug(c.slug);
        if (seen.has(titleKey) || seen.has(slugKey))
            return;
        seen.add(titleKey);
        seen.add(slugKey);
        out.push({ ...c, slug: cleanSlug(c.slug) });
    };
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) {
        if (a[i])
            push(a[i]);
        if (b[i])
            push(b[i]);
    }
    return out;
}
async function westCards(opts) {
    try {
        return (await westmangaScraper.getCatalog(opts)).mangaList;
    }
    catch {
        return [];
    }
}
const komikuController = {
    async getRoot(req, res, next) {
        const routes = [
            { method: "GET", path: "/komiku", description: "Komiku", pathParams: [], queryParams: [] },
            { method: "GET", path: "/komiku/home", description: "Katalog komik: popular/latest/ongoing/completed", pathParams: [], queryParams: [] },
            { method: "GET", path: "/komiku/popular", description: "Komik populer", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
            { method: "GET", path: "/komiku/latest", description: "Komik update terbaru", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
            { method: "GET", path: "/komiku/ongoing", description: "Komik ongoing", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
            { method: "GET", path: "/komiku/completed", description: "Komik completed", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
            { method: "GET", path: "/komiku/schedule", description: "Update chapter terbaru (sumber tidak punya jadwal rilis asli)", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
            { method: "GET", path: "/komiku/genres", description: "Daftar genre komik", pathParams: [], queryParams: [] },
            { method: "GET", path: "/komiku/genres/{genreId}", description: "Komik per genre", pathParams: [{ key: "genreId", value: "string", defaultValue: null, required: true }], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
            {
                method: "GET",
                path: "/komiku/search",
                description: "Pencarian manga",
                pathParams: [],
                queryParams: [{ key: "q", value: "string", defaultValue: null, required: true }],
            },
            {
                method: "GET",
                path: "/komiku/manga/{mangaId}",
                description: "Detail manga + daftar chapter lengkap",
                pathParams: [{ key: "mangaId", value: "string", defaultValue: null, required: true }],
                queryParams: [],
            },
            {
                method: "GET",
                path: "/komiku/chapter/{chapterSlug}",
                description: "Detail chapter + daftar URL gambar (hotlink, tanpa cache)",
                pathParams: [
                    { key: "chapterSlug", value: "string", defaultValue: null, required: true },
                ],
                queryParams: [],
            },
        ];
        res.json(setPayload(res, { message: "Status: OK 🚀", data: { routes } }));
    },
    async getHome(req, res, next) {
        try {
            const [data, west] = await Promise.all([
                komikcastScraper.getHome(), westCards({ page: 1 })
            ]);
            res.json(setPayload(res, { data: {
                    popular: mergeCards(data.popular, west).slice(0, 24),
                    latest: mergeCards(data.latest, west).slice(0, 24),
                    ongoing: mergeCards(data.ongoing, west).slice(0, 24),
                    completed: data.completed,
                    source: west.length ? "komikcast+westmanga" : "komikcast",
                } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getCatalogList(kind, req, res, next) {
        try {
            const page = pageParam(req);
            const opts = kind === "popular"
                ? { sort: "popular", page }
                : kind === "latest"
                    ? { sort: "latest_update", page }
                    : { status: kind, sort: "latest_update", page };
            const [result, west] = await Promise.all([
                komikcastScraper.getCatalog(opts),
                kind === "completed" ? Promise.resolve([]) : westCards({ page })
            ]);
            res.json(setPayload(res, {
                data: { mangaList: mergeCards(result.mangaList, west),
                    source: west.length ? "komikcast+westmanga" : "komikcast" },
                pagination: paginationOf(page, result),
            }));
        }
        catch (error) {
            next(error);
        }
    },
    async getGenres(req, res, next) {
        try {
            const genreList = await komikcastScraper.getGenres();
            res.json(setPayload(res, { data: { genreList, source: "komikcast" } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getGenreMangas(req, res, next) {
        try {
            const genreId = String(req.params.genreId ?? "").trim();
            if (!/^[a-z0-9][a-z0-9-]*$/.test(genreId))
                throw Object.assign(new Error("genreId tidak valid"), { status: 400 });
            const page = pageParam(req);
            const [result, west] = await Promise.all([
                komikcastScraper.getCatalog({ genreId, page }),
                westCards({ page, genreId })
            ]);
            res.json(setPayload(res, {
                data: { mangaList: mergeCards(result.mangaList, west),
                    source: west.length ? "komikcast+westmanga" : "komikcast" },
                pagination: paginationOf(page, result),
            }));
        }
        catch (error) {
            next(error);
        }
    },
    /* Sumber komik tidak punya jadwal rilis per hari: endpoint ini
       update chapter terbaru, dinyatakan apa adanya di note. */
    async getSchedule(req, res, next) {
        try {
            const page = pageParam(req);
            const result = await komikcastScraper.getCatalog({
                sort: "latest_update",
                page,
            });
            res.json(setPayload(res, {
                data: {
                    mangaList: result.mangaList,
                    source: "komikcast",
                    note: "Sumber tidak punya jadwal rilis; ini update chapter terbaru",
                },
                pagination: paginationOf(page, result),
            }));
        }
        catch (error) {
            next(error);
        }
    },
    async getSearchedMangas(req, res, next) {
        try {
            const q = String(req.query.q ?? "").trim();
            if (!q)
                throw new Error("Query ?q= wajib diisi");
            const [main, west] = await Promise.all([
                komikuScraper.search(q).catch(() => komikcastScraper.search(q)),
                westmangaScraper.search(q).catch(() => []),
            ]);
            res.json(setPayload(res, { data: {
                    mangaList: mergeCards(main, west).slice(0, 40),
                    source: west.length ? "komikcast+westmanga" : "komikcast",
                } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getMangaDetails(req, res, next) {
        try {
            const mangaId = String(req.params.mangaId ?? "").trim();
            if (!/^[a-z0-9][a-z0-9-]*$/i.test(mangaId))
                throw Object.assign(new Error("mangaId tidak valid"), { status: 400 });
            // Resolver: chapters/genre/sinopsis kosong = lanjut sumber
            // lain (komikindo/komikcast/komikstation), bukan sukses kosong.
            const { details, source } = await resolveMangaDetails(mangaId, "komiku");
            res.json(setPayload(res, { data: { details, source } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getChapterImages(req, res, next) {
        try {
            // Slug desimal diizinkan: chapter-1.1 / chapter-0.1 (dikonversi
            // ke varian tiap sumber di resolver).
            // Slug katalog bisa membawa ♡/%e2%99%a1: sanitasi, jangan 400.
            const chapterSlug = String(req.params.chapterSlug ?? "")
                .trim()
                .replace(/%[0-9a-f]{2}/gi, "")
                .replace(/[^a-z0-9.-]+/gi, "-")
                .replace(/-+/g, "-")
                .replace(/^-+|-+$/g, "");
            if (!/^[a-z0-9][a-z0-9.-]*$/i.test(chapterSlug) || chapterSlug.includes(".."))
                throw Object.assign(new Error("chapterSlug tidak valid"), { status: 400 });
            const { details, source } = await resolveChapterImages(chapterSlug, "komiku");
            res.json(setPayload(res, { data: { details, source } }));
        }
        catch (error) {
            next(error);
        }
    },
    /* --- Dewasa 18+ (Manhwadesu): namespace terpisah, TIDAK dicampur
       katalog/search/genre umum (perintah Bos 2026-12-21). --- */
    async getDewasaList(req, res, next) {
        try {
            const page = pageParam(req);
            const result = await manhwadesuScraper.getCatalog(page);
            res.json(setPayload(res, {
                data: { mangaList: result.mangaList, source: "mwland", adult: true },
                pagination: paginationOf(page, result),
            }));
        }
        catch (error) {
            next(error);
        }
    },
    async getDewasaGenres(req, res, next) {
        try {
            const genreList = await manhwadesuScraper.getGenres();
            res.json(setPayload(res, { data: { genreList, source: "mwland", adult: true } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getDewasaGenreMangas(req, res, next) {
        try {
            const genreId = String(req.params.genreId ?? "").trim();
            if (!/^[a-z0-9][a-z0-9-]*$/.test(genreId))
                throw Object.assign(new Error("genreId tidak valid"), { status: 400 });
            const page = pageParam(req);
            const result = await manhwadesuScraper.getGenreCatalog(genreId, page);
            res.json(setPayload(res, {
                data: { mangaList: result.mangaList, source: "mwland", adult: true },
                pagination: paginationOf(page, result),
            }));
        }
        catch (error) {
            next(error);
        }
    },
    async getDewasaSearch(req, res, next) {
        try {
            const q = String(req.query.q ?? "").trim();
            if (!q)
                throw new Error("Query ?q= wajib diisi");
            const mangaList = await manhwadesuScraper.search(q);
            res.json(setPayload(res, { data: { mangaList, source: "mwland", adult: true } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getDewasaDetails(req, res, next) {
        try {
            const mangaId = String(req.params.mangaId ?? "").trim();
            if (!/^[a-z0-9][a-z0-9-]*$/i.test(mangaId))
                throw Object.assign(new Error("mangaId tidak valid"), { status: 400 });
            const details = await manhwadesuScraper.getMangaDetails(mangaId);
            res.json(setPayload(res, { data: { details, source: "mwland", adult: true } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getDewasaChapter(req, res, next) {
        try {
            const chapterSlug = String(req.params.chapterSlug ?? "").trim();
            if (!/^[a-z0-9][a-z0-9.-]*$/i.test(chapterSlug) || chapterSlug.includes(".."))
                throw Object.assign(new Error("chapterSlug tidak valid"), { status: 400 });
            const details = await manhwadesuScraper.getChapterImages(chapterSlug);
            res.json(setPayload(res, { data: { details, source: "mwland", adult: true } }));
        }
        catch (error) {
            next(error);
        }
    },
};
export default komikuController;
