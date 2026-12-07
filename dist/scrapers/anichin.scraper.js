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
const { baseUrl } = anichinConfig;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
async function fetchHTML(pathname) {
    const url = new URL(pathname, baseUrl);
    const r = await fetch(url, {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(30000),
    });
    if (!r.ok)
        throw new Error(`Anichin HTTP ${r.status} untuk ${url}`);
    const html = await r.text();
    if (!html.trim())
        throw new Error(`Anichin halaman kosong untuk ${url}`);
    return html;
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
        const html = await fetchHTML(`/series/${slug}/`);
        return anichinParser.parseAnimeDetails(html, slug);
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
