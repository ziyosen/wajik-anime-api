import komikindoScraper from "../scrapers/komikindo.scraper.js";
import { resolveChapterImages, resolveMangaDetails, } from "../scrapers/komik-fallback.scraper.js";
import setPayload from "../helpers/setPayload.js";
// Titik diizinkan untuk slug chapter desimal (chapter-1.1/0.1).
const SLUG = /^[a-z0-9][a-z0-9.-]*$/i;
function slugParam(value) {
    const slug = String(value ?? "").trim();
    if (!SLUG.test(slug) || slug.includes(".."))
        throw Object.assign(new Error("Slug tidak valid"), { status: 400 });
    return slug;
}
const komikindoController = {
    async getRoot(req, res, next) {
        const routes = [
            { method: "GET", path: "/komikindo", description: "Komikindo", pathParams: [], queryParams: [] },
            {
                method: "GET",
                path: "/komikindo/search",
                description: "Pencarian komik",
                pathParams: [],
                queryParams: [{ key: "q", value: "string", defaultValue: null, required: true }],
            },
            {
                method: "GET",
                path: "/komikindo/komik/{slug}",
                description: "Detail komik + daftar chapter (/komik/<id>-<slug>/)",
                pathParams: [{ key: "slug", value: "string", defaultValue: null, required: true }],
                queryParams: [],
            },
            {
                method: "GET",
                path: "/komikindo/chapter/{chapterSlug}",
                description: "Chapter + daftar URL gambar (/<slug>-chapter-<n>/)",
                pathParams: [
                    { key: "chapterSlug", value: "string", defaultValue: null, required: true },
                ],
                queryParams: [],
            },
        ];
        res.json(setPayload(res, { message: "Status: OK", data: { routes } }));
    },
    async search(req, res, next) {
        try {
            const q = String(req.query.q ?? "").trim();
            if (!q)
                throw Object.assign(new Error("Query ?q= wajib diisi"), { status: 400 });
            const mangaList = await komikindoScraper.search(q);
            res.json(setPayload(res, { data: { mangaList, source: "komikindo" } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getMangaDetails(req, res, next) {
        try {
            const slug = slugParam(req.params.slug);
            const { details, source } = await resolveMangaDetails(slug, "komikindo");
            res.json(setPayload(res, { data: { details, source } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getChapterImages(req, res, next) {
        try {
            const chapterSlug = slugParam(req.params.chapterSlug);
            // images kosong/host mati di Komikindo = lanjut fallback
            // komiku/komikcast/komikstation (resolver bersama).
            const { details, source } = await resolveChapterImages(chapterSlug, "komikindo");
            res.json(setPayload(res, { data: { details, source } }));
        }
        catch (error) {
            next(error);
        }
    },
};
export default komikindoController;
