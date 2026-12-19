// Controller Anichin — mengikuti pola anoboy.controller.ts di wajik
// (setPayload + next(error)). Schema valibot untuk query (q) dibuat
// di @schemas/anichin.schema.ts saat integrasi; di sini validasi
// minimal dilakukan manual supaya file ini bisa direview tanpa
// dependensi schema dulu.
import anichinScraper from "../scrapers/anichin.scraper.js";
import setPayload from "../helpers/setPayload.js";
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
const anichinController = {
    async getRoot(req, res, next) {
        const routes = [
            { method: "GET", path: "/anichin", description: "Anichin (donghua)", pathParams: [], queryParams: [] },
            { method: "GET", path: "/anichin/home", description: "Katalog donghua: latest/popular/ongoing/completed", pathParams: [], queryParams: [] },
            { method: "GET", path: "/anichin/latest", description: "Donghua update terbaru", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
            { method: "GET", path: "/anichin/ongoing", description: "Donghua ongoing", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
            { method: "GET", path: "/anichin/completed", description: "Donghua completed", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
            { method: "GET", path: "/anichin/popular", description: "Donghua populer", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
            { method: "GET", path: "/anichin/movies", description: "Donghua/anime movie (type=Movie)", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
            { method: "GET", path: "/anichin/genres", description: "Daftar genre donghua", pathParams: [], queryParams: [] },
            { method: "GET", path: "/anichin/genres/{genreId}", description: "Donghua per genre", pathParams: [{ key: "genreId", value: "string", defaultValue: null, required: true }], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
            { method: "GET", path: "/anichin/schedule", description: "Jadwal rilis per hari", pathParams: [], queryParams: [] },
            {
                method: "GET",
                path: "/anichin/search",
                description: "Pencarian donghua/anime",
                pathParams: [],
                queryParams: [{ key: "q", value: "string", defaultValue: null, required: true }],
            },
            {
                method: "GET",
                path: "/anichin/series/{animeId}",
                description: "Detail series + semua episode",
                pathParams: [{ key: "animeId", value: "string", defaultValue: null, required: true }],
                queryParams: [],
            },
            {
                method: "GET",
                path: "/anichin/episode/{slug}/{episodeNumber}",
                description: "Detail episode + stream HLS (OK.ru / Dailymotion)",
                pathParams: [
                    { key: "slug", value: "string", defaultValue: null, required: true },
                    { key: "episodeNumber", value: "number", defaultValue: null, required: true },
                ],
                queryParams: [],
            },
        ];
        res.json(setPayload(res, { message: "Status: OK 🚀", data: { routes } }));
    },
    async getHome(req, res, next) {
        try {
            res.json(setPayload(res, { data: await anichinScraper.getHome() }));
        }
        catch (error) {
            next(error);
        }
    },
    async getCatalogList(kind, req, res, next) {
        try {
            const page = pageParam(req);
            const opts = kind === "popular"
                ? { order: "popular", page }
                : kind === "movies"
                    ? { type: "Movie", order: "update", page }
                    : kind === "latest"
                        ? { order: "update", page }
                        : { status: kind, order: "update", page };
            const result = await anichinScraper.getCatalog(opts);
            res.json(setPayload(res, {
                data: { animeList: result.animeList },
                pagination: paginationOf(page, result),
            }));
        }
        catch (error) {
            next(error);
        }
    },
    async getGenres(req, res, next) {
        try {
            const genreList = await anichinScraper.getGenres();
            res.json(setPayload(res, { data: { genreList } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getGenreAnimes(req, res, next) {
        try {
            const genreId = String(req.params.genreId ?? "").trim();
            if (!/^[a-z0-9][a-z0-9-]*$/.test(genreId))
                throw Object.assign(new Error("genreId tidak valid"), { status: 400 });
            const page = pageParam(req);
            const result = await anichinScraper.getGenreAnimes(genreId, page);
            res.json(setPayload(res, {
                data: { animeList: result.animeList },
                pagination: paginationOf(page, result),
            }));
        }
        catch (error) {
            next(error);
        }
    },
    async getSchedule(req, res, next) {
        try {
            const days = await anichinScraper.getSchedule();
            res.json(setPayload(res, { data: { days } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getSearchedAnimes(req, res, next) {
        try {
            const q = String(req.query.q ?? "").trim();
            if (!q)
                throw new Error("Query ?q= wajib diisi");
            const animeList = await anichinScraper.search(q);
            res.json(setPayload(res, { data: { animeList } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getSeriesDetails(req, res, next) {
        try {
            const animeId = req.params.animeId;
            if (!animeId)
                throw new Error("animeId wajib ada");
            const details = await anichinScraper.getSeriesDetails(animeId);
            res.json(setPayload(res, { data: { details } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getEpisodeDetails(req, res, next) {
        try {
            const episode = Number(req.params.episodeNumber);
            if (!episode)
                throw new Error("episodeNumber harus angka");
            const slug = req.params.slug;
            if (!slug)
                throw new Error("slug wajib ada");
            const details = await anichinScraper.getEpisodeDetails(slug, episode);
            res.json(setPayload(res, { data: { details } }));
        }
        catch (error) {
            next(error);
        }
    },
};
export default anichinController;
