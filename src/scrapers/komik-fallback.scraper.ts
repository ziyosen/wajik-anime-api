// Resolver komik lintas sumber: Komiku -> Komikindo -> Komikcast ->
// Komikstation (urutan bisa digeser sumber yang diminta endpoint).
//
// Aturan audit 2026-12-19 (0/23 chapter terbaca):
// - images kosong = GAGAL, lanjut sumber berikutnya (sebelumnya
//   Komiku menjawab 200 images:[] dan fallback tidak pernah jalan).
// - Host gambar terbukti mati (img.komiku.org koneksi putus,
//   cdnkomiku.xyz 403, cdn.voratoon.com 403) TIDAK diterima sebagai
//   sukses bila ada alternatif hidup; hanya jadi pilihan terakhir
//   (ditandai deadImageHost:true) bila semua sumber lain gagal.
// - Slug desimal: chapter-1.1 <-> chapter-1-1, prolog 0.1 <->
//   chapter-00 (Komikindo) / chapter-00-1 (Komiku).
// - Nomor chapter di judul halaman harus cocok dengan yang diminta
//   (Komikindo /one-piece-chapter-1/ me-redirect ke Chapter 100;
//   slug aslinya chapter-001) — tidak cocok = gagal, coba varian lain.
// - Detail: genre/sinopsis kosong diisi dari sumber lain yang
//   scoped (tabel genre Komiku, .genxed Komikindo, dt Genre
//   Komikcast, .mgen Komikstation), chapters kosong = gagal.
import komikuScraper from "@scrapers/komiku.scraper.js";
import komikindoScraper from "@scrapers/komikindo.scraper.js";
import komikcastScraper from "@scrapers/komikcast.scraper.js";
import komikstationScraper from "@scrapers/komikstation.scraper.js";
import westmangaScraper from "@scrapers/westmanga.scraper.js";

export type KomikSource = "komiku" | "komikindo" | "komikcast" | "komikstation" | "westmanga";

const ALL_SOURCES: KomikSource[] = ["komiku", "komikindo", "komikcast", "westmanga", "komikstation"];

// cdn.voratoon.com TIDAK mati: 403 direct/Railway, tapi 200 lewat
// proxy /img VM Animeku (terbukti 2026-12-19 Chainsawman ch1).
const DEAD_IMAGE_HOSTS = ["img.komiku.org", "cdnkomiku.xyz"];
// Host poster terbukti mati dari egress server + browser (audit
// 2026-12-21: thumbnail.komiku.org koneksi putus, Batsu Harem /
// Martial Peak Part 1-2 poster kosong). Poster dari host ini tidak
// boleh menang atas poster hidup sumber lain.
const DEAD_POSTER_HOSTS = ["thumbnail.komiku.org", "thumbnail.komiku.to", ...DEAD_IMAGE_HOSTS];
const isDeadPoster = (url?: string | null) => {
  if (!url) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return DEAD_POSTER_HOSTS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch { return true; }
};
// Batas tunggu per sumber: resolver lama berurutan 5 sumber x banyak
// varian slug = detail 11-40dtk, separuh timeout (audit 2026-12-21,
// 30 judul). Sekarang sumber jalan paralel dengan deadline, yang
// lambat (relay Westmanga 12-42dtk) tidak menahan jawaban.
const withDeadline = <T,>(job: Promise<T>, ms: number): Promise<T> =>
  Promise.race([job, new Promise<T>((_, rej) =>
    setTimeout(() => rej(new Error("deadline sumber")), ms).unref?.())]);

type ChapterDetails = {
  chapterSlug: string;
  chapter: number | null;
  title: string;
  images: { page: number; url: string }[];
  [key: string]: unknown;
};

type MangaDetails = {
  title: string;
  slug: string;
  poster?: string | null;
  synopsis?: string | null;
  genres?: string[];
  chapters?: unknown[];
  [key: string]: unknown;
};

