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
/* Fallback antar-mirror: .com.co -> .moe (pola slug sama untuk
   search/episode; series .moe redirect ke home = dianggap gagal). */
async function fetchHTML(pathname) {
    let lastError = null;
    for (const mirror of mirrors) {
        try {
            const url = new URL(pathname, mirror);
            const r = await fetch(url, {
                headers: { "User-Agent": UA },
                signal: AbortSignal.timeout(30000),
            });
            if (!r.ok)
                throw new Error(`Anichin HTTP ${r.status} untuk ${url}`);
            // Mirror .moe me-redirect path tak dikenal ke home (200):
            // itu kegagalan, bukan halaman yang diminta.
            if (pathname !== "/" &&
                !pathname.startsWith("/?") &&
                new URL(r.url).pathname === "/")
                throw new Error("Anichin mirror redirect ke home");
            const html = await r.text();
            if (!html.trim())
                throw new Error(`Anichin halaman kosong untuk ${url}`);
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
    const anime = resolve(data[0])?.anime;
    if (!anime?.title)
        throw new Error("Anichin space: series tidak ketemu");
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
            embedUrl: null,
            hlsStatus: res.hlsStatus,
            hlsContentType: res.hlsContentType,
            manifestVerified: res.hlsStatus === 200,
        };
    }
    if (iframeSrc.includes("dailymotion.com/player")) {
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
const anichinScraper = {
    /** GET /?s=<keyword> */
    async search(keyword) {
        const html = await fetchHTML(`/?s=${encodeURIComponent(keyword)}`);
        return anichinParser.parseSearchResults(html);
    },
    /** GET /series/<slug>/ — semua episode dalam satu halaman. */
    async getSeriesDetails(slug) {
        let wpDetails = null;
        try {
            const html = await fetchHTML(`/series/${slug}/`);
            wpDetails = anichinParser.parseAnimeDetails(html, slug);
            if (wpDetails.episodes.length)
                return wpDetails;
        }
        catch {
            wpDetails = null;
        }
        try {
            return await fetchSeriesFromSpace(slug);
        }
        catch (err) {
            // Series upcoming/baru: halaman WP asli tapi .eplister
            // masih kosong di sumber — kembalikan detail apa adanya
            // (episodes: []) daripada 500.
            if (wpDetails && wpDetails.title !== slug)
                return wpDetails;
            throw err;
        }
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
     * GET /<slug>-episode-<NN>-subtitle-indonesia/ + resolve stream.
     * Coba tiap iframe/server sampai ada stream (OK.ru utama,
     * Dailymotion kedua — urutan mengikuti kemunculan di halaman).
     */
    async getEpisodeDetails(slug, episode) {
        const epNum = String(episode).padStart(2, "0");
        let url = `/${slug}-episode-${epNum}-subtitle-indonesia/`;
        let html;
        try {
            html = await fetchHTML(url);
        }
        catch {
            // Prefix episode bisa beda dari slug series: ambil URL
            // episode asli dari .eplister halaman series.
            const seriesHtml = await fetchHTML(`/series/${slug}/`);
            const ref = anichinParser
                .parseEpisodeList(seriesHtml, slug)
                .find((e) => e.episode === episode);
            if (!ref)
                throw Object.assign(new Error(`Anichin episode ${episode} tidak ditemukan`), { status: 404 });
            url = new URL(ref.url).pathname;
            html = await fetchHTML(url);
        }
        const parsed = anichinParser.parseEpisodePage(html, slug, episode, `${baseUrl}${url}`);
        // Kandidat iframe: langsung dari halaman episode dulu, lalu
        // dari tiap halaman server /v/N/ (isinya iframe yang sama).
        const candidates = extractIframes(html);
        const servers = parsed.servers.map((s) => ({ ...s }));
        for (const server of servers) {
            if (!server.serverPageUrl)
                continue;
            try {
                const serverHtml = await fetchHTML(new URL(server.serverPageUrl, baseUrl).pathname);
                for (const src of extractIframes(serverHtml)) {
                    if (!candidates.includes(src))
                        candidates.push(src);
                    if (!server.iframeSrc)
                        server.iframeSrc = src;
                }
            }
            catch {
                // Halaman server mati — lanjut ke server berikutnya.
                continue;
            }
        }
        // Isi iframeSrc server yang tidak punya halaman /v/N/ (iframe langsung).
        for (const server of servers) {
            if (!server.iframeSrc && server.serverPageUrl === null) {
                server.iframeSrc = candidates[0] ?? null;
            }
        }
        let stream = null;
        for (const src of candidates) {
            const resolved = await resolveEmbed(src);
            if (resolved) {
                stream = resolved;
                break;
            }
        }
        return { ...parsed, servers, stream };
    },
};
export default anichinScraper;
