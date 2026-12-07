// Controller Anichin — mengikuti pola anoboy.controller.ts di wajik
// (setPayload + next(error)). Schema valibot untuk query (q) dibuat
// di @schemas/anichin.schema.ts saat integrasi; di sini validasi
// minimal dilakukan manual supaya file ini bisa direview tanpa
// dependensi schema dulu.
import anichinScraper from "../scrapers/anichin.scraper.js";
import setPayload from "../helpers/setPayload.js";
const anichinController = {
    async getRoot(req, res, next) {
        const routes = [
            { method: "GET", path: "/anichin", description: "Anichin (donghua)", pathParams: [], queryParams: [] },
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
