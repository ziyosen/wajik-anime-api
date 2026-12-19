// Controller Komiku — mengikuti pola anoboy.controller.ts /
// oploverz.controller.ts di wajik (setPayload + next(error)).
// Schema valibot untuk query (q) dibuat di @schemas/komiku.schema.ts
// saat integrasi; di sini validasi minimal dilakukan manual supaya
// file ini bisa direview tanpa dependensi schema dulu.
import komikuScraper from "../scrapers/komiku.scraper.js";
import komikcastScraper from "../scrapers/komikcast.scraper.js";
import komikstationScraper from "../scrapers/komikstation.scraper.js";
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
            const data = await komikcastScraper.getHome();
            res.json(setPayload(res, { data: { ...data, source: "komikcast" } }));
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
            const result = await komikcastScraper.getCatalog(opts);
            res.json(setPayload(res, {
                data: { mangaList: result.mangaList, source: "komikcast" },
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
            const result = await komikcastScraper.getCatalog({ genreId, page });
            res.json(setPayload(res, {
                data: { mangaList: result.mangaList, source: "komikcast" },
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
            try {
                const mangaList = await komikuScraper.search(q);
                res.json(setPayload(res, { data: { mangaList, source: "komiku" } }));
            }
            catch {
                // Komiku kena CF dari IP ini: fallback Komikcast (Indo).
                const mangaList = await komikcastScraper.search(q);
                res.json(setPayload(res, { data: { mangaList, source: "komikcast" } }));
            }
        }
        catch (error) {
            next(error);
        }
    },
    async getMangaDetails(req, res, next) {
        try {
            const mangaId = req.params.mangaId;
            if (!mangaId)
                throw new Error("mangaId wajib ada");
            try {
                const details = await komikuScraper.getMangaDetails(mangaId);
                res.json(setPayload(res, { data: { details, source: "komiku" } }));
            }
            catch {
                try {
                    const details = await komikcastScraper.getMangaDetails(mangaId);
                    res.json(setPayload(res, { data: { details, source: "komikcast" } }));
                }
                catch {
                    const details = await komikstationScraper.getMangaDetails(mangaId);
                    res.json(setPayload(res, { data: { details, source: "komikstation" } }));
                }
            }
        }
        catch (error) {
            next(error);
        }
    },
    async getChapterImages(req, res, next) {
        try {
            const chapterSlug = String(req.params.chapterSlug ?? "").trim();
            if (!chapterSlug)
                throw new Error("chapterSlug wajib diisi");
            try {
                const details = await komikuScraper.getChapterImages(chapterSlug);
                res.json(setPayload(res, { data: { details, source: "komiku" } }));
            }
            catch {
                const m = chapterSlug.match(/^(.+)-chapter-([\d.-]+)$/);
                if (!m)
                    throw new Error("chapterSlug tidak dikenal");
                try {
                    const details = await komikcastScraper.getChapterImages(m[1], Number(m[2].replace("-", ".")));
                    res.json(setPayload(res, { data: { details, source: "komikcast" } }));
                }
                catch {
                    const details = await komikstationScraper.getChapterImages(chapterSlug);
                    res.json(setPayload(res, { data: { details, source: "komikstation" } }));
                }
            }
        }
        catch (error) {
            next(error);
        }
    },
};
export default komikuController;