function orderedSources(preferred?: KomikSource): KomikSource[] {
  if (!preferred) return ALL_SOURCES;
  return [preferred, ...ALL_SOURCES.filter((s) => s !== preferred)];
}

const isDeadHost = (url: string) => {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return DEAD_IMAGE_HOSTS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
};

/** Bersihkan gambar: encode spasi, buang banner GIF, buang host mati
 *  bila masih ada gambar hidup, nomor ulang 1..N. */
function cleanChapter(details: ChapterDetails): ChapterDetails {
  let images = (details.images || [])
    .map((im) => ({ page: im.page, url: String(im.url || "").replace(/ /g, "%20") }))
    .filter(
      (im) =>
        im.url.startsWith("http") &&
        !/blogger\.googleusercontent\.com/i.test(im.url) &&
        !/\.gif(\?|$)/i.test(im.url),
    );
  if (images.some((im) => !isDeadHost(im.url)))
    images = images.filter((im) => !isDeadHost(im.url));
  images.forEach((im, i) => {
    im.page = i + 1;
  });
  return { ...details, images };
}

const chapterQuality = (d: ChapterDetails): "alive" | "dead" | "empty" =>
  !d.images.length ? "empty" : d.images.every((im) => isDeadHost(im.url)) ? "dead" : "alive";


/** Slug katalog Komikcast kadang dobel: magic-emperormagic-emperor,
 *  the-demon-godthe-demon-godd (audit 2026-12-19: 5 judul, chapter
 *  host gambar mati, fallback ikut slug dobel jadi tidak rescue).
 *  Varian dedupe dicoba setelah slug asli. */
export function dedupeSlugVariants(slug: string): string[] {
  const out = [slug];
  for (let i = 4; i < slug.length - 3; i++) {
    const a = slug.slice(0, i);
    if (slug === a + a || slug === a + a + slug.slice(-1)) {
      if (!out.includes(a)) out.push(a);
    }
  }
  for (const v of [...out]) {
    const stripped = v.replace(/-part-\d+$/, "");
    if (stripped !== v && !out.includes(stripped)) out.push(stripped);
  }
  return out;
}

