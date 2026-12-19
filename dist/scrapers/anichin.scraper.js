// Scraper Anichin — lapisan fetch + orkestrasi parser.
// Mengikuti pola Anoboy (fetch global + fetchHTML() sendiri, parser
// regex atas string HTML mentah) karena markup Anichin sudah
// terverifikasi lewat probe Python donghua-anichin-probe.py.
// Kalau tim mau menyamakan dengan getHTML + node-html-parser,
// ganti fetchHTML() dengan getHTML() dari @helpers/getHTML.js —
// fungsi-fungsi di sini tidak bergantung pada cara HTML diambil.
//
// Alur episode: halaman episode -> iframe embed langsung, kalau
// kosong coba tiap halaman server /v/N/ dari dropdown mirror ->
// iframe di halaman server -> resolve per host (OK.ru dulu,
// Dailymotion kedua) sampai ada hlsUrl. Embed host bervariasi per
// episode/judul, jadi resolver harus multi-host.
import anichinConfig from "../configs/anichin.config.js";
import anichinParser from "../parsers/anichin.parser.js";
import { resolveOkru } from "../helpers/resolveOkru.js";
import { resolveDailymotion } from "../helpers/resolveDailymotion.js";
const { baseUrl, mirrors, dataUrl } = anichinConfig;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MOE = "https://anichin.moe";
const COM = "https://anichin.com.co";
function notFound(message) {
    return Object.assign(new Error(message), { status: 404 });
}
/** Fetch satu mirror; kembalikan HTML + pathname final (sesudah redirect). */
async function fetchPage(mirror, pathname) {
    const url = new URL(pathname, mirror);
    const r = await fetch(url, {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(30000),
    });
    if (!r.ok)
        throw new Error(`Anichin HTTP ${r.status} untuk ${url}`);
    const html = await r.text();
    if (!html.trim())
        throw new Error(`Anichin halaman kosong untuk ${url}`);
    return { html, finalPath: new URL(r.url).pathname };
}
const normPath = (p) => (p.endsWith("/") ? p : p + "/");
/**
 * Fetch halaman detail/episode dengan validasi slug final:
 * redirect ke slug lain (mis. soul-land-season-2 -> ...-live-action,
 * the-first-order -> ...-season-2) atau ke home (.moe path tak
 * dikenal) = TIDAK KETEMU di mirror ini, bukan halaman yang diminta.
 */
async function fetchStrict(mirror, pathname) {
    const { html, finalPath } = await fetchPage(mirror, pathname);
    if (normPath(finalPath) !== normPath(pathname))
        throw notFound(`Anichin ${pathname} redirect ke ${finalPath}`);
    return html;
}
/* Fallback antar-mirror untuk katalog/genre/jadwal/search. */
async function fetchHTML(pathname) {
    let lastError = null;
    for (const mirror of mirrors) {
        try {
            const { html, finalPath } = await fetchPage(mirror, pathname);
            // Mirror .moe me-redirect path tak dikenal ke home (200):
            // itu kegagalan, bukan halaman yang diminta.
            if (pathname !== "/" && !pathname.startsWith("/?") && finalPath === "/")
                throw new Error("Anichin mirror redirect ke home");
            return html;
        }
        catch (err) {
            // Error HTTP asli (mis. 404 genre) jangan tertimpa error
            // generik mirror berikutnya.
            if (!/HTTP \d{3}/.test(String(lastError?.message ?? "")))
                lastError = err;
        }
    }
    throw lastError ?? new Error("Anichin semua mirror gagal");
}
/* Detail series fallback v1.anichin.space __data.json (SvelteKit
   devalue: array datar, nilai objek = indeks ke array yang sama). */
