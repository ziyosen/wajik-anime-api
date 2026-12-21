// Controller Komiku — mengikuti pola anoboy.controller.ts /
// oploverz.controller.ts di wajik (setPayload + next(error)).
// Schema valibot untuk query (q) dibuat di @schemas/komiku.schema.ts
// saat integrasi; di sini validasi minimal dilakukan manual supaya
// file ini bisa direview tanpa dependensi schema dulu.

import type { Request, Response, NextFunction } from "express";
import komikuScraper from "@scrapers/komiku.scraper.js";
import komikcastScraper from "@scrapers/komikcast.scraper.js";
import westmangaScraper from "@scrapers/westmanga.scraper.js";
import manhwadesuScraper from "@scrapers/mwland.scraper.js";
import {
  resolveChapterImages,
  resolveMangaDetails,
} from "@scrapers/komik-fallback.scraper.js";
import setPayload from "@helpers/setPayload.js";

/* Katalog komik dilayani Komikcast: Komiku (komiku.org +
   api.komiku.org) menjawab 403 Cloudflare dari egress server ini
   (terverifikasi 2026-12-19, sama seperti alasan fallback search/
   detail/chapter existing), jadi markup katalognya tidak bisa
   diverifikasi dari sini dan tidak difabrikasi. Slug katalog
   Komikcast diterima /komiku/manga/:slug lewat rantai fallback
   existing. Respons membawa source:"komikcast" seperti endpoint
   lain. Kalau egress berubah dan Komiku terbuka, katalog Komiku
   bisa ditambah di depan fallback ini. */
function pageParam(req: Request): number {
  const page = Number(req.query.page ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > 1000)
    throw Object.assign(new Error("Parameter page tidak valid"), { status: 400 });
  return page;
}

function paginationOf(
  page: number,
  r: { hasNextPage: boolean; totalPages: number | null },
): IPagination {
  return {
    currentPage: page,
    prevPage: page > 1 ? page - 1 : null,
    hasPrevPage: page > 1,
    nextPage: r.hasNextPage ? page + 1 : null,
    hasNextPage: r.hasNextPage,
    totalPages: r.totalPages,
  };
}


/* Gabung katalog Komikcast + Westmanga (Bos 2026-12-21: sumber baru
   digabung, bukan cuma cadangan). Dedupe kunci judul ternormalisasi
   + slug bersih double-slug; urutan selang-seling biar tidak
   didominasi satu sumber. Satu sumber gagal = sumber lain tetap jalan. */
const cleanSlug = (slug: string) => {
  const s = String(slug || "");
  for (let i = 4; i < s.length - 3; i++) {
    const half = s.slice(0, i);
    if (s === half + half || s === half + half + s.slice(-1)) return half;
  }
  return s;
};
function mergeCards(a: any[], b: any[], seen = new Set<string>(),
  out: any[] = []): any[] {
  const deadPoster = (u: any) =>
    !u || /thumbnail\.komiku\.|img\.komiku\.org|cdnkomiku\.xyz/i.test(String(u));
  const byKey = new Map<string, any>();
  const push = (c: any) => {
    // Dedupe dua kunci sekaligus: judul ternormalisasi DAN slug
    // bersih double-slug (magic-emperormagic-emperor = magic-emperor),
    // supaya judul sama beda ejaan judul tetap satu kartu.
    const titleKey = "t:" + String(c.title || "").toLowerCase()
      .replace(/[^a-z0-9]+/g, " ").trim();
    const slugKey = "s:" + cleanSlug(c.slug);
    const existing = byKey.get(titleKey) || byKey.get(slugKey)
      || (seen.has(titleKey) || seen.has(slugKey) ? out.find((x) =>
        "t:" + String(x.title || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === titleKey
        || "s:" + cleanSlug(x.slug) === slugKey) : undefined);
    if (existing) {
      // Kartu dobel dari sumber lain: poster mati/kosong diganti
      // poster hidup, chapter terbaru diambil yang terbesar
      // (audit 2026-12-21: poster thumbnail.komiku.org mati menang
      // dedupe, kartu tampil kosong padahal sumber lain punya poster).
      if (deadPoster(existing.poster) && !deadPoster(c.poster))
        existing.poster = c.poster;
      if (Number(c.latestChapter) > Number(existing.latestChapter || 0))
        existing.latestChapter = c.latestChapter;
      return;
    }
    seen.add(titleKey); seen.add(slugKey);
    const card = { ...c, slug: cleanSlug(c.slug) };
    byKey.set(titleKey, card); byKey.set(slugKey, card);
    out.push(card);
  };
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) { if (a[i]) push(a[i]); if (b[i]) push(b[i]); }
  return out;
}
/* Relay Westmanga dingin 12-42 dtk/halaman (ukur 2026-12-21):
   jalur user jangan menunggu relay. Race batas waktu — relay tetap
   jalan di latar mengisi cache Westmanga, request/prewarm berikut
   dapat gabungannya. Cache SWR + prewarm yang menjaga kelengkapan. */
