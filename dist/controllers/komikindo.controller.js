import komikindoConfig from "../configs/komikindo.config.js";
import komikindoParser from "../parsers/komikindo.parser.js";
import setPayload from "../helpers/setPayload.js";
import getHTML from "../helpers/getHTML.js";
const { baseUrl } = komikindoConfig;
const SLUG = /^[a-z0-9][a-z0-9-]*$/i;
function slugParam(value) {
    const slug = String(value ?? "").trim();
    if (!SLUG.test(slug))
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
            const html = await getHTML(baseUrl, `/?s=${encodeURIComponent(q)}&post_type=wp-manga`);
            res.json(setPayload(res, { data: { mangaList: komikindoParser.parseSearchResults(html) } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getMangaDetails(req, res, next) {
        try {
            const slug = slugParam(req.params.slug);
            const html = await getHTML(baseUrl, `/komik/${slug}/`);
            res.json(setPayload(res, { data: { details: komikindoParser.parseMangaDetails(html, slug) } }));
        }
        catch (error) {
            next(error);
        }
    },
    async getChapterImages(req, res, next) {
        try {
            const chapterSlug = slugParam(req.params.chapterSlug);
            const html = await getHTML(baseUrl, `/${chapterSlug}/`);
            res.json(setPayload(res, { data: { details: komikindoParser.parseChapterImages(html, chapterSlug) } }));
        }
        catch (error) {
            next(error);
        }
    },
};
export default komikindoController;
