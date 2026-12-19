import komikcastScraper from "../scrapers/komikcast.scraper.js";
import { resolveChapterImages, resolveMangaDetails, } from "../scrapers/komik-fallback.scraper.js";
import setPayload from "../helpers/setPayload.js";
const SLUG = /^[a-z0-9][a-z0-9-]*$/i;
function slugParam(value) {
    const slug = String(value ?? "").trim();
    if (!SLUG.test(slug))
        throw Object.assign(new Error("Slug tidak valid"), { status: 400 });
    return slug;
}
const komikcastController = {
    async getRoot(req, res, next) {
        const routes = [
            { method: "GET", path: "/komikcast", description: "Komikcast (fallback komik Indo)", pathParams: [], queryParams: [] },
            {
                method: "GET",
                path: "/komikcast/search",
                description: "Pencarian komik",
                pathParams: [],
                queryParams: [{ key: "q", value: "string", defaultValue: null, required: true }],
            },
            {
                method: "GET",
                path: "/komikcast/manga/{slug}",
                description: "Detail komik + daftar chapter",
                pathParams: [{ key: "slug", value: "string", defaultValue: null, required: true }],
                queryParams: [],
            },
            {
                method: "GET",
                path: "/komikcast/manga/{slug}/chapter/{chapter}",
                description: "Chapter + daftar URL gambar",
                pathParams: [
                    { key: "slug", value: "string", defaultValue: null, required: true },
                    { key: "chapter", value: "number", defaultValue: null, required: true },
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
            res.json(setPayload(res, { data: { mangaList: await komikcastScraper.search(q) } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getMangaDetails(req, res, next) {
        try {
            const { details, source } = await resolveMangaDetails(slugParam(req.params.slug), "komikcast");
            res.json(setPayload(res, { data: { details, source } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getChapterImages(req, res, next) {
        try {
            const chapter = Number(req.params.chapter);
            if (!Number.isFinite(chapter) || chapter <= 0)
                throw Object.assign(new Error("Chapter tidak valid"), { status: 400 });
            // Host gambar Komikcast yang mati (img.komiku.org/cdnkomiku.xyz)
            // tidak diterima bila komiku/komikindo/komikstation punya
            // alternatif hidup — resolver yang memutuskan.
            const { details, source } = await resolveChapterImages(`${slugParam(req.params.slug)}-chapter-${chapter}`, "komikcast");
            res.json(setPayload(res, { data: { details, source } }));
        }
        catch (error) {
            next(error);
        }
    },
};
export default komikcastController;