async function fetchSeriesFromSpace(slug) {
    const r = await fetch(`${dataUrl}/series/${slug}/__data.json`, {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(30000),
    });
    if (!r.ok)
        throw new Error(`Anichin space HTTP ${r.status}`);
    const payload = await r.json();
    const data = payload?.nodes?.[1]?.data ?? [];
    const resolve = (v, depth = 0) => {
        if (depth > 8 || typeof v !== "number")
            return v;
        if (v < 0)
            return null;
        const item = data[v];
        if (Array.isArray(item))
            return item.map((x) => resolve(x, depth + 1));
        if (item && typeof item === "object")
            return Object.fromEntries(Object.entries(item).map(([k, x]) => [k, resolve(x, depth + 1)]));
        return item;
    };
    const root = resolve(data[0]);
    const anime = root?.anime;
    if (!anime?.title)
        throw notFound("Anichin space: series tidak ketemu");
    // Slug final space harus slug yang diminta (anti redirect diam-diam).
    const spaceSlug = root?.slug ?? anime.slug;
    if (spaceSlug && String(spaceSlug) !== slug)
        throw notFound(`Anichin space: slug ${spaceSlug} != ${slug}`);
    const episodes = (Array.isArray(anime.all_episodes) ? anime.all_episodes : [])
        .map((ep) => ({
        episode: Number(ep.episode) || 0,
        url: `${baseUrl}/${slug}-episode-${String(ep.episode).padStart(2, "0")}-subtitle-indonesia/`,
        label: String(ep.title || `Episode ${ep.episode}`),
    }))
        .filter((ep) => ep.episode > 0)
        .sort((a, b) => a.episode - b.episode);
    return {
        title: String(anime.title),
        slug,
        status: anime.status ? String(anime.status) : null,
        poster: anime.thumbnail ? String(anime.thumbnail) : null,
        synopsis: anime.description
            ? String(anime.description).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 2000)
            : null,
        genres: Array.isArray(anime.genres) ? anime.genres.map(String) : [],
        totalEpisodes: episodes.length ? episodes[episodes.length - 1].episode : 0,
        episodes,
    };
}
/** Ambil iframe embed dari sebuah URL halaman (episode / server). */
function extractIframes(html) {
    const out = [];
    for (const m of html.matchAll(/<iframe[^>]*(?:data-litespeed-src|src)="(https?:\/\/[^"]+)"/g)) {
        const src = m[1];
        if (!src || src === "about:blank")
            continue;
        if (!out.includes(src))
            out.push(src);
    }
    return out;
}
async function resolveEmbed(iframeSrc) {
    if (iframeSrc.includes("ok.ru/videoembed/")) {
        const res = await resolveOkru(iframeSrc);
        if (!res.hlsUrl)
            return null;
        return {
            host: res.host,
            hlsUrl: res.hlsUrl,
            formats: res.formats,
            videoId: null,
            embedTitle: null,
            // Embed asli: jalur putar utama UI (HLS ok.ru 400 di Origin lain).
            embedUrl: iframeSrc,
            hlsStatus: res.hlsStatus,
            hlsContentType: res.hlsContentType,
            manifestVerified: res.hlsStatus === 200,
        };
    }
    // Dailymotion langsung (geo/www) maupun lewat player nunadrama
    // (label "Dailymotion" di .moe; video=<id Dailymotion>).
    if (iframeSrc.includes("dailymotion.com/") ||
        iframeSrc.includes("player.nunadrama.")) {
        const res = await resolveDailymotion(iframeSrc);
        if (!res.hlsUrl)
            return null;
        return {
            host: res.host,
            hlsUrl: res.hlsUrl,
            formats: [],
            videoId: res.videoId,
            embedTitle: res.embedTitle,
            embedUrl: res.embedUrl,
            hlsStatus: res.hlsStatus,
            hlsContentType: res.hlsContentType,
            // Manifest Dailymotion 403 dari VM ini tapi 200 dari gateway —
            // hlsUrl tetap dikembalikan; verified hanya kalau 200.
            manifestVerified: res.hlsStatus === 200,
        };
    }
    // Host embed lain (mis. vidhide, filemoon) belum didukung — lewati,
    // jangan error: episode lain/server lain masih bisa dicoba.
    return null;
}
const isBoilerplateSynopsis = (s) => !s || /^tonton streaming/i.test(s) || /tersedia dalam beberapa kualitas/i.test(s);
/**
 * Detail slug persis: .moe /<slug>/ (episode lengkap, sinopsis
 * boilerplate) + .com.co /series/<slug>/ (episode terpotong,
 * sinopsis asli) paralel, keduanya validasi slug final redirect.
 * Gabung: episode terbanyak menang, sinopsis non-boilerplate menang.
 * null bila dua-duanya tidak ketemu.
 */
