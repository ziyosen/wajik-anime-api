// MwLand (beta.mwland.my) — KHUSUS 18+ pengganti Manhwadesu
// (Bos 2026-12-21: Manhwadesu + Komikpoi gambar chapter diblokir/
// mati dari server; MwLand katalog/detail/chapter terbukti 200 dari
// VM, gambar imgx-land.gmbr.pro 200 dari VM lewat proxy /img UI).
// Seluruh situs dewasa: hasil TIDAK BOLEH masuk katalog umum.
// Hanya endpoint /komiku/dewasa/*.
// Pola: katalog /, /?tipe=manhwa|manga, detail /komik/<id-slug>,
// chapter /baca/<id-slug>/chapter-<n>, search /cari?q=.
import { parse, type HTMLElement } from "node-html-parser";
import getHTML from "@helpers/getHTML.js";
import type { IKomikuCatalogCard } from "@interfaces/komiku.interface.js";

const baseUrl = "https://beta.mwland.my";
async function mwHTML(path: string): Promise<string> {
  try { return await getHTML(baseUrl, path); }
  catch {
    // Relay VM aktif (plain fetch di server.mjs UI): egress VM
    // terbukti tembus MwLand saat Railway/Keira diblokir.
    return getHTML("https://animeku.xinquins.de5.net",
      `/mw-relay?path=${encodeURIComponent(path)}`);
  }
}
const text = (el?: HTMLElement | null) => (el?.text || "").replace(/\s+/g, " ").trim();
const abs = (u: string) => (u.startsWith("http") ? u : baseUrl + (u.startsWith("/") ? u : "/" + u));

function parseCards(html: string): IKomikuCatalogCard[] {
  const root = parse(html) as unknown as HTMLElement;
  const seen = new Set<string>();
  const seenCard = new Set<string>();
  const out: IKomikuCatalogCard[] = [];
  for (const a of root.querySelectorAll("a[href^='/komik/']")) {
    const slug = (a.getAttribute("href") || "").match(/^\/komik\/(\d+-[a-z0-9-]+)$/)?.[1];
    if (!slug || seen.has(slug)) continue;
    // Halaman genre: anchor itu sendiri kartunya (.bm-card, judul+
    // poster di dalam anchor). JANGAN naik ke div/li terdekat —
    // itu container grid, semua kartu jadi judul/poster kartu
    // pertama (Bos 2026-12-21: semua genre dobel semua).
    // Home memakai article; anchor tanpa img/judul baru fallback
    // ke article, tidak pernah ke div grid.
    const anchorHasCard = !!(a.querySelector("img") || a.querySelector("h2, h3, h4"));
    const card = (anchorHasCard ? a : a.closest("article")) as HTMLElement | null;
    if (!card) continue;
    const img = card.querySelector("img[alt]") || card.querySelector("img");
    const title = (
      text(card.querySelector(".bm-card__title, .bm-row__title, h2, h3, h4")) ||
      img?.getAttribute("alt")?.trim() || ""
    ).replace(/^Sampul\s+/i, "");
    if (!title || title.length < 2) continue;
    // Pengaman dedupe: judul+poster sama persis = kartu dobel.
    const posterKey = img?.getAttribute("src") || "";
    const cardKey = `${title.toLowerCase()}|${posterKey}`;
    if (posterKey && seenCard.has(cardKey)) continue;
    seen.add(slug); seenCard.add(cardKey);
    const scopeText = text(card);
    const meta = scopeText.match(/(?:Adult|Mature|Romance|Drama|Comedy|Action|Fantasy)[^·]*·\s*([A-Za-z][A-Za-z ]*?)(?:Ch\.|$)/);
    out.push({
      title, slug,
      poster: img ? abs(img.getAttribute("src") || "") : null,
      type: /\bManhwa\b/.test(scopeText) ? "Manhwa" : /\bManga\b/.test(scopeText) ? "Manga" : /\bManhua\b/.test(scopeText) ? "Manhua" : null,
      status: /Completed|Tamat/i.test(scopeText) ? "Completed" : /Ongoing/i.test(scopeText) ? "Ongoing" : null,
      latestChapter: Number(scopeText.match(/Ch\.\s*([\d.]+)/)?.[1]) || null,
      genres: meta ? [meta[1]!.trim()] : [],
    });
  }
  return out;
}

