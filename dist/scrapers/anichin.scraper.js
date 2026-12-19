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
            if (pathname.startsWith("/series/") && new URL(r.url).pathname === "/")
                throw new Error("Anichin mirror redirect ke home");
            const html = await r.text();
            if (!html.trim())
                throw new Error(`Anichin halaman kosong untuk ${url}`);
            return html;
        }
        catch (err) {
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
        try {
            const html = await fetchHTML(`/series/${slug}/`);
            const details = anichinParser.parseAnimeDetails(html, slug);
            if (details.episodes.length)
                return details;
            throw new Error("Anichin series kosong di mirror WP");
        }
        catch {
            return fetchSeriesFromSpace(slug);
        }
    },
    /**
     * GET /<slug>-episode-<NN>-subtitle-indonesia/ + resolve stream.
     * Coba tiap iframe/server sampai ada stream (OK.ru utama,
     * Dailymotion kedua — urutan mengikuti kemunculan di halaman).
     */
    async getEpisodeDetails(slug, episode) {
        const epNum = String(episode).padStart(2, "0");
        const url = `/${slug}-episode-${epNum}-subtitle-indonesia/`;
        const html = await fetchHTML(url);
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
