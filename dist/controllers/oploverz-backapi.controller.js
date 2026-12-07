// Controller Oploverz backapi — mengikuti pola oploverz.controller.ts
// di wajik (setPayload + next(error)) dan pola modul Anoboy.
// Schema valibot untuk query (q, page) dibuat di
// @schemas/oploverz-backapi.schema.ts saat integrasi; di sini
// validasi minimal dilakukan manual supaya file ini bisa direview
// tanpa dependensi schema dulu.
import oploverzBackapiScraper from "../scrapers/oploverz-backapi.scraper.js";
import setPayload from "../helpers/setPayload.js";
const oploverzBackapiController = {
    async getRoot(req, res, next) {
        const routes = [
            { method: "GET", path: "/oploverz", description: "Oploverz (backapi)", pathParams: [], queryParams: [] },
            {
                method: "GET",
                path: "/oploverz/search",
                description: "Pencarian anime (backapi)",
                pathParams: [],
                queryParams: [{ key: "q", value: "string", defaultValue: null, required: true }],
            },
            {
                method: "GET",
                path: "/oploverz/series",
                description: "Daftar katalog (10/hal.)",
                pathParams: [],
                queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }],
            },
            {
                method: "GET",
                path: "/oploverz/series/{slug}",
                description: "Detail series",
                pathParams: [{ key: "slug", value: "string", defaultValue: null, required: true }],
                queryParams: [],
            },
            {
                method: "GET",
                path: "/oploverz/series/{slug}/episodes",
                description: "Daftar episode (?page=N, terbaru dulu)",
                pathParams: [{ key: "slug", value: "string", defaultValue: null, required: true }],
                queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }],
            },
            {
                method: "GET",
                path: "/oploverz/episode/{slug}/{episodeNumber}",
                description: "Detail episode + stream mp4 (resolve Blogger; upbolt/filedon mentah)",
                pathParams: [
                    { key: "slug", value: "string", defaultValue: null, required: true },
                    { key: "episodeNumber", value: "number", defaultValue: null, required: true },
                ],
                queryParams: [],
            },
        ];
        res.json(setPayload(res, { message: "Status: OK 🚀", data: { routes } }));
    },
    async getSearchedSeries(req, res, next) {
        try {
            const q = String(req.query.q ?? "").trim();
            if (!q)
                throw new Error("Query ?q= wajib diisi");
            const page = Math.max(1, Number(req.query.page ?? 1) || 1);
            const { meta, series } = await oploverzBackapiScraper.search(q, page);
            res.json(setPayload(res, { data: { meta, series } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getSeriesList(req, res, next) {
        try {
            const page = Math.max(1, Number(req.query.page ?? 1) || 1);
            const { meta, series } = await oploverzBackapiScraper.listSeries(page);
            res.json(setPayload(res, { data: { meta, series } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getSeriesDetails(req, res, next) {
        try {
            const slug = req.params.slug;
            if (!slug)
                throw new Error("slug wajib ada");
            const details = await oploverzBackapiScraper.getSeriesDetails(slug);
            res.json(setPayload(res, { data: { details } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getSeriesEpisodes(req, res, next) {
        try {
            const page = Math.max(1, Number(req.query.page ?? 1) || 1);
            const slug = req.params.slug;
            if (!slug)
                throw new Error("slug wajib ada");
            const episodes = await oploverzBackapiScraper.getSeriesEpisodes(slug, page);
            res.json(setPayload(res, { data: { episodes } }));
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
            const details = await oploverzBackapiScraper.getEpisodeDetails(slug, episode);
            res.json(setPayload(res, { data: { details } }));
        }
        catch (error) {
            next(error);
        }
    },
};
export default oploverzBackapiController;
