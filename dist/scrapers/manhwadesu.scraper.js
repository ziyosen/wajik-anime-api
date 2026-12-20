// Manhwadesu (manhwadesu.email) — KHUSUS 18+ (Bos 2026-12-21).
// Seluruh situs dewasa: hasil scraper ini TIDAK BOLEH masuk katalog
// umum/search umum/genre umum. Hanya endpoint /komiku/dewasa/*.
// Pola: katalog /komik/, detail /komik/<slug>/, chapter
// /<slug>-chapter-<n>/, poster wp-content/uploads/images/thumbs/.
import { parse } from "node-html-parser";
import getHTML from "../helpers/getHTML.js";
const baseUrl = "https://manhwadesu.email";
async function mdHTML(path) {
    try {
        return await getHTML(baseUrl, path);
    }
    catch {
        return getHTML("https://animeku.xinquins.de5.net", `/md-relay?path=${encodeURIComponent(path)}`);
    }
}
const text = (el) => (el?.text || "").replace(/\s+/g, " ").trim();
const abs = (u) => (u.startsWith("http") ? u : baseUrl + (u.startsWith("/") ? u : "/" + u));
function parseCards(html) {
    const root = parse(html);
    const seen = new Set();
    const out = [];
    for (const a of root.querySelectorAll("a[href*='/komik/']")) {
        const slug = (a.getAttribute("href") || "").match(/\/komik\/([a-z0-9-]+)\/?$/)?.[1];
        if (!slug || seen.has(slug))
            continue;
        const card = a.closest("div, li, article");
        const img = card?.querySelector("img") || a.querySelector("img");
        const title = text(card?.querySelector("h2, h3, h4")) ||
            img?.getAttribute("alt")?.trim() || text(a);
        if (!title || title.length < 2)
            continue;
        seen.add(slug);
        const scopeText = text(card);
        out.push({
            title, slug,
            poster: img ? abs(img.getAttribute("data-src") || img.getAttribute("src") || "") : null,
            type: /\bManhwa\b/.test(scopeText) ? "Manhwa" : /\bManga\b/.test(scopeText) ? "Manga" : null,
            status: /Completed/i.test(scopeText) ? "Completed" : /Ongoing/i.test(scopeText) ? "Ongoing" : null,
            latestChapter: Number(scopeText.match(/Chapter\s*([\d.]+)/i)?.[1]) || null,
            genres: [],
        });
    }
    return out;
}
const manhwadesuScraper = {
    async getCatalog(page) {
        const path = page > 1 ? `/komik/page/${page}/` : "/komik/";
        let html;
        try {
            html = await mdHTML(path);
        }
        catch {
            html = await mdHTML(page > 1 ? `/?page=${page}` : "/");
        }
        const mangaList = parseCards(html);
        if (!mangaList.length)
            throw new Error("Manhwadesu katalog kosong (CF/markup?)");
        return { mangaList, hasNextPage: mangaList.length >= 10, totalPages: null };
    },
    async search(keyword) {
        const html = await mdHTML(`/?s=${encodeURIComponent(keyword)}`);
        return parseCards(html).slice(0, 30);
    },
    async getMangaDetails(slug) {
        const html = await mdHTML(`/komik/${slug}/`);
        const root = parse(html);
        const title = text(root.querySelector("h1")) || slug.replace(/-/g, " ");
        const seen = new Set();
        const chapters = root.querySelectorAll("a[href*='-chapter-']")
            .map((a) => {
            const href = a.getAttribute("href") || "";
            const m = href.match(new RegExp(`/${slug}-chapter-([\\d.-]+)/?$`));
            const num = m ? Number(m[1].replace(/-bahasa.*$/, "").replace("-", ".")) : NaN;
            return { chapter: num, chapterSlug: `${slug}-chapter-${num}`, label: `Chapter ${num}` };
        })
            .filter((c) => c.chapter > 0 && !seen.has(c.chapter) && seen.add(c.chapter))
            .sort((a, b) => a.chapter - b.chapter);
        const genres = [...new Set(root.querySelectorAll("a[href*='/genres/']").map((a) => text(a)).filter(Boolean))];
        const cover = root.querySelector("img[src*='thumbs'], img[data-src*='thumbs']");
        const synopsis = root.querySelectorAll("p").map((p) => text(p))
            .filter((t) => t.length > 60).sort((a, b) => b.length - a.length)[0] || null;
        const bodyText = text(root);
        return {
            title, slug, adult: true,
            poster: cover ? abs(cover.getAttribute("data-src") || cover.getAttribute("src") || "") : null,
            synopsis, genres,
            type: /\bManhwa\b/.test(bodyText) ? "Manhwa" : /\bManga\b/.test(bodyText) ? "Manga" : null,
            status: /Completed/i.test(bodyText) ? "Completed" : "Ongoing",
            author: null,
            totalChapters: chapters.length, chapters,
        };
    },
    async getChapterImages(chapterSlug) {
        const m = chapterSlug.match(/^(.+)-chapter-(\d+(?:[.-]\d+)?)$/);
        if (!m)
            throw Object.assign(new Error("chapterSlug tidak dikenal"), { status: 400 });
        const slug = m[1];
        const num = Number(m[2].replace("-", "."));
        const variants = [...new Set([m[2], String(num), m[2].replace(".", "-")])];
        let lastErr = null;
        for (const n of variants) {
            try {
                const html = await mdHTML(`/${slug}-chapter-${n}/`);
                const root = parse(html);
                const seen = new Set();
                const images = root.querySelectorAll("img")
                    .map((img) => img.getAttribute("data-src") || img.getAttribute("data-lazy-src") || img.getAttribute("src") || "")
                    .filter((src) => src.startsWith("http") && /wp-content\/uploads/.test(src) &&
                    !/thumbs|logo|banner|animuse|gilakomik/i.test(src) &&
                    !seen.has(src) && seen.add(src))
                    .map((url, i) => ({ page: i + 1, url }));
                if (images.length)
                    return { chapterSlug, chapter: num,
                        title: text(root.querySelector("h1")) || `${slug} chapter ${num}`, images };
            }
            catch (e) {
                lastErr = e;
            }
        }
        throw lastErr ?? new Error("Manhwadesu chapter tidak ditemukan");
    },
};
export default manhwadesuScraper;
