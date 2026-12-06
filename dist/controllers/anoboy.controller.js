// Controller Anoboy — mengikuti pola oploverz.controller.ts di wajik
// (setPayload + next(error)). Schema valibot untuk query (q, page)
// dibuat di @schemas/anoboy.schema.ts saat integrasi; di sini
// validasi minimal dilakukan manual supaya file ini bisa direview
// tanpa dependensi schema dulu.
import anoboyScraper from "../scrapers/anoboy.scraper.js";
import setPayload from "../helpers/setPayload.js";
const anoboyController = {
    async getRoot(req, res, next) {
        const routes = [
            { method: "GET", path: "/anoboy", description: "Anoboy", pathParams: [], queryParams: [] },
            {
                method: "GET",
                path: "/anoboy/search",
                description: "Pencarian anime",
                pathParams: [],
                queryParams: [{ key: "q", value: "string", defaultValue: null, required: true }],
            },
            {
                method: "GET",
                path: "/anoboy/anime/{animeId}",
                description: "Detail anime + ~50 episode terbaru",
                pathParams: [{ key: "animeId", value: "string", defaultValue: null, required: true }],
                queryParams: [],
            },
            {
                method: "GET",
                path: "/anoboy/anime/{animeId}/episodes",
                description: "Sambungan daftar episode (?page=N)",
                pathParams: [{ key: "animeId", value: "string", defaultValue: null, required: true }],
                queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }],
            },
            {
                method: "GET",
                path: "/anoboy/episode/{slug}/{episodeNumber}",
                description: "Detail episode + stream mp4 (resolve Blogger)",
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
            const animeList = await anoboyScraper.search(q);
            res.json(setPayload(res, { data: { animeList } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getAnimeDetails(req, res, next) {
        try {
            const animeId = req.params.animeId;
            if (!animeId)
                throw new Error("animeId wajib ada");
            const details = await anoboyScraper.getAnimeDetails(animeId);
            res.json(setPayload(res, { data: { details } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getAnimeEpisodePage(req, res, next) {
        try {
            const page = Math.max(1, Number(req.query.page ?? 1) || 1);
            const animeId = req.params.animeId;
            if (!animeId)
                throw new Error("animeId wajib ada");
            const episodes = await anoboyScraper.getAnimeEpisodePage(animeId, page);
            res.json(setPayload(res, { data: { page, episodes } }));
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
            const details = await anoboyScraper.getEpisodeDetails(slug, episode);
            res.json(setPayload(res, { data: { details } }));
        }
        catch (error) {
            next(error);
        }
    },
};
export default anoboyController;