const mwlandScraper = {
  async getCatalog(page: number) {
    // Halaman 18+ Bos: Komik Update + Trending + Manhwa + Manga +
    // Genre dalam satu respons; gabung home + tipe manhwa/manga.
    const homeMix = async () => {
      const lists = await Promise.allSettled(
        ["/", "/?tipe=manhwa", "/?tipe=manga"].map((p) => mwHTML(p)));
      const seen = new Set<string>();
      const out: IKomikuCatalogCard[] = [];
      for (const r of lists) {
        if (r.status !== "fulfilled") continue;
        for (const c of parseCards(r.value)) {
          if (seen.has(c.slug)) continue;
          seen.add(c.slug); out.push(c);
        }
      }
      return out;
    };
    if (page <= 1) {
      const mangaList = await homeMix();
      if (!mangaList.length) throw new Error("MwLand katalog kosong (CF/markup?)");
      return { mangaList, hasNextPage: true, totalPages: null as number | null };
    }
    // MwLand mengabaikan ?page= di home (page 1/2/3/50 identik,
    // audit 2026-12-21) — katalog /jelajah memakai /page/N
    // (24/hal, overlap antar halaman 0). API page 2 = jelajah 1,
    // dst, disaring dari slug halaman 1 supaya Muat Lagi tidak
    // menempel dobel; semua judul jelajah tetap terjangkau.
    const upstream = page - 1;
    const [html, first] = await Promise.all([
      mwHTML(upstream > 1 ? `/jelajah/page/${upstream}` : "/jelajah"),
      homeMix(),
    ]);
    const firstSlugs = new Set(first.map((c) => c.slug));
    const mangaList = parseCards(html).filter((c) => !firstSlugs.has(c.slug));
    if (!mangaList.length && upstream > 2)
      throw new Error("MwLand katalog kosong (CF/markup?)");
    const total = Number(html.match(/([\d.]+)\s+cerita/)?.[1]?.replace(/\./g, "")) || 0;
    return {
      mangaList,
      hasNextPage: html.includes(`/jelajah/page/${upstream + 1}`),
      totalPages: total ? 1 + Math.ceil(total / 24) : null,
    };
  },

  async getGenres() {
    // Semua genre MwLand dari /jelajah/genre (Bos 2026-12-21:
    // genre 18+ kurang lengkap — sebelumnya UI hanya menampilkan
    // genre yang kebetulan ada di kartu katalog). Teks tautan
    // "Nama 1.234" = nama + jumlah judul.
    const html = await mwHTML("/jelajah/genre");
    const root = parse(html) as unknown as HTMLElement;
    const byId = new Map<string, { genreId: string; title: string; count: number }>();
    for (const a of root.querySelectorAll("a[href^='/jelajah/genre/']")) {
      const genreId = (a.getAttribute("href") || "").match(/^\/jelajah\/genre\/([a-z0-9-]+)$/)?.[1];
      if (!genreId) continue;
      const m = text(a).match(/^(.*?)\s*([\d.]+)$/);
      const title = (m ? m[1]! : text(a)).trim();
      const count = m ? Number(m[2]!.replace(/\./g, "")) || 0 : 0;
      if (!title) continue;
      const prev = byId.get(genreId);
      if (!prev || count > prev.count) byId.set(genreId, { genreId, title, count });
    }
    const genreList = [...byId.values()].sort((a, b) => b.count - a.count);
    if (!genreList.length) throw new Error("MwLand genre kosong (CF/markup?)");
    return genreList;
  },

  async getGenreCatalog(genreId: string, page: number) {
    const path = page > 1
      ? `/jelajah/genre/${genreId}/page/${page}`
      : `/jelajah/genre/${genreId}`;
    const html = await mwHTML(path);
    const mangaList = parseCards(html);
    if (!mangaList.length) throw new Error("MwLand genre katalog kosong");
    const hasNextPage = html.includes(`/jelajah/genre/${genreId}/page/${page + 1}`);
    return { mangaList, hasNextPage, totalPages: null as number | null };
  },

  async search(keyword: string) {
    const html = await mwHTML(`/cari?q=${encodeURIComponent(keyword)}`);
    return parseCards(html).slice(0, 30);
  },

  async getMangaDetails(slug: string) {
    const html = await mwHTML(`/komik/${slug}`);
    const root = parse(html) as unknown as HTMLElement;
    const title = (text(root.querySelector("h1")) || slug.replace(/^\d+-/, "").replace(/-/g, " "))
      .replace(/\s*-\s*Daftar Chapter.*$/i, "");
    const seen = new Set<number>();
    let chapters = root.querySelectorAll(`a[href^='/baca/${slug}/chapter-']`)
      .map((a) => {
        const num = Number((a.getAttribute("href") || "").match(/chapter-([\d.]+)$/)?.[1]);
        return { chapter: num, chapterSlug: `${slug}-chapter-${num}`, label: `Chapter ${num}` };
      })
      .filter((c) => c.chapter > 0 && !seen.has(c.chapter) && seen.add(c.chapter))
      .sort((a, b) => a.chapter - b.chapter);
    // HTML detail hanya menampilkan 20 chapter terbaru + chapter 1
    // ("20 dari 64 chapter ditampilkan", Bos 2026-12-21: chapter
    // tengah tidak muncul). Daftar lengkap ada di endpoint client
    // sumber /api/komik/<slug-tanpa-id>/chapters -> {total,
    // chapters:[[id,"64",postedAt],...]}. Gagal ambil = tetap
    // daftar HTML, jangan gagalkan detail.
    try {
      const bare = slug.replace(/^\d+-/, "");
      const raw = await mwHTML(`/api/komik/${bare}/chapters`);
      const parsed = JSON.parse(raw) as { chapters?: [unknown, string, unknown][] };
      const full = (parsed.chapters || [])
        .map((row) => Number(row?.[1]))
        .filter((num) => Number.isFinite(num) && num > 0)
        .map((num) => ({ chapter: num, chapterSlug: `${slug}-chapter-${num}`, label: `Chapter ${num}` }));
      if (full.length > chapters.length) {
        const dedup = new Map(full.map((c) => [c.chapter, c]));
        chapters = [...dedup.values()].sort((a, b) => a.chapter - b.chapter);
      }
    } catch { /* fallback daftar HTML */ }
    const genres = [...new Set(
      root.querySelectorAll("a[href^='/jelajah/genre/']").map((a) => text(a)).filter(Boolean))];
    const cover = root.querySelector("img[src*='thumbnail']");
    const synopsis = text(root.querySelector(".pub-synopsis")) || null;
    const bodyText = text(root);
    return {
      title, slug, adult: true,
      poster: cover ? abs(cover.getAttribute("src") || "") : null,
      synopsis, genres,
      type: /\bManhwa\b/.test(bodyText) ? "Manhwa" : /\bManga\b/.test(bodyText) ? "Manga" : null,
      status: /Completed|Tamat/i.test(bodyText) ? "Completed" : "Ongoing",
      author: null as string | null,
      totalChapters: chapters.length, chapters,
    };
  },

  async getChapterImages(chapterSlug: string) {
    const m = chapterSlug.match(/^(\d+-[a-z0-9-]+)-chapter-(\d+(?:\.\d+)?)$/);
    if (!m) throw Object.assign(new Error("chapterSlug tidak dikenal"), { status: 400 });
    const slug = m[1]!; const num = Number(m[2]);
    // Chapter desimal di sumber memakai strip: chapter-11-5,
    // bukan chapter-11.5 (404 -> API 500, Bos 2026-12-21).
    const html = await mwHTML(`/baca/${slug}/chapter-${m[2]!.replace(".", "-")}`);
    const root = parse(html) as unknown as HTMLElement;
    const seen = new Set<string>();
    const images = root.querySelectorAll("img")
      .map((img) => img.getAttribute("src") || "")
      .filter((src) =>
        src.startsWith("http") && /gmbr\.pro|manhwaland/.test(src) &&
        !/thumbnail|logo|banner|og-default|icon/.test(src) &&
        !seen.has(src) && seen.add(src))
      .map((url, i) => ({ page: i + 1, url }));
    if (!images.length) throw new Error("MwLand chapter gambar kosong");
    return { chapterSlug, chapter: num,
      title: (text(root.querySelector("h1")) || `${slug} chapter ${num}`), images };
  },
};

export default mwlandScraper;