export function parseChapterSlug(chapterSlug: string) {
  // Slug katalog bisa membawa suffix -end (solo-leveling-chapter-179-end)
  // dan sampah persen-encoded di prefix (motome-...%e2%99%a1-chapter-0):
  // keduanya bikin 400 padahal chapternya ada (audit 2026-12-19).
  const m = chapterSlug.match(/^(.+)-chapter-(\d+(?:[.-]\d+)?)(?:-end)?$/i);
  if (!m) return null;
  const prefix = m[1]!
    .replace(/%[0-9a-f]{2}/gi, "")
    .replace(/[^a-z0-9-]+/gi, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return { prefix, numStr: m[2]!, chapter: Number(m[2]!.replace("-", ".")) };
}

/** Varian prefix slug: dedupe katalog + trim huruf dobel di ujung
 *  (lookismm->lookism, employeee->employee) + prefix dipendekkan
 *  bertahap min 3 kata (leveling-...-apex-future-martial-arts ->
 *  leveling-in-the-future di Komikindo). Varian pendek hanya dicoba
 *  setelah slug penuh gagal/mati di sumber itu, dan judul halaman
 *  tetap divalidasi terhadap prefix asli. */
export function prefixVariants(prefix: string, shorten = true): string[] {
  const out: string[] = [];
  const push = (s: string) => { if (s && !out.includes(s)) out.push(s); };
  for (const v of dedupeSlugVariants(prefix)) {
    push(v);
    if (/(.)\1$/.test(v)) push(v.slice(0, -1));
  }
  if (shorten) {
    const words = prefix.split("-");
    for (let n = words.length - 1; n >= Math.max(3, words.length - 4); n--)
      push(words.slice(0, n).join("-"));
  }
  return out;
}

/** Varian slug chapter per sumber (padding/desimal/prolog). */
function chapterVariants(
  source: KomikSource,
  prefix: string,
  numStr: string,
  chapter: number,
): string[] {
  const slug = (n: string) => `${prefix}-chapter-${n}`;
  let nums: string[];
  if (Number.isInteger(chapter)) {
    const plain = String(chapter);
    const pad2 = plain.padStart(2, "0");
    const pad3 = plain.padStart(3, "0");
    // Komikindo: padding dulu (chapter-1 bisa nyasar ke chapter-100).
    nums =
      source === "komikindo"
        ? [pad3, pad2, plain, numStr]
        : [numStr, plain, pad2, pad3];
  } else if (chapter === 0.1) {
    nums =
      source === "komikindo"
        ? ["00", "0-1", "0.1", "00-1"]
        : source === "komiku"
          ? ["00-1", "0.1", "0-1", "00"]
          : ["0-1", "0.1", "00", "00-1"];
  } else {
    const dot = String(chapter);
    const dash = dot.replace(".", "-");
    nums = [dash, dot, numStr];
  }
  return [...new Set(nums.map(slug))];
}

/** Nomor chapter dari judul halaman; null bila tidak terbaca. */
function titleChapter(title: string): number | null {
  const m = title.match(/chapter\s*0*(\d+(?:[.-]\d+)?)/i);
  return m ? Number(m[1]!.replace("-", ".")) : null;
}

function chapterMatches(details: ChapterDetails, requested: number): boolean {
  const fromTitle = titleChapter(details.title || "");
  if (fromTitle === null) return true;
  if (fromTitle === requested) return true;
  // Prolog: 0 / 0.1 adalah chapter yang sama di sumber-sumber ini.
  return [0, 0.1].includes(fromTitle) && [0, 0.1].includes(requested);
}

async function fetchChapterFrom(
  source: KomikSource,
  chapterSlug: string,
  originalPrefix?: string,
): Promise<ChapterDetails> {
  const parsed = parseChapterSlug(chapterSlug);
  if (!parsed) throw Object.assign(new Error("chapterSlug tidak dikenal"), { status: 400 });
  if (source === "komikcast") {
    const d = cleanChapter(
      (await komikcastScraper.getChapterImages(parsed.prefix, parsed.chapter)) as ChapterDetails,
    );
    if (
      originalPrefix &&
      parsed.prefix !== originalPrefix &&
      !titleMatchesSlug(d.title || "", originalPrefix) &&
      !titleMatchesSlug(d.title || "", parsed.prefix)
    )
      throw new Error(`komikcast ${chapterSlug} judul tidak cocok (${d.title})`);
    return d;
  }
  if (source === "westmanga") {
    const d = cleanChapter(
      (await westmangaScraper.getChapterImages(chapterSlug)) as ChapterDetails,
    );
    return { ...d, chapterSlug, chapter: parsed.chapter };
  }
  const scraper =
    source === "komiku"
      ? komikuScraper
      : source === "komikindo"
        ? komikindoScraper
        : komikstationScraper;
  let lastError: unknown = null;
  for (const variant of chapterVariants(source, parsed.prefix, parsed.numStr, parsed.chapter)) {
    try {
      const d = cleanChapter(
        (await scraper.getChapterImages(variant)) as unknown as ChapterDetails,
      );
      if (!chapterMatches(d, parsed.chapter)) {
        lastError = new Error(
          `${source} ${variant} judul chapter tidak cocok (${d.title})`,
        );
        continue;
      }
      // Prefix dipendekkan: judul harus tetap cocok dengan prefix asli
      // (atau prefix varian) agar tidak nyasar komik lain.
      if (
        originalPrefix &&
        parsed.prefix !== originalPrefix &&
        !titleMatchesSlug(d.title || "", originalPrefix) &&
        !titleMatchesSlug(d.title || "", parsed.prefix)
      ) {
        lastError = new Error(`${source} ${variant} judul tidak cocok (${d.title})`);
        continue;
      }
      // Kembalikan slug yang diminta pemanggil, bukan varian internal.
      return { ...d, chapterSlug, chapter: parsed.chapter };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error(`${source} chapter tidak ditemukan`);
}

export async function resolveChapterImages(
  chapterSlug: string,
  preferred?: KomikSource,
): Promise<{ details: ChapterDetails; source: KomikSource }> {
  if (!parseChapterSlug(chapterSlug))
    throw Object.assign(new Error("chapterSlug tidak dikenal"), { status: 400 });
  const parsed0 = parseChapterSlug(chapterSlug)!;
  const slugVariants = prefixVariants(parsed0.prefix).map(
    (prefix) => `${prefix}-chapter-${parsed0.numStr}`,
  );
  // Semua sumber paralel, deadline 12dtk/sumber. Varian slug tetap
  // berurutan di dalam sumbernya, tapi sumber lambat tidak menahan
  // sumber cepat. Hasil hidup pertama menurut urutan preferensi.
  const perSource = async (source: KomikSource) => {
    let dead: ChapterDetails | null = null;
    for (const variantSlug of slugVariants) {
      try {
        const details = await fetchChapterFrom(source, variantSlug, parsed0.prefix);
        const quality = chapterQuality(details);
        if (quality === "alive") return { details, source, quality };
        if (quality === "dead" && !dead) dead = details;
      } catch { /* varian berikut */ }
    }
    if (dead) return { details: { ...dead, deadImageHost: true }, source, quality: "dead" as const };
    throw new Error(`${source} chapter tidak ditemukan`);
  };
  // Hidup pertama langsung dipakai (judul+nomor sudah divalidasi):
  // menunggu semua sumber = 12dtk karena satu sumber hang.
  const jobs = orderedSources(preferred).map((src) =>
    withDeadline(perSource(src), 10000));
  let deadFallback: { details: ChapterDetails; source: KomikSource } | null = null;
  const alive = await new Promise<{ details: ChapterDetails; source: KomikSource } | null>((resolve) => {
    let pending = jobs.length;
    for (const job of jobs) job.then((v) => {
      if (v.quality === "alive") resolve({ details: v.details, source: v.source });
      else {
        if (!deadFallback) deadFallback = { details: v.details, source: v.source };
        if (--pending === 0) resolve(null);
      }
    }).catch(() => { if (--pending === 0) resolve(null); });
  });
  if (alive) return alive;
  if (deadFallback) return deadFallback;
  throw Object.assign(
    new Error("Gambar chapter tidak tersedia dari sumber mana pun"),
    { status: 404 },
  );
}

/** Judul cocok dengan slug? (penjaga redirect fuzzy sumber) */
function titleMatchesSlug(title: string, slug: string): boolean {
  const slugWords = slug
    .replace(/^\d+-/, "")
    .split("-")
    .filter((w) => w && !["komik", "indo", "bahasa", "indonesia"].includes(w));
  if (!slugWords.length) return true;
  const titleWords = new Set(
    title
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  );
  const overlap = slugWords.filter((w) => titleWords.has(w)).length;
  return overlap >= Math.ceil(slugWords.length / 2);
}

async function fetchDetailsFrom(
  source: KomikSource,
  slug: string,
): Promise<MangaDetails> {
  let details: MangaDetails;
  if (source === "komiku") details = (await komikuScraper.getMangaDetails(slug)) as unknown as MangaDetails;
  else if (source === "komikcast")
    details = (await komikcastScraper.getMangaDetails(slug)) as MangaDetails;
  else if (source === "westmanga")
    details = (await westmangaScraper.getMangaDetails(slug)) as MangaDetails;
  else if (source === "komikstation")
    details = (await komikstationScraper.getMangaDetails(slug)) as MangaDetails;
  else {
    try {
      details = (await komikindoScraper.getMangaDetails(slug)) as MangaDetails;
      if (!details.chapters?.length || !titleMatchesSlug(details.title, slug))
        throw new Error("Komikindo detail langsung tidak cocok");
    } catch {
      // Slug Komikindo sering berprefix id (454733-villain-to-kill):
      // cari lalu ambil yang slugnya sama / berakhiran -<slug>.
      const results = await komikindoScraper.search(slug.replace(/-/g, " "));
      const hit =
        results.find((r) => r.slug === slug) ||
        results.find((r) => r.slug.endsWith(`-${slug}`));
      if (!hit) throw new Error("Komikindo judul tidak ditemukan");
      details = (await komikindoScraper.getMangaDetails(hit.slug)) as MangaDetails;
    }
  }
  if (!titleMatchesSlug(details.title || "", slug))
    throw new Error(`${source} judul tidak cocok (${details.title})`);
  return details;
}

const detailComplete = (d: MangaDetails) =>
  Boolean(d.chapters?.length && d.genres?.length && d.synopsis && !isDeadPoster(d.poster));

export async function resolveMangaDetails(
  slug: string,
  preferred?: KomikSource,
): Promise<{ details: MangaDetails; source: KomikSource }> {
  const clean = slug.replace(/%[0-9a-f]{2}/gi, "");
  const fetchOne = async (source: KomikSource) => {
    let lastErr: unknown = null;
    for (const variant of prefixVariants(clean, false)) {
      try { return await fetchDetailsFrom(source, variant); }
      catch (e) { lastErr = e; }
    }
    throw lastErr ?? new Error("detail tidak ditemukan");
  };
  // Sumber utama paralel deadline 9dtk (Westmanga relay 6dtk saja:
  // detailnya bonus union chapter, bukan penahan jawaban).
  // Komikstation hanya bila belum ada chapter sama sekali.
  const mainSources = orderedSources(preferred).filter((x) => x !== "komikstation");
  const settled = await Promise.allSettled(mainSources.map((src) =>
    withDeadline(fetchOne(src), src === "westmanga" ? 2500 : 7000)
      .then((details) => ({ details, source: src }))));
  const results: { details: MangaDetails; source: KomikSource }[] = [];
  for (const r of settled) if (r.status === "fulfilled") results.push(r.value);
  if (!results.some((r) => r.details.chapters?.length)) {
    try {
      const details = await withDeadline(fetchOne("komikstation"), 9000);
      results.push({ details, source: "komikstation" });
    } catch { /* tetap pakai hasil yang ada */ }
  }
  if (!results.length)
    throw Object.assign(
      new Error("Detail komik tidak tersedia dari sumber mana pun"),
      { status: 404 },
    );
  // Primary: chapter terbanyak; seri -> urutan preferensi sumber.
  const order = orderedSources(preferred);
  results.sort((a, b) =>
    (b.details.chapters?.length || 0) - (a.details.chapters?.length || 0)
    || order.indexOf(a.source) - order.indexOf(b.source));
  const primary = results[0]!;
  const d = primary.details;
  for (const { details } of results.slice(1)) {
    if (!d.genres?.length && details.genres?.length) d.genres = details.genres;
    if (!d.synopsis && details.synopsis) d.synopsis = details.synopsis;
    // Poster mati/kosong diganti poster hidup sumber lain.
    if (isDeadPoster(d.poster) && details.poster && !isDeadPoster(details.poster)) d.poster = details.poster;
    for (const key of ["type", "status", "author"] as const)
      if (!d[key] && details[key]) d[key] = details[key];
    if (details.chapters?.length) {
      // Union chapter per nomor lintas sumber.
      const byNum = new Map<number, unknown>();
      for (const c of [...(details.chapters as any[]), ...((d.chapters || []) as any[])])
        if (c && typeof c.chapter === "number") byNum.set(c.chapter, c);
      d.chapters = [...byNum.values()].sort((a: any, b: any) => a.chapter - b.chapter);
      d.totalChapters = d.chapters.length;
    }
  }
  return primary;
}
