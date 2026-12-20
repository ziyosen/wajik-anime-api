// Westmanga (v1.westmanga.top) — sumber komik umum kedua, digabung
// katalognya dengan Komikcast (keputusan Bos 2026-12-21: bukan cuma
// cadangan). Pola terverifikasi: katalog /contents?page=&q=,
// genre /contents?genre[]=<id numerik>, detail /comic/<slug>,
// chapter /view/<slug>-chapter-<n>[-bahasa-indonesia],
// gambar /img/<slug>/chapter-<n>/<uuid>.webp, cover /img/covers/.
import { parse } from "node-html-parser";
import getHTML from "../helpers/getHTML.js";
const baseUrl = "https://v1.westmanga.top";
/* Railway kena Cloudflare Westmanga; relay Camoucat di VM Animeku
   tembus. Coba langsung dulu, gagal -> relay (allowlist path). */
async function westHTML(path) {
    try {
        return await getHTML(baseUrl, path);
    }
    catch {
        return getHTML("https://animeku.xinquins.de5.net", `/west-relay?path=${encodeURIComponent(path)}`);
    }
}
const text = (el) => (el?.text || "").replace(/\s+/g, " ").trim();
const abs = (u) => (u.startsWith("http") ? u : baseUrl + (u.startsWith("/") ? u : "/" + u));
// Genre id Westmanga yang terverifikasi dari tautan detail/katalog.
// Ecchi(14) sengaja TIDAK dipetakan: jangan masuk katalog umum.
export const WEST_GENRE_IDS = {
    adventure: 4, comedy: 5, drama: 6, fantasy: 7, "martial-arts": 8,
    "school-life": 9, school: 9, shounen: 10, "slice-of-life": 11,
    action: 13, romance: 15, harem: 17, seinen: 18, isekai: 20,
    mystery: 30, monsters: 91, monster: 91, tragedy: 92, shoujo: 110,
};
function parseCards(html) {
    const root = parse(html);
    const seen = new Set();
    const out = [];
    for (const a of root.querySelectorAll("a[href^='/comic/']")) {
        const slug = (a.getAttribute("href") || "").match(/^\/comic\/([a-z0-9-]+)\/?$/)?.[1];
        if (!slug || seen.has(slug))
            continue;
        const img = a.querySelector("img");
        const card = a.closest("div");
        const title = img?.getAttribute("alt")?.trim() ||
            text(card?.querySelector("p")) ||
            text(a);
        if (!title || title.length < 2)
            continue;
        // Kartu katalog punya cover; tautan chat/teks tanpa cover dilewati
        // kecuali judulnya persis alt cover di kartu lain (sudah dedupe).
        if (!img && !card?.querySelector("img"))
            continue;
        seen.add(slug);
        const scope = (a.parentNode?.parentNode || card);
        const scopeText = text(scope);
        const ch = Number(scopeText.match(/CH\s*([\d.]+)/i)?.[1]) || null;
        const flag = scope?.querySelector("img[alt='KR'], img[alt='JP'], img[alt='CN']")
            ?.getAttribute("alt");
        out.push({
            title,
            slug,
            poster: img ? abs(img.getAttribute("src") || "") : null,
            type: flag === "KR" ? "Manhwa" : flag === "JP" ? "Manga" : flag === "CN" ? "Manhua" : null,
            status: null,
            latestChapter: ch,
            genres: [],
        });
    }
    return out;
}
const westmangaScraper = {
    async getCatalog(opts) {
        const q = new URLSearchParams();
        if (opts.page > 1)
            q.set("page", String(opts.page));
        if (opts.query)
            q.set("q", opts.query);
        if (opts.genreId && WEST_GENRE_IDS[opts.genreId])
            q.append("genre[]", String(WEST_GENRE_IDS[opts.genreId]));
        const html = await westHTML(`/contents${q.toString() ? "?" + q : ""}`);
        const mangaList = parseCards(html);
        if (!mangaList.length && opts.page === 1 && !opts.query)
            throw new Error("Westmanga katalog kosong (markup berubah/CF?)");
        return { mangaList, hasNextPage: mangaList.length >= 20, totalPages: null };
    },
    async search(keyword) {
        const r = await this.getCatalog({ page: 1, query: keyword });
        return r.mangaList.slice(0, 30).map((c) => ({
            title: c.title, slug: c.slug, poster: c.poster,
            type: c.type, latestChapter: c.latestChapter,
        }));
    },
    async getMangaDetails(slug) {
        const html = await westHTML(`/comic/${slug}`);
        const root = parse(html);
        const title = text(root.querySelector("h1")) || slug.replace(/-/g, " ");
        const seen = new Set();
        const chapters = root
            .querySelectorAll(`a[href^='/view/${slug}-chapter-']`)
            .map((a) => {
            const href = a.getAttribute("href") || "";
            const m = href.match(/-chapter-(\d+(?:-\d+)?)(?:-bahasa-indonesia)?\/?$/);
            const num = m ? Number(m[1].replace("-", ".")) : NaN;
            return { chapter: num, chapterSlug: `${slug}-chapter-${num}`, label: `Chapter ${num}` };
        })
            .filter((c) => c.chapter > 0 && !seen.has(c.chapter) && seen.add(c.chapter))
            .sort((a, b) => a.chapter - b.chapter);
        const genres = [
            ...new Set(root.querySelectorAll("a[href*='genre']").map((a) => text(a)).filter(Boolean)),
        ].filter((g) => !/ecchi/i.test(g));
        const bodyText = text(root);
        const status = /Status:\s*(ongoing|completed)/i.exec(bodyText)?.[1];
        const cover = root.querySelector("img[src*='/covers/']")?.getAttribute("src");
        // Sinopsis: paragraf terpanjang sebelum daftar chapter.
        const synopsis = root.querySelectorAll("p").map((p) => text(p))
            .filter((t) => t.length > 60 && !/westmanga|chapter/i.test(t))
            .sort((a, b) => b.length - a.length)[0] || null;
        return {
            title, slug,
            poster: cover ? abs(cover) : null,
            synopsis, genres,
            type: null,
            status: status ? status[0].toUpperCase() + status.slice(1).toLowerCase() : null,
            author: null,
            totalChapters: chapters.length,
            chapters,
        };
    },
    async getChapterImages(chapterSlug) {
        const m = chapterSlug.match(/^(.+)-chapter-(\d+(?:[.-]\d+)?)$/);
        if (!m)
            throw Object.assign(new Error("chapterSlug tidak dikenal"), { status: 400 });
        const slug = m[1];
        const num = Number(m[2].replace("-", "."));
        const numVariants = [...new Set([
                m[2].replace(".", "-"), String(num).replace(".", "-"),
                String(Math.floor(num)).padStart(2, "0"),
            ])];
        let lastErr = null;
        for (const n of numVariants) {
            for (const suffix of ["", "-bahasa-indonesia"]) {
                try {
                    const html = await westHTML(`/view/${slug}-chapter-${n}${suffix}`);
                    const root = parse(html);
                    const seen = new Set();
                    const images = root.querySelectorAll("img")
                        .map((img) => img.getAttribute("data-src") || img.getAttribute("src") || "")
                        .filter((src) => src.includes(`/img/${slug}/`) && !seen.has(src) && seen.add(src))
                        .map((url, i) => ({ page: i + 1, url: abs(url) }));
                    if (images.length)
                        return {
                            chapterSlug, chapter: num,
                            title: text(root.querySelector("h1")) || `${slug} chapter ${num}`,
                            images,
                        };
                }
                catch (e) {
                    lastErr = e;
                }
            }
        }
        throw lastErr ?? new Error("Westmanga chapter tidak ditemukan");
    },
};
export default westmangaScraper;
