// Westmanga (v1.westmanga.top) — sumber komik umum kedua, digabung
// katalognya dengan Komikcast (keputusan Bos 2026-12-21: bukan cuma
// cadangan). Pola terverifikasi: katalog /contents?page=&q=,
// genre /contents?genre[]=<id numerik>, detail /comic/<slug>,
// chapter /view/<slug>-chapter-<n>[-bahasa-indonesia],
// gambar /img/<slug>/chapter-<n>/<uuid>.webp, cover /img/covers/.
import { parse, type HTMLElement } from "node-html-parser";
import getHTML from "@helpers/getHTML.js";
import type { IKomikuCatalogCard } from "@interfaces/komiku.interface.js";

const baseUrl = "https://v1.westmanga.top";
/* Westmanga SPA: fetch langsung (Railway/Keira) dibalas 200 shell
   kosong ~14KB tanpa kartu (API /api/contents butuh token anti-bot
   browser, 403 "perlu dimuat ulang"), BUKAN error — jadi sukses
   kosong itu wajib dideteksi, kalau tidak relay tidak pernah dicoba
   dan gabungan diam-diam hanya Komikcast (terbukti 2026-12-21:
   search mumu 1,2s source komikcast, mumu-tiada-tanding hilang).
   HTML ter-render relay Camoucat VM Animeku >130KB berisi
   /comic//view//img/. Relay di domain Animeku = VM aktif rotasi
   (parity server.mjs kedua VM), cache+singleflight di sini dan di
   relay supaya spawn browser tidak berulang per request. */
const rendered = (html: string) =>
  html.length > 30000 && !html.includes("Just a moment");
const westCache = new Map<string, { at: number; html: string }>();
const westInflight = new Map<string, Promise<string>>();
async function westHTML(path: string): Promise<string> {
  const hit = westCache.get(path);
  if (hit && Date.now() - hit.at < 1800000) return hit.html;
  const flying = westInflight.get(path);
  if (flying) return flying;
  const job = (async () => {
    /* Relay dulu: fetch langsung dari Railway terbukti cuma shell
       kosong, dan getHTML bisa retry 3x25 dtk sebelum relay dicoba
       — itu penyumbang delay dingin puluhan detik (2026-12-21).
       Langsung hanya cadangan kalau relay gagal. */
    try {
      const res = await fetch(
        `https://animeku.xinquins.de5.net/west-relay?path=${encodeURIComponent(path)}`,
        { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36" },
          signal: AbortSignal.timeout(100000) },
      );
      const html = await res.text();
      if (res.ok && rendered(html)) return html;
      throw new Error(`Westmanga relay gagal (${res.status}, ${html.length}B)`);
    } catch (relayErr) {
      const direct = await getHTML(baseUrl, path).catch(() => "");
      if (rendered(direct)) return direct;
      throw relayErr;
    }
  })();
  westInflight.set(path, job);
  try {
    const html = await job;
    westCache.set(path, { at: Date.now(), html });
    return html;
  } finally {
    westInflight.delete(path);
  }
}
const text = (el?: HTMLElement | null) => (el?.text || "").replace(/\s+/g, " ").trim();
const abs = (u: string) => (u.startsWith("http") ? u : baseUrl + (u.startsWith("/") ? u : "/" + u));

// Genre id Westmanga yang terverifikasi dari tautan detail/katalog.
// Ecchi(14) sengaja TIDAK dipetakan: jangan masuk katalog umum.
export const WEST_GENRE_IDS: Record<string, number> = {
  adventure: 4, comedy: 5, drama: 6, fantasy: 7, "martial-arts": 8,
  "school-life": 9, school: 9, shounen: 10, "slice-of-life": 11,
  action: 13, romance: 15, harem: 17, seinen: 18, isekai: 20,
  mystery: 30, monsters: 91, monster: 91, tragedy: 92, shoujo: 110,
};

