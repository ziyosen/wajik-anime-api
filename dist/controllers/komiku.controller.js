// Controller Komiku — mengikuti pola anoboy.controller.ts /
// oploverz.controller.ts di wajik (setPayload + next(error)).
// Schema valibot untuk query (q) dibuat di @schemas/komiku.schema.ts
// saat integrasi; di sini validasi minimal dilakukan manual supaya
// file ini bisa direview tanpa dependensi schema dulu.
import komikuScraper from "../scrapers/komiku.scraper.js";
import setPayload from "../helpers/setPayload.js";
const komikuController = {
    async getRoot(req, res, next) {
        const routes = [
            { method: "GET", path: "/komiku", description: "Komiku", pathParams: [], queryParams: [] },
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
    async getSearchedMangas(req, res, next) {
        try {
            const q = String(req.query.q ?? "").trim();
            if (!q)
                throw new Error("Query ?q= wajib diisi");
            const mangaList = await komikuScraper.search(q);
            res.json(setPayload(res, { data: { mangaList } }));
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
            const details = await komikuScraper.getMangaDetails(mangaId);
            res.json(setPayload(res, { data: { details } }));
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
            const details = await komikuScraper.getChapterImages(chapterSlug);
            res.json(setPayload(res, { data: { details } }));
        }
        catch (error) {
            next(error);
        }
    },
};
export default komikuController;
