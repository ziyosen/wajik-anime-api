// Parser Komikindo — pola URL (2026-12-19): detail /komik/<id>-<slug>/,
// chapter /<slug>-chapter-<n>/. HTML 403 dari jaringan Keira, jadi
// selector dibuat generik (tautan /komik/, tautan -chapter-, gambar
// area baca) dan diverifikasi ulang dari Railway. Fungsi murni.
import { parse } from "node-html-parser";
const text = (el) => (el?.text || "").replace(/\s+/g, " ").trim();
const imgSrc = (el) => el?.getAttribute("data-src") || el?.getAttribute("data-lazy-src") || el?.getAttribute("src") || "";
const slugOf = (href) => href.split("/").filter(Boolean).pop() || "";
export const komikindoParser = {
    parseSearchResults(html) {
        const root = parse(html);
        const seen = new Set();
        return root
            .querySelectorAll("a[href*='/komik/']")
            .map((a) => {
            const href = a.getAttribute("href") || "";
            const slug = slugOf(href);
            const card = a.closest("div, li, article");
            return {
                title: text(card?.querySelector("h2, h3, .title")) || a.getAttribute("title") || text(a),
                slug,
                poster: imgSrc(card?.querySelector("img")) || null,
            };
        })
            .filter((c) => c.slug && c.title && !seen.has(c.slug) && seen.add(c.slug));
    },
    parseMangaDetails(html, slug) {
        const root = parse(html);
        const seen = new Set();
        const chapters = root
            .querySelectorAll("a[href*='-chapter-']")
            .map((a) => {
            const chapterSlug = slugOf(a.getAttribute("href") || "");
            const num = chapterSlug.match(/-chapter-(\d+(?:[.-]\d+)?)/)?.[1];
            return {
                chapter: num ? Number(num.replace("-", ".")) : null,
                chapterSlug,
                label: text(a) || chapterSlug,
            };
        })
            .filter((c) => c.chapterSlug && !seen.has(c.chapterSlug) && seen.add(c.chapterSlug))
            .sort((a, b) => Number(a.chapter || 0) - Number(b.chapter || 0));
        return {
            title: text(root.querySelector("h1")) || slug.replace(/-/g, " "),
            slug,
            poster: imgSrc(root.querySelector(".thumb img, .poster img, article img, img")) || null,
            synopsis: text(root.querySelector(".synopsis, .entry-content p, .description p")) || null,
            genres: root
                .querySelectorAll("a[href*='/genre/'], a[href*='/genres/']")
                .map((a) => text(a))
                .filter(Boolean),
            totalChapters: chapters.length,
            chapters,
        };
    },
    parseChapterImages(html, chapterSlug) {
        const root = parse(html);
        const area = root.querySelector("#readerarea, .reading-content, .chapter-content, article") || root;
        const seen = new Set();
        const images = area
            .querySelectorAll("img")
            .map((img) => imgSrc(img))
            .filter((src) => src.startsWith("http") &&
            !/logo|avatar|banner|icon/i.test(src) &&
            !seen.has(src) &&
            seen.add(src))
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