async function fetchDetailExact(slug) {
    const [moe, com] = await Promise.allSettled([
        fetchStrict(MOE, `/${slug}/`).then((html) => anichinParser.parseAnimeDetails(html, slug)),
        fetchStrict(COM, `/series/${slug}/`).then((html) => anichinParser.parseAnimeDetails(html, slug)),
    ]);
    const found = [moe, com]
        .filter((r) => r.status === "fulfilled" && r.value.title !== slug)
        .map((r) => r.value);
    if (!found.length)
        return null;
    const primary = [...found].sort((a, b) => b.episodes.length - a.episodes.length)[0];
    const other = found.find((d) => d !== primary);
    if (!other)
        return primary;
    const synopsis = [primary.synopsis, other.synopsis]
        .filter((s) => !!s)
        .sort((a, b) => Number(isBoilerplateSynopsis(a)) - Number(isBoilerplateSynopsis(b)) ||
        b.length - a.length)[0] ?? null;
    return {
        ...primary,
        synopsis,
        poster: primary.poster ?? other.poster,
        status: primary.status ?? other.status,
        genres: [...new Set([...primary.genres, ...other.genres])],
    };
}
/**
 * Slug katalog kadang terpotong (renegade-immortal-movie) atau
 * beda akhiran dari slug detail asli. Cari di .moe (slug polos,
 * murni donghua), terima hanya kandidat prefix kuat:
 * kandidat == slug, kandidat diawali slug-, atau slug diawali
 * kandidat-. Urutan hasil search dipertahankan (terbaru dulu).
 */
