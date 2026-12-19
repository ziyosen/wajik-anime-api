// Komikcast (komikcast.app) — fallback komik bahasa Indonesia saat
// Komiku/Komikindo kena Cloudflare. Terverifikasi 2026-12-19 dari
// Keira: search /?s=, detail /manga/<slug>, chapter
// /manga/<slug>/chapter/<n> dengan gambar CDN langsung di HTML.
import { parse, type HTMLElement } from "node-html-parser";
import getHTML from "@helpers/getHTML.js";

const baseUrl = "https://komikcast.app";
const text = (el?: HTMLElement | null) => (el?.text || "").replace(/\s+/g, " ").trim();
const imgSrc = (el?: HTMLElement | null) =>
  el?.getAttribute("data-src") || el?.getAttribute("src") || "";

const komikcastScraper = {
  async search(keyword: string) {
    const html = await getHTML(baseUrl, `/manga?search=${encodeURIComponent(keyword)}`);
    const root = parse(html) as unknown as HTMLElement;
    const seen = new Set<string>();
    return root
      .querySelectorAll("a[href*='/manga/']")
      .map((a) => {
        const href = a.getAttribute("href") || "";
        const slug = href.match(/\/manga\/([a-z0-9-]+)\/?$/)?.[1] || "";
        const card = a.closest("div, li, article") as HTMLElement | null;
        const img = card?.querySelector("img") || a.querySelector("img");
        return {
          title:
            text(card?.querySelector("h2, h3")) ||
            img?.getAttribute("alt")?.replace(/\s+/g, " ").trim() ||
            text(a),
          slug,
          poster: imgSrc(img) || null,
        };
      })
      .filter((c) => c.slug && c.title && !seen.has(c.slug) && seen.add(c.slug))
      .slice(0, 30);
  },

  async getMangaDetails(slug: string) {
    const html = await getHTML(baseUrl, `/manga/${slug}`);
    const root = parse(html) as unknown as HTMLElement;
    const seen = new Set<number>();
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

  async getChapterImages(slug: string, chapter: number) {
    const html = await getHTML(baseUrl, `/manga/${slug}/chapter/${chapter}`);
    const root = parse(html) as unknown as HTMLElement;
    const seen = new Set<string>();
    const images = root
      .querySelectorAll("img")
      .map((img) => imgSrc(img))
      .filter(
        (src) =>
          src.startsWith("http") &&
          /\.(jpe?g|png|webp)/i.test(src) &&
          !/logo|avatar|poster|thumbnail/i.test(src) &&
          !seen.has(src) &&
          seen.add(src)
      )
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
