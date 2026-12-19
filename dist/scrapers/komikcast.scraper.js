// Komikcast (komikcast.app) — fallback komik bahasa Indonesia saat
// Komiku/Komikindo kena Cloudflare. Terverifikasi 2026-12-19 dari
// Keira: search /?s=, detail /manga/<slug>, chapter
// /manga/<slug>/chapter/<n> dengan gambar CDN langsung di HTML.
import { parse } from "node-html-parser";
import getHTML from "../helpers/getHTML.js";
const baseUrl = "https://komikcast.app";
const text = (el) => (el?.text || "").replace(/\s+/g, " ").trim();
const imgSrc = (el) => el?.getAttribute("data-src") || el?.getAttribute("src") || "";
const komikcastScraper = {
    async search(keyword) {
        const html = await getHTML(baseUrl, `/manga?search=${encodeURIComponent(keyword)}`);
        const root = parse(html);
        const seen = new Set();
        return root
            .querySelectorAll("a[href*='/manga/']")
            .map((a) => {
            const href = a.getAttribute("href") || "";
            const slug = href.match(/\/manga\/([a-z0-9-]+)\/?$/)?.[1] || "";
            const card = a.closest("div, li, article");
            const img = card?.querySelector("img") || a.querySelector("img");
            return {
                title: text(card?.querySelector("h2, h3")) ||
                    img?.getAttribute("alt")?.replace(/\s+/g, " ").trim() ||
                    text(a),
                slug,
                poster: imgSrc(img) || null,
            };
        })
            .filter((c) => c.slug && c.title && !seen.has(c.slug) && seen.add(c.slug))
            .slice(0, 30);
    },
    /**
     * Katalog /manga?status=&genre[]=&sort=&page= — filter benar-
     * benar bekerja (terverifikasi 2026-12-19: sort=popular
     * mengurut ulang, status=completed disjoint dari latest,
     * genre[]=action memfilter, total halaman diekspos sumber).
     * 24 kartu/halaman. Kartu tidak memuat status/genres: status
     * diisi dari filter endpoint, genres dari genre yang diminta.
     */
    async getCatalog(opts) {
        const q = new URLSearchParams({ page: String(opts.page) });
        if (opts.sort)
            q.set("sort", opts.sort);
        if (opts.status)
            q.set("status", opts.status);
        if (opts.genreId)
            q.append("genre[]", opts.genreId);
        const html = await getHTML(baseUrl, `/manga?${q}`);
        const root = parse(html);
        let genreTitle = null;
        if (opts.genreId) {
            genreTitle =
                root
                    .querySelectorAll("select[name='genre[]'] option")
                    .find((o) => o.getAttribute("value") === opts.genreId)
                    ?.text.replace(/\s+/g, " ")
                    .trim() || null;
        }
        const seen = new Set();
        const mangaList = [];
        for (const card of root.querySelectorAll("article.system-content-card")) {
            const href = card.querySelector("h3 a")?.getAttribute("href") ||
                card.querySelector("a")?.getAttribute("href") ||
                "";
            const slug = href.match(/\/manga\/([a-z0-9-]+)\/?$/)?.[1];
            if (!slug || seen.has(slug))
                continue;
            const title = text(card.querySelector("h3"));
            if (!title)
                continue;
            seen.add(slug);
            const img = card.querySelector("img");
            const badge = text(card.querySelector(".system-badge"));
            const chapterLabel = text(card.querySelector(".system-entry-list__label"));
            const chapterHref = card.querySelector(".system-entry-list__item")?.getAttribute("href") || "";
            const chapterNum = Number(chapterLabel.match(/chapter\s*([\d.]+)/i)?.[1]) ||
                Number(chapterHref.match(/\/chapter\/([\d.]+)/)?.[1]) ||
                null;
            mangaList.push({
                title,
                slug,
                poster: imgSrc(img) || null,
                type: badge || null,
                status: opts.status === "ongoing"
                    ? "Ongoing"
                    : opts.status === "completed"
                        ? "Completed"
                        : null,
                latestChapter: chapterNum,
                genres: genreTitle ? [genreTitle] : [],
            });
        }
        if (!mangaList.length && opts.page === 1)
            throw new Error("Komikcast katalog kosong (markup berubah?)");
        const pages = root
            .querySelectorAll("a[href*='page=']")
            .map((a) => Number((a.getAttribute("href") || "").match(/[?&]page=(\d+)/)?.[1]))
            .filter((n) => Number.isFinite(n) && n > 0);
        const totalPages = pages.length ? Math.max(...pages, opts.page) : null;
        return {
            mangaList,
            hasNextPage: totalPages !== null && opts.page < totalPages,
            totalPages,
        };
    },
    /** Home = 4 potongan katalog asli. */
    async getHome() {
        const [popular, latest, ongoing, completed] = await Promise.all([
            this.getCatalog({ sort: "popular", page: 1 }),
            this.getCatalog({ sort: "latest_update", page: 1 }),
            this.getCatalog({ status: "ongoing", sort: "latest_update", page: 1 }),
            this.getCatalog({ status: "completed", sort: "latest_update", page: 1 }),
        ]);
        const slice = (r) => r.mangaList.slice(0, 12);
        return {
            popular: slice(popular),
            latest: slice(latest),
            ongoing: slice(ongoing),
            completed: slice(completed),
        };
    },
    /** Genre dari opsi filter katalog (109 genre, 2026-12-19). */
    async getGenres() {
        const html = await getHTML(baseUrl, "/manga");
        const root = parse(html);
        const genreList = root
            .querySelectorAll("select[name='genre[]'] option")
            .map((o) => ({
            title: o.text.replace(/\s+/g, " ").trim(),
            genreId: o.getAttribute("value") || "",
        }))
            .filter((g) => g.genreId && g.title);
        if (!genreList.length)
            throw new Error("Komikcast daftar genre kosong");
        return genreList;
    },
    async getMangaDetails(slug) {
        const html = await getHTML(baseUrl, `/manga/${slug}`);
        const root = parse(html);
        const seen = new Set();
        const chapters = root
            .querySelectorAll(`a[href*='/manga/${slug}/chapter/']`)
            .map((a) => {
            const num = Number((a.getAttribute("href") || "").match(/\/chapter\/([\d.]+)/)?.[1]);
            return { chapter: num, chapterSlug: `${slug}-chapter-${num}`, label: text(a) || `Chapter ${num}` };
        })
            .filter((c) => c.chapter > 0 && !seen.has(c.chapter) && seen.add(c.chapter))
            .sort((a, b) => a.chapter - b.chapter);
        return {
            title: text(root.querySelector("h1")) || slug.replace(/-/g, " "),
            slug,
            poster: imgSrc(root.querySelector("img")) || null,
            synopsis: text(root.querySelector("p")) || null,
            genres: root
                .querySelectorAll("a[href*='/genre/']")
                .map((a) => text(a))
                .filter(Boolean),
            totalChapters: chapters.length,
            chapters,
        };
    },
    async getChapterImages(slug, chapter) {
        const html = await getHTML(baseUrl, `/manga/${slug}/chapter/${chapter}`);
        const root = parse(html);
        const seen = new Set();
        const images = root
            .querySelectorAll("img")
            .map((img) => imgSrc(img))
            .filter((src) => src.startsWith("http") &&
            /\.(jpe?g|png|webp)/i.test(src) &&
            !/logo|avatar|poster|thumbnail/i.test(src) &&
            !seen.has(src) &&
            seen.add(src))
            .map((url, i) => ({ page: i + 1, url }));
        return {
            chapterSlug: `${slug}-chapter-${chapter}`,
            chapter,
            title: text(root.querySelector("h1")) || `${slug} chapter ${chapter}`,
            images,
        };
    },
};
export default komikcastScraper;