async function searchSlugFallback(slug) {
    const keyword = slug.replace(/-/g, " ");
    for (const mirror of [MOE, COM]) {
        try {
            const { html } = await fetchPage(mirror, `/?s=${encodeURIComponent(keyword)}`);
            const hit = anichinParser
                .parseSearchResults(html)
                .find((c) => c.slug !== slug &&
                (c.slug.startsWith(slug + "-") || slug.startsWith(c.slug + "-")));
            if (hit)
                return hit.slug;
        }
        catch {
            // lanjut mirror berikutnya
        }
    }
    return null;
}
const anichinScraper = {
    /** GET /?s=<keyword> — .moe dulu (murni donghua, slug katalog). */
    async search(keyword) {
        for (const mirror of [MOE, COM]) {
            try {
                const { html } = await fetchPage(mirror, `/?s=${encodeURIComponent(keyword)}`);
                const results = anichinParser.parseSearchResults(html);
                if (results.length)
                    return results;
            }
            catch {
                // lanjut mirror berikutnya
            }
        }
        return [];
    },
    /**
     * Detail series: slug persis (.moe+.com.co) -> space -> search
     * prefix. Tidak ketemu di mana pun = 404 jujur, bukan 500.
     */
    async getSeriesDetails(slug) {
        const exact = await fetchDetailExact(slug);
        if (exact?.episodes.length)
            return exact;
        try {
            const space = await fetchSeriesFromSpace(slug);
            if (space.episodes.length)
                return space;
        }
        catch {
            // lanjut search fallback
        }
        const altSlug = await searchSlugFallback(slug);
        if (altSlug) {
            const alt = await fetchDetailExact(altSlug);
            if (alt?.episodes.length)
                return alt; // slug = slug ter-resolve
        }
        // Series upcoming/baru: halaman asli tapi .eplister kosong —
        // kembalikan apa adanya (episodes: []) daripada error.
        if (exact)
            return exact;
        throw notFound(`Anichin series ${slug} tidak ditemukan`);
    },
    /**
     * Katalog /series/?page=&status=&type=&order= — satu-satunya
     * jalur filter yang benar-benar bekerja di .com.co
     * (terverifikasi 2026-12-19; /anime/, /ongoing/, /completed/
     * 404). latest = order=update (tautan "View All" Latest
     * Release di home sumber), popular = order=popular,
     * ongoing/completed = status + order=update.
     */
    async getCatalog(opts) {
        // Kemurnian donghua (2026-12-19): .com.co /series/ mengabaikan
        // type dan katalognya campur anime Jepang. anichin.moe
        // /anime/?type=Donghua (movie: type=Movie) terbukti murni.
        const type = opts.type ?? "Donghua";
        try {
            const q = new URLSearchParams({
                page: String(opts.page),
                status: opts.status ?? "",
                type,
                order: opts.order,
            });
            const r = await fetch(`https://anichin.moe/anime/?${q}`, {
                headers: { "User-Agent": UA },
                signal: AbortSignal.timeout(30000),
            });
            if (!r.ok)
                throw new Error(`Anichin moe HTTP ${r.status}`);
            const result = anichinParser.parseCatalogCards(await r.text(), opts.page);
            if (result.animeList.length)
                return result;
            throw new Error("Anichin moe katalog kosong");
        }
        catch {
            const q = new URLSearchParams({
                page: String(opts.page),
                status: opts.status ?? "",
                type: opts.type ?? "",
                order: opts.order,
            });
            const html = await fetchHTML(`/series/?${q}`);
            const result = anichinParser.parseCatalogCards(html, opts.page);
            if (!result.animeList.length && opts.page === 1)
                throw new Error("Anichin katalog kosong (mirror berubah?)");
            return result;
        }
    },
    /** Home = 4 potongan katalog asli (slug series pasti cocok). */
    async getHome() {
        const [latest, popular, ongoing, completed] = await Promise.all([
            this.getCatalog({ order: "update", page: 1 }),
            this.getCatalog({ order: "popular", page: 1 }),
            this.getCatalog({ status: "ongoing", order: "update", page: 1 }),
            this.getCatalog({ status: "completed", order: "update", page: 1 }),
        ]);
        const slice = (r) => r.animeList.slice(0, 12);
        return {
            latest: slice(latest),
            popular: slice(popular),
            ongoing: slice(ongoing),
            completed: slice(completed),
        };
    },
    async getGenres() {
        const html = await fetchHTML("/genres-list/");
        const genreList = anichinParser.parseGenreList(html);
        if (!genreList.length)
            throw new Error("Anichin daftar genre kosong");
        return genreList;
    },
    async getGenreAnimes(genreId, page) {
        const path = page > 1 ? `/genres/${genreId}/page/${page}/` : `/genres/${genreId}/`;
        // Halaman genre .moe murni donghua; .com.co campur anime JP.
        try {
            const r = await fetch(`https://anichin.moe${path}`, {
                headers: { "User-Agent": UA },
                signal: AbortSignal.timeout(30000),
            });
            if (!r.ok)
                throw new Error(`Anichin moe HTTP ${r.status}`);
            const result = anichinParser.parseCatalogCards(await r.text(), page);
            if (result.animeList.length)
                return result;
            throw new Error("Anichin moe genre kosong");
        }
        catch {
            const html = await fetchHTML(path);
            return anichinParser.parseCatalogCards(html, page);
        }
    },
    /** Jadwal /jadwal/ (jalur /schedule/ 404 di sumber). */
    async getSchedule() {
        // Jadwal .moe murni donghua; /jadwal/ .com.co campur anime JP.
        try {
            const r = await fetch("https://anichin.moe/schedule/", {
                headers: { "User-Agent": UA },
                signal: AbortSignal.timeout(30000),
            });
            if (!r.ok)
                throw new Error(`Anichin moe HTTP ${r.status}`);
            const days = anichinParser.parseSchedule(await r.text());
            if (days.some((d) => d.animeList.length))
                return days;
            throw new Error("Anichin moe jadwal kosong");
        }
        catch { /* fallback di bawah */ }
        const html = await fetchHTML("/jadwal/");
        const days = anichinParser.parseSchedule(html);
        if (!days.length)
            throw new Error("Anichin jadwal kosong");
        return days;
    },
    /**
     * Episode + stream. Jalur coba (semua validasi slug final):
     * 1. Tebakan pola langsung di .moe lalu .com.co:
     *    -episode-<NN>-subtitle-indonesia/, movie (ep1)
     *    -<slug>-subtitle-indonesia/ & -movie-subtitle-indonesia/,
     *    -episode-<NN>/ tanpa suffix.
     * 2. URL episode asli dari .eplister detail (prefix bisa beda:
     *    wu-geng-ji-season-3 -> wu-geng-ji-iii-episode-01/).
     * Server: mirror .moe base64 sudah jadi iframeSrc di parser;
     * server /v/N/ .com.co yang belum punya iframeSrc diambil dari
     * halaman servernya, gagal -> isi iframe langsung. Stream:
     * coba SEMUA kandidat iframe sebelum menyerah null.
     */
    async getEpisodeDetails(slug, episode) {
        const epNum = String(episode).padStart(2, "0");
        const guesses = [
            `/${slug}-episode-${epNum}-subtitle-indonesia/`,
            ...(episode === 1
                ? [`/${slug}-subtitle-indonesia/`, `/${slug}-movie-subtitle-indonesia/`]
                : []),
            `/${slug}-episode-${epNum}/`,
            ...(epNum !== String(episode) ? [`/${slug}-episode-${episode}/`] : []),
        ];
        const holder = {
            page: null,
            empty: null,
        };
        const tryPage = async (mirror, pathname, pageSlug) => {
            try {
                const html = await fetchStrict(mirror, pathname);
                const parsed = anichinParser.parseEpisodePage(html, pageSlug, episode, mirror + pathname);
                const candidate = { html, url: mirror + pathname, slug: pageSlug };
                if (parsed.servers.some((sv) => sv.iframeSrc || sv.serverPageUrl)) {
                    holder.page = candidate;
                    return true;
                }
                holder.empty ??= candidate; // halaman ada tapi sumber kosong
            }
            catch {
                // tidak ketemu di mirror/pola ini — lanjut
            }
            return false;
        };
        // Fase 1: tebakan .moe (mirror episode terlengkap; biasanya
        // langsung kena 1 fetch). Fase 2: URL asli dari detail.
        // Fase 3: tebakan .com.co. Urutan ini menghindari 8 fetch
        // tebakan gagal berurutan pada prefix-episode beda/movie.
        for (const pathname of guesses) {
            if (await tryPage(MOE, pathname, slug))
                break;
        }
        if (!holder.page) {
            // Prefix episode bisa beda dari slug series / slug terpotong:
            // ambil URL asli dari daftar episode detail ter-resolve.
            const detail = await this.getSeriesDetails(slug).catch(() => null);
            const ref = detail?.episodes.find((e) => e.episode === episode);
            if (ref && detail) {
                const refUrl = new URL(ref.url);
                const mirror = refUrl.origin === COM ? COM : MOE;
                await tryPage(mirror, refUrl.pathname, detail.slug);
                if (!holder.page) {
                    const other = mirror === MOE ? COM : MOE;
                    await tryPage(other, refUrl.pathname, detail.slug);
                }
            }
        }
        if (!holder.page) {
            for (const pathname of guesses) {
                if (await tryPage(COM, pathname, slug))
                    break;
            }
        }
        const foundPage = holder.page ?? holder.empty;
        if (!foundPage)
            throw notFound(`Anichin episode ${episode} dari ${slug} tidak ditemukan`);
        const parsed = anichinParser.parseEpisodePage(foundPage.html, foundPage.slug, episode, foundPage.url);
        const directIframes = extractIframes(foundPage.html);
        const servers = parsed.servers.map((sv) => ({ ...sv }));
        // Server /v/N/ tanpa iframeSrc: ambil dari halaman servernya.
        for (const server of servers) {
            if (server.iframeSrc || !server.serverPageUrl)
                continue;
            try {
                const serverUrl = new URL(server.serverPageUrl, baseUrl);
                const serverHtml = await fetchStrict(serverUrl.origin === COM ? COM : MOE, serverUrl.pathname);
                const used = new Set(servers.map((sv) => sv.iframeSrc).filter(Boolean));
                server.iframeSrc =
                    extractIframes(serverHtml).find((src) => !used.has(src)) ??
                        extractIframes(serverHtml)[0] ??
                        null;
            }
            catch {
                // Halaman server mati — diisi iframe langsung di bawah.
            }
        }
        // Tetap kosong walau serverPageUrl ada: pakai iframe langsung.
        for (const server of servers) {
            if (!server.iframeSrc)
                server.iframeSrc = directIframes[0] ?? null;
        }
        // Dedupe iframeSrc sama untuk pemilih server UI.
        const seen = new Set();
        const deduped = servers.filter((sv) => {
            if (!sv.iframeSrc)
                return true;
            if (seen.has(sv.iframeSrc))
                return false;
            seen.add(sv.iframeSrc);
            return true;
        });
        // Urutan keandalan embed (terverifikasi 2026-12-19): OK.ru
        // 200, Dailymotion asli, host lain, nunadrama terakhir
        // (404/403 — labelnya "Dailymotion" tapi player-nya mati).
        const rank = (src) => !src ? 8
            : src.includes("ok.ru/") ? 0
                : src.includes("dailymotion.com/") ? 1
                    : src.includes("player.nunadrama.") ? 9
                        : 5;
        deduped.sort((a, b) => rank(a.iframeSrc) - rank(b.iframeSrc));
        // Coba semua mirror/kandidat sebelum stream null.
        const candidates = [
            ...new Set([
                ...deduped.map((sv) => sv.iframeSrc).filter((x) => !!x),
                ...directIframes,
            ]),
        ];
        let stream = null;
        for (const src of candidates) {
            stream = await resolveEmbed(src).catch(() => null);
            if (stream)
                break;
        }
        return { ...parsed, servers: deduped, stream };
    },
};
export default anichinScraper;