function parseCards(html: string): IKomikuCatalogCard[] {
  const root = parse(html) as unknown as HTMLElement;
  const seen = new Set<string>();
  const out: IKomikuCatalogCard[] = [];
  for (const a of root.querySelectorAll("a[href^='/comic/']")) {
    const slug = (a.getAttribute("href") || "").match(/^\/comic\/([a-z0-9-]+)\/?$/)?.[1];
    if (!slug || seen.has(slug)) continue;
    const img = a.querySelector("img");
    const card = a.closest("div") as HTMLElement | null;
    const title =
      img?.getAttribute("alt")?.trim() ||
      text(card?.querySelector("p")) ||
      text(a);
    if (!title || title.length < 2) continue;
    // Kartu katalog punya cover; tautan chat/teks tanpa cover dilewati
    // kecuali judulnya persis alt cover di kartu lain (sudah dedupe).
    if (!img && !card?.querySelector("img")) continue;
    seen.add(slug);
    const scope = (a.parentNode?.parentNode || card) as HTMLElement | null;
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
  async getCatalog(opts: { page: number; genreId?: string; query?: string }) {
    // Genre tak terpetakan: kosong jujur, jangan katalog umum nyasar
    // masuk halaman genre (termasuk genre dewasa/ecchi).
    if (opts.genreId && !WEST_GENRE_IDS[opts.genreId])
      return { mangaList: [], hasNextPage: false, totalPages: null as number | null };
    const q = new URLSearchParams();
    if (opts.page > 1) q.set("page", String(opts.page));
    if (opts.query) q.set("q", opts.query);
    if (opts.genreId && WEST_GENRE_IDS[opts.genreId])
      q.append("genre[]", String(WEST_GENRE_IDS[opts.genreId]));
    const html = await westHTML(`/contents${q.toString() ? "?" + q : ""}`);
    const mangaList = parseCards(html);
    if (!mangaList.length && opts.page === 1 && !opts.query)
      throw new Error("Westmanga katalog kosong (markup berubah/CF?)");
    return { mangaList, hasNextPage: mangaList.length >= 20, totalPages: null as number | null };
  },

  async search(keyword: string) {
    const r = await this.getCatalog({ page: 1, query: keyword });
    return r.mangaList.slice(0, 30).map((c) => ({
      title: c.title, slug: c.slug, poster: c.poster,
      type: c.type, latestChapter: c.latestChapter,
    }));
  },

  async getMangaDetails(slug: string) {
    const html = await westHTML(`/comic/${slug}`);
    const root = parse(html) as unknown as HTMLElement;
    const title = text(root.querySelector("h1")) || slug.replace(/-/g, " ");
    const seen = new Set<number>();
    const chapters = root
      .querySelectorAll(`a[href^='/view/${slug}-chapter-']`)
      .map((a) => {
        const href = a.getAttribute("href") || "";
        const m = href.match(/-chapter-(\d+(?:-\d+)?)(?:-bahasa-indonesia)?\/?$/);
        const num = m ? Number(m[1]!.replace("-", ".")) : NaN;
        return { chapter: num, chapterSlug: `${slug}-chapter-${num}`, label: `Chapter ${num}` };
      })
      .filter((c) => c.chapter > 0 && !seen.has(c.chapter) && seen.add(c.chapter))
      .sort((a, b) => a.chapter - b.chapter);
    const genres = [
      ...new Set(
        root.querySelectorAll("a[href*='genre']").map((a) => text(a)).filter(Boolean),
      ),
    ].filter((g) => !/ecchi/i.test(g));
    const bodyText = text(root);
    const status = /Status:\s*(ongoing|completed)/i.exec(bodyText)?.[1];
    const cover = root.querySelector("img[src*='/covers/']")?.getAttribute("src");
    // Sinopsis: paragraf terpanjang sebelum daftar chapter.
    const synopsis =
      root.querySelectorAll("p").map((p) => text(p))
        .filter((t) => t.length > 60 && !/westmanga|chapter/i.test(t))
        .sort((a, b) => b.length - a.length)[0] || null;
    return {
      title, slug,
      poster: cover ? abs(cover) : null,
      synopsis, genres,
      type: null as string | null,
      status: status ? status[0]!.toUpperCase() + status.slice(1).toLowerCase() : null,
      author: null as string | null,
      totalChapters: chapters.length,
      chapters,
    };
  },

  async getChapterImages(chapterSlug: string) {
    const m = chapterSlug.match(/^(.+)-chapter-(\d+(?:[.-]\d+)?)$/);
    if (!m) throw Object.assign(new Error("chapterSlug tidak dikenal"), { status: 400 });
    const slug = m[1]!;
    const num = Number(m[2]!.replace("-", "."));
    const numVariants = [...new Set([
      m[2]!.replace(".", "-"), String(num).replace(".", "-"),
      String(Math.floor(num)).padStart(2, "0"),
    ])];
    let lastErr: unknown = null;
    for (const n of numVariants) {
      for (const suffix of ["", "-bahasa-indonesia"]) {
        try {
          const html = await westHTML(`/view/${slug}-chapter-${n}${suffix}`);
          const root = parse(html) as unknown as HTMLElement;
          const seen = new Set<string>();
          const images = root.querySelectorAll("img")
            .map((img) => img.getAttribute("data-src") || img.getAttribute("src") || "")
            .filter((src) =>
              src.includes(`/img/${slug}/`) && !seen.has(src) && seen.add(src))
            .map((url, i) => ({ page: i + 1, url: abs(url) }));
          if (images.length)
            return {
              chapterSlug, chapter: num,
              title: text(root.querySelector("h1")) || `${slug} chapter ${num}`,
              images,
            };
        } catch (e) { lastErr = e; }
      }
    }
    throw lastErr ?? new Error("Westmanga chapter tidak ditemukan");
  },
};

export default westmangaScraper;