const withTimeout = <T,>(job: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([job.catch(() => fallback),
    new Promise<T>((r) => setTimeout(() => r(fallback), ms).unref?.())]);
async function westCards(opts: { page: number; genreId?: string }) {
  return withTimeout(
    westmangaScraper.getCatalog(opts).then((r) => r.mangaList), 6000, []);
}

/* Pagination gabungan deterministik (Bos 2026-12-21: jangan ada
   dobel antar halaman). Cara lama gabung halaman N Komikcast +
   halaman N Westmanga: urutan katalog dua sumber tidak sejajar,
   judul sama jatuh di halaman berbeda (audit: genre fantasy
   overlap 9-12 judul antar halaman). Sekarang daftar gabungan
   unik dibangun sekali per jalur (dedupe slug+judul lintas semua
   halaman sumber), di-cache 10 menit, lalu dipotong tetap
   36/halaman — overlap antar halaman 0 by construction.
   Halaman sumber diambil seperlunya saja (target halaman diminta
   +1 kartu untuk hasNext jujur), counter tiap sumber terpisah
   supaya satu sumber gagal tidak menggeser sumber lain. */
const MERGED_PAGE_SIZE = 36;
const MERGED_TTL = 1800000;
type SourcePage = { mangaList: any[]; hasNextPage: boolean };
type MergedState = {
  at: number; cards: any[]; seen: Set<string>;
  aPage: number; bPage: number; aDone: boolean; bDone: boolean;
  bFails: number; westOk: boolean; building: Promise<void> | null;
};
const mergedCache = new Map<string, MergedState>();

async function mergedPage(
  key: string, page: number,
  fetchA: (p: number) => Promise<SourcePage>,
  fetchB: ((p: number) => Promise<SourcePage>) | null,
) {
  let st = mergedCache.get(key);
  if (!st || Date.now() - st.at > MERGED_TTL) {
    st = { at: Date.now(), cards: [], seen: new Set(), aPage: 1,
      bPage: 1, aDone: false, bDone: !fetchB, bFails: 0,
      westOk: false, building: null };
    mergedCache.set(key, st);
  }
  const build = async () => {
    const target = page * MERGED_PAGE_SIZE + 1;
    const deadline = Date.now() + 8000;
    for (let guard = 0; guard < 24 && st!.cards.length < target &&
      Date.now() < deadline &&
      !(st!.aDone && st!.bDone); guard++) {
      const [ra, rb] = await Promise.all([
        st!.aDone ? null : fetchA(st!.aPage).catch((e) => {
          if (st!.aPage === 1 && !st!.cards.length && st!.bDone) throw e;
          return null;
        }),
        st!.bDone || !fetchB ? null :
          withTimeout(fetchB(st!.bPage), 5000, null),
      ]);
      // Satu mergeCards untuk dua sumber: urutan selang-seling,
      // dedupe lintas semua halaman yang sudah dibangun.
      mergeCards(ra?.mangaList ?? [], rb?.mangaList ?? [],
        st!.seen, st!.cards);
      if (ra) {
        st!.aPage++;
        if (!ra.hasNextPage || !ra.mangaList.length) st!.aDone = true;
      } else if (!st!.aDone) st!.aDone = true;
      if (rb) {
        if (rb.mangaList.length) st!.westOk = true;
        st!.bPage++; st!.bFails = 0;
        if (!rb.hasNextPage || !rb.mangaList.length) st!.bDone = true;
      } else if (!st!.bDone && ++st!.bFails >= 3) st!.bDone = true;
    }
  };
  // Serialisasi pembangunan per jalur: request bersamaan tidak
  // mengambil halaman sumber yang sama dua kali.
  st.building = (st.building ?? Promise.resolve()).then(build, build);
  await st.building;
  const start = (page - 1) * MERGED_PAGE_SIZE;
  const mangaList = st.cards.slice(start, start + MERGED_PAGE_SIZE);
  return {
    mangaList,
    source: st.westOk ? "komikcast+westmanga" : "komikcast",
    pagination: {
      currentPage: page,
      prevPage: page > 1 ? page - 1 : null,
      hasPrevPage: page > 1,
      nextPage: st.cards.length > start + MERGED_PAGE_SIZE ? page + 1 : null,
      hasNextPage: st.cards.length > start + MERGED_PAGE_SIZE,
      totalPages: null,
    } as IPagination,
  };
}


/* Poster katalog mati (thumbnail.komiku.org) yang tidak punya dobel
   hidup di merge: cari judul sama di Komikcast, ambil posternya.
   Cache per slug 6 jam, maks 6 rescue paralel per respons. */
const posterRescueCache = new Map<string, { at: number; poster: string | null }>();
async function rescueDeadPosters(cards: any[]): Promise<void> {
  const dead = (u: any) => !u || /thumbnail\.komiku\.|img\.komiku\.org|cdnkomiku\.xyz/i.test(String(u));
  const targets = cards.filter((c) => dead(c.poster)).slice(0, 6);
  await Promise.all(targets.map(async (c) => {
    const hit = posterRescueCache.get(c.slug);
    if (hit && Date.now() - hit.at < 21600000) {
      if (hit.poster) c.poster = hit.poster;
      return;
    }
    let poster: string | null = null;
    try {
      const results = await withTimeout(
        komikcastScraper.search(String(c.title || "")), 6000, [] as any[]);
      const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const found = results.find((r: any) => cleanSlug(r.slug) === cleanSlug(c.slug))
        || results.find((r: any) => norm(r.title || "") === norm(c.title || ""));
      if (found && !dead(found.poster)) poster = found.poster;
    } catch { /* poster placeholder UI */ }
    posterRescueCache.set(c.slug, { at: Date.now(), poster });
    if (poster) c.poster = poster;
  }));
}

const westPage = (genreId?: string) => async (p: number): Promise<SourcePage> =>
  westmangaScraper.getCatalog(genreId ? { page: p, genreId } : { page: p });

/* Prewarm jalur populer + genre chip UI + home supaya klik pertama
   tidak menunggu relay Westmanga 12-42 dtk (ukur 2026-12-21: genre
   fantasy dingin 80 dtk, search 42 dtk). Berurutan (relay Camoucat
   spawn browser per halaman, jangan paralel), ulang tiap 9 menit
   di bawah TTL gabungan 30 menit, unref supaya tidak menahan proses.
   Home/genres dipanaskan lewat request internal berheader refresh
   supaya entri serverCache SWR-nya ikut terisi. */
const PREWARM_GENRES = ["action", "fantasy", "martial-arts", "romance",
  "comedy", "adventure", "drama", "isekai", "supernatural", "horror",
  "mystery", "school", "sci-fi", "historical", "magic", "monster"];
const selfWarm = (path: string) => fetch(
  `http://127.0.0.1:${process.env.PORT || 3000}${path}`,
  { headers: { "x-swr-refresh": "1" }, signal: AbortSignal.timeout(120000) })
  .then(() => {}).catch(() => {});
const PREWARM: (() => Promise<unknown>)[] = [
  () => westmangaScraper.getCatalog({ page: 1 }).catch(() => null),
  () => selfWarm("/komiku/home"),
  () => selfWarm("/komiku/genres"),
  ...(["popular", "latest", "ongoing"] as const).flatMap((kind) => [1, 2].map((pg) =>
    () => mergedPage(kind, pg,
      (p) => komikcastScraper.getCatalog(
        kind === "popular" ? { sort: "popular", page: p }
        : { sort: "latest_update", page: p }),
      westPage()))),
  ...PREWARM_GENRES.map((g) => async () => {
    await westmangaScraper.getCatalog({ page: 1, genreId: g }).catch(() => null);
    return mergedPage(`genre:${g}`, 1,
      (p) => komikcastScraper.getCatalog({ genreId: g, page: p }),
      westPage(g));
  }),
];
let prewarming = false;
async function prewarmMerged() {
  if (prewarming) return;
  prewarming = true;
  try { for (const run of PREWARM) await run().catch(() => {}); }
  finally { prewarming = false; }
}
setTimeout(prewarmMerged, 3000).unref?.();
setInterval(prewarmMerged, 540000).unref?.();

const komikuController = {
  async getRoot(req: Request, res: Response, next: NextFunction) {
    const routes: IRouteData[] = [
      { method: "GET", path: "/komiku", description: "Komiku", pathParams: [], queryParams: [] },
      { method: "GET", path: "/komiku/home", description: "Katalog komik: popular/latest/ongoing/completed", pathParams: [], queryParams: [] },
      { method: "GET", path: "/komiku/popular", description: "Komik populer", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
      { method: "GET", path: "/komiku/latest", description: "Komik update terbaru", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
      { method: "GET", path: "/komiku/ongoing", description: "Komik ongoing", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
      { method: "GET", path: "/komiku/completed", description: "Komik completed", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
      { method: "GET", path: "/komiku/schedule", description: "Update chapter terbaru (sumber tidak punya jadwal rilis asli)", pathParams: [], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
      { method: "GET", path: "/komiku/genres", description: "Daftar genre komik", pathParams: [], queryParams: [] },
      { method: "GET", path: "/komiku/genres/{genreId}", description: "Komik per genre", pathParams: [{ key: "genreId", value: "string", defaultValue: null, required: true }], queryParams: [{ key: "page", value: "number", defaultValue: "1", required: false }] },
      {
        method: "GET",
        path: "/komiku/search",
        description: "Pencarian manga",
        pathParams: [],
        queryParams: [{ key: "q", value: "string", defaultValue: null, required: true }],
      },
      {
        method: "GET",
        path: "/komiku/manga/{mangaId}",
        description: "Detail manga + daftar chapter lengkap",
        pathParams: [{ key: "mangaId", value: "string", defaultValue: null, required: true }],
        queryParams: [],
      },
      {
        method: "GET",
        path: "/komiku/chapter/{chapterSlug}",
        description: "Detail chapter + daftar URL gambar (hotlink, tanpa cache)",
        pathParams: [
          { key: "chapterSlug", value: "string", defaultValue: null, required: true },
        ],
        queryParams: [],
      },
    ];
    res.json(setPayload(res, { message: "Status: OK 🚀", data: { routes } }));
  },


  async getHome(req: Request, res: Response, next: NextFunction) {
    try {
      const [data, west] = await Promise.all([
        komikcastScraper.getHome(), westCards({ page: 1 })]);
      await rescueDeadPosters([...data.popular, ...data.latest, ...data.ongoing, ...data.completed]);
      if (!west.length) res.setHeader("x-no-cache", "1");
      res.json(setPayload(res, { data: {
        popular: mergeCards(data.popular, west).slice(0, 24),
        latest: mergeCards(data.latest, west).slice(0, 24),
        ongoing: mergeCards(data.ongoing, west).slice(0, 24),
        completed: data.completed,
        source: west.length ? "komikcast+westmanga" : "komikcast",
      } }));
    } catch (error) {
      next(error);
    }
  },

  async getCatalogList(
    kind: "popular" | "latest" | "ongoing" | "completed",
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    try {
      const page = pageParam(req);
      const fetchA = (p: number) => komikcastScraper.getCatalog(
        kind === "popular" ? { sort: "popular", page: p }
        : kind === "latest" ? { sort: "latest_update", page: p }
        : { status: kind, sort: "latest_update", page: p });
      // Completed tetap sumber tunggal (Westmanga tidak punya
      // filter completed terverifikasi), tapi potongan halamannya
      // ikut deterministik.
      const result = await mergedPage(kind, page, fetchA,
        kind === "completed" ? null : westPage());
      await rescueDeadPosters(result.mangaList);
      if (kind !== "completed" && !result.source.includes("westmanga"))
        res.setHeader("x-no-cache", "1");
      res.json(setPayload(res, {
        data: { mangaList: result.mangaList, source: result.source },
        pagination: result.pagination,
      }));
    } catch (error) {
      next(error);
    }
  },

  async getGenres(req: Request, res: Response, next: NextFunction) {
    try {
      const genreList = await komikcastScraper.getGenres();
      res.json(setPayload(res, { data: { genreList, source: "komikcast" } }));
    } catch (error) {
      next(error);
    }
  },

  async getGenreMangas(req: Request, res: Response, next: NextFunction) {
    try {
      const genreId = String(req.params.genreId ?? "").trim();
      if (!/^[a-z0-9][a-z0-9-]*$/.test(genreId))
        throw Object.assign(new Error("genreId tidak valid"), { status: 400 });
      const page = pageParam(req);
      const result = await mergedPage(`genre:${genreId}`, page,
        (p) => komikcastScraper.getCatalog({ genreId, page: p }),
        westPage(genreId));
      await rescueDeadPosters(result.mangaList);
      if (!result.source.includes("westmanga"))
        res.setHeader("x-no-cache", "1");
      res.json(setPayload(res, {
        data: { mangaList: result.mangaList, source: result.source },
        pagination: result.pagination,
      }));
    } catch (error) {
      next(error);
    }
  },


  /* Sumber komik tidak punya jadwal rilis per hari: endpoint ini
     update chapter terbaru, dinyatakan apa adanya di note. */
  async getSchedule(req: Request, res: Response, next: NextFunction) {
    try {
      const page = pageParam(req);
      const result = await komikcastScraper.getCatalog({
        sort: "latest_update",
        page,
      });
      res.json(
        setPayload(res, {
          data: {
            mangaList: result.mangaList,
            source: "komikcast",
            note: "Sumber tidak punya jadwal rilis; ini update chapter terbaru",
          },
          pagination: paginationOf(page, result),
        }),
      );
    } catch (error) {
      next(error);
    }
  },

  async getSearchedMangas(req: Request, res: Response, next: NextFunction) {
    try {
      const q = String(req.query.q ?? "").trim();
      if (!q) throw new Error("Query ?q= wajib diisi");
      const [main, west] = await Promise.all([
        komikuScraper.search(q).catch(() => komikcastScraper.search(q)),
        withTimeout(westmangaScraper.search(q), 6000, [] as any[]),
      ]);
      const merged = mergeCards(main as any[], west as any[]).slice(0, 40);
      await rescueDeadPosters(merged);
      if (!west.length) res.setHeader("x-no-cache", "1");
      res.json(setPayload(res, { data: {
        mangaList: merged,
        source: west.length ? "komikcast+westmanga" : "komikcast",
      } }));
    } catch (error) {
      next(error);
    }
  },

  async getMangaDetails(req: Request, res: Response, next: NextFunction) {
    try {
      const mangaId = String(req.params.mangaId ?? "").trim();
      if (!/^[a-z0-9][a-z0-9-]*$/i.test(mangaId))
        throw Object.assign(new Error("mangaId tidak valid"), { status: 400 });
      // Resolver: chapters/genre/sinopsis kosong = lanjut sumber
      // lain (komikindo/komikcast/komikstation), bukan sukses kosong.
      const { details, source } = await resolveMangaDetails(mangaId, "komiku");
      res.json(setPayload(res, { data: { details, source } }));
    } catch (error) {
      next(error);
    }
  },

  async getChapterImages(req: Request, res: Response, next: NextFunction) {
    try {
      // Slug desimal diizinkan: chapter-1.1 / chapter-0.1 (dikonversi
      // ke varian tiap sumber di resolver).
      // Slug katalog bisa membawa ♡/%e2%99%a1: sanitasi, jangan 400.
      const chapterSlug = String(req.params.chapterSlug ?? "")
        .trim()
        .replace(/%[0-9a-f]{2}/gi, "")
        .replace(/[^a-z0-9.-]+/gi, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "");
      if (!/^[a-z0-9][a-z0-9.-]*$/i.test(chapterSlug) || chapterSlug.includes(".."))
        throw Object.assign(new Error("chapterSlug tidak valid"), { status: 400 });
      const { details, source } = await resolveChapterImages(chapterSlug, "komiku");
      res.json(setPayload(res, { data: { details, source } }));
    } catch (error) {
      next(error);
    }
  },
  /* --- Dewasa 18+ (Manhwadesu): namespace terpisah, TIDAK dicampur
     katalog/search/genre umum (perintah Bos 2026-12-21). --- */
  async getDewasaList(req: Request, res: Response, next: NextFunction) {
    try {
      const page = pageParam(req);
      const result = await manhwadesuScraper.getCatalog(page);
      res.json(setPayload(res, {
        data: { mangaList: result.mangaList, source: "mwland", adult: true },
        pagination: paginationOf(page, result),
      }));
    } catch (error) { next(error); }
  },
  async getDewasaGenres(req: Request, res: Response, next: NextFunction) {
    try {
      const genreList = await manhwadesuScraper.getGenres();
      res.json(setPayload(res, { data: { genreList, source: "mwland", adult: true } }));
    } catch (error) { next(error); }
  },
  async getDewasaGenreMangas(req: Request, res: Response, next: NextFunction) {
    try {
      const genreId = String(req.params.genreId ?? "").trim();
      if (!/^[a-z0-9][a-z0-9-]*$/.test(genreId))
        throw Object.assign(new Error("genreId tidak valid"), { status: 400 });
      const page = pageParam(req);
      const result = await manhwadesuScraper.getGenreCatalog(genreId, page);
      res.json(setPayload(res, {
        data: { mangaList: result.mangaList, source: "mwland", adult: true },
        pagination: paginationOf(page, result),
      }));
    } catch (error) { next(error); }
  },
  async getDewasaSearch(req: Request, res: Response, next: NextFunction) {
    try {
      const q = String(req.query.q ?? "").trim();
      if (!q) throw new Error("Query ?q= wajib diisi");
      const mangaList = await manhwadesuScraper.search(q);
      res.json(setPayload(res, { data: { mangaList, source: "mwland", adult: true } }));
    } catch (error) { next(error); }
  },
  async getDewasaDetails(req: Request, res: Response, next: NextFunction) {
    try {
      const mangaId = String(req.params.mangaId ?? "").trim();
      if (!/^[a-z0-9][a-z0-9-]*$/i.test(mangaId))
        throw Object.assign(new Error("mangaId tidak valid"), { status: 400 });
      const details = await manhwadesuScraper.getMangaDetails(mangaId);
      res.json(setPayload(res, { data: { details, source: "mwland", adult: true } }));
    } catch (error) { next(error); }
  },
  async getDewasaChapter(req: Request, res: Response, next: NextFunction) {
    try {
      const chapterSlug = String(req.params.chapterSlug ?? "").trim();
      if (!/^[a-z0-9][a-z0-9.-]*$/i.test(chapterSlug) || chapterSlug.includes(".."))
        throw Object.assign(new Error("chapterSlug tidak valid"), { status: 400 });
      const details = await manhwadesuScraper.getChapterImages(chapterSlug);
      res.json(setPayload(res, { data: { details, source: "mwland", adult: true } }));
    } catch (error) { next(error); }
  },
};

export default komikuController;