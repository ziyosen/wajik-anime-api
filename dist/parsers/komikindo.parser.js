// Parser Komikindo (+ Komikstation, tema sama) — pola URL
// (2026-12-19): detail /komik/<id>-<slug>/, chapter
// /<slug>-chapter-<n>/. Fungsi murni string -> data.
//
// Scoping penting (audit 2026-12-19): genre HANYA dari wadah genre
// judul itu (.genxed di Komikindo, .mgen di Komikstation), BUKAN
// semua tautan /genre/ sehalaman (rekomendasi ikut terbawa).
// Daftar chapter dibatasi wadah chapter / prefix slug judul itu,
// poster dari wadah thumb (bukan <img> pertama = favicon).
import { parse } from "node-html-parser";
const text = (el) => (el?.text || "").replace(/\s+/g, " ").trim();
/** URL gambar: spasi -> %20 (URL mentah berspasi ditolak fetch/proxy). */
export const encodeImageUrl = (url) => url.trim().replace(/&amp;/g, "&").replace(/ /g, "%20");
const imgSrc = (el) => encodeImageUrl(el?.getAttribute("data-src") ||
    el?.getAttribute("data-lazy-src") ||
    el?.getAttribute("src") ||
    "");
const slugOf = (href) => href.split("/").filter(Boolean).pop() || "";
/** querySelector berurutan prioritas (koma = urutan dokumen, salah). */
function firstOf(root, selectors) {
    for (const sel of selectors) {
        const el = root.querySelector(sel);
        if (el)
            return el;
    }
    return null;
}
const isJunkImage = (src) => !src.startsWith("http") ||
    /logo|avatar|banner|icon|fav\.png|favicon/i.test(src) ||
    // Banner GIF promosi halaman 1 Komikindo (blogger.googleusercontent
    // .../Ci2tu58QjrSN.gif) bukan halaman komik.
    /blogger\.googleusercontent\.com/i.test(src) ||
    /\.gif(\?|$)/i.test(src);
export const komikindoParser = {
    parseSearchResults(html, query) {
        const root = parse(html);
        const seen = new Set();
        const results = root
            .querySelectorAll("a[href*='/komik/']")
            .map((a) => {
            const href = a.getAttribute("href") || "";
            const slug = slugOf(href);
            const card = a.closest("div, li, article");
            const poster = imgSrc(card?.querySelector("img"));
            return {
                title: text(card?.querySelector("h2, h3, .title")) || a.getAttribute("title") || text(a),
                slug,
                poster: poster && !isJunkImage(poster) ? poster : null,
            };
        })
            .filter((c) => c.slug && c.title && !seen.has(c.slug) && seen.add(c.slug));
        // Halaman search ikut memuat rekomendasi (Boruto/One Piece di
        // semua query, 2026-12-19): bila query diketahui, simpan yang
        // slug/judulnya memuat kata query; kosong -> kembalikan semua.
        const words = (query || "")
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter((w) => w.length > 1);
        if (!words.length)
            return results;
        const matched = results.filter((c) => {
            const hay = `${c.slug} ${c.title}`.toLowerCase();
            return words.every((w) => hay.includes(w));
        });
        return matched.length ? matched : results;
    },
    parseMangaDetails(html, slug) {
        const root = parse(html);
        // Chapter: wadah daftar chapter bila ada; selain itu saring
        // prefix slug judul ini (slug detail bisa berprefix id numerik,
        // chapter tidak: 397955-one-piece -> one-piece-chapter-001).
        const baseSlug = slug.replace(/^\d+-/, "");
        const listArea = firstOf(root, [
            "#chapterlist",
            ".eplister",
            ".listing-chapters_wrap",
            ".chapter-list",
            "#Daftar_Chapter",
        ]);
        const chapterAnchors = (listArea || root).querySelectorAll("a[href*='-chapter-']");
        const seen = new Set();
        let chapters = chapterAnchors
            .map((a) => {
            const chapterSlug = slugOf(a.getAttribute("href") || "");
            const num = chapterSlug.match(/-chapter-(\d+(?:[.-]\d+)?)/)?.[1];
            return {
                chapter: num ? Number(num.replace("-", ".")) : null,
                chapterSlug,
                label: text(a) || chapterSlug,
            };
        })
            .filter((c) => c.chapterSlug && !seen.has(c.chapterSlug) && seen.add(c.chapterSlug));
        const ownChapters = chapters.filter((c) => c.chapterSlug.startsWith(`${baseSlug}-chapter-`));
        if (ownChapters.length)
            chapters = ownChapters;
        chapters.sort((a, b) => Number(a.chapter || 0) - Number(b.chapter || 0));
        // Genre scoped: .genxed (Komikindo) / .mgen (Komikstation) /
        // .genres-content (Madara). Tanpa wadah itu genre = [] jujur,
        // jangan panen tautan genre rekomendasi sehalaman.
        const genreArea = firstOf(root, [".genxed", ".mgen", ".genres-content"]);
        const genres = genreArea
            ? [
                ...new Set(genreArea
                    .querySelectorAll("a")
                    .map((a) => text(a))
                    .filter(Boolean)),
            ]
            : [];
        const posterEl = firstOf(root, [
            ".thumb img",
            ".summary_image img",
            ".poster img",
            ".imgprop img",
            ".bigcover img",
            "meta[property='og:image']",
        ]);
        const poster = posterEl?.tagName === "META"
            ? encodeImageUrl(posterEl.getAttribute("content") || "")
            : imgSrc(posterEl);
        const synopsisEl = firstOf(root, [
            ".entry-content-single p",
            ".entry-content p",
            ".synopsis p",
            ".synopsis",
            ".description p",
            "[itemprop='description'] p",
            "[itemprop='description']",
        ]);
        return {
            title: text(root.querySelector("h1")) || slug.replace(/-/g, " "),
            slug,
            poster: poster && !isJunkImage(poster) ? poster : null,
            synopsis: text(synopsisEl) || null,
            genres,
            totalChapters: chapters.length,
            chapters,
        };
    },
    parseChapterImages(html, chapterSlug) {
        const root = parse(html);
        const area = firstOf(root, ["#readerarea", ".reading-content", ".chapter-content", "article"]) || root;
        const seen = new Set();
        const images = area
            .querySelectorAll("img")
            .map((img) => imgSrc(img))
            .filter((src) => !isJunkImage(src) && !seen.has(src) && seen.add(src))
            .map((url, i) => ({ page: i + 1, url }));
        const num = chapterSlug.match(/-chapter-(\d+(?:[.-]\d+)?)/)?.[1];
        return {
            chapterSlug,
            chapter: num ? Number(num.replace("-", ".")) : null,
            title: text(root.querySelector("h1")) || chapterSlug.replace(/-/g, " "),
            images,
        };
    },
};
export default komikindoParser;
