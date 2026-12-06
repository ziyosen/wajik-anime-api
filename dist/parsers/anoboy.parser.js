// Parser Anoboy — parsing HTML statis dengan regex, TANPA node-html-parser.
// Alasan: pola markup Anoboy sudah terbukti stabil lewat prototipe
// anoboy_proto.py (2026-12-06, 3 judul, ujung-ke-ujung) dan regex di sini
// adalah port 1:1 dari prototipe itu, jadi perilakunya sudah terverifikasi.
// Semua fungsi murni (string in -> data out) sehingga gampang diuji
// tanpa HTTP: lihat test/test-anoboy.ts.
//
// Pola URL yang dipakai Anoboy:
//   detail   : /anime/<slug>/
//   episode  : /<slug>-episode-<n>-subtitle-indonesia/
//   pencarian: /?s=<keyword>
//   paging   : /anime/<slug>/?episode_page=N  (hal. 1 = ~50 terbaru)
function stripTags(s) {
    return s.replace(/<[^>]+>/g, " ");
}
function cleanText(s) {
    return stripTags(s).replace(/\s+/g, " ").trim();
}
function decodeEntities(s) {
    return s
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#039;|&#8217;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">");
}
export const anoboyParser = {
    /** Kartu hasil pencarian `/?s=<keyword>`: a.abch-card.abch-series. */
    parseSearchResults(html) {
        const out = [];
        const re = /<a class="abch-card abch-series" href="https:\/\/anoboy\.be\/anime\/([a-z0-9-]+)\/"[^>]*>.*?<img[^>]*src="([^"]+)"[^>]*>.*?<h3>([^<]+)<\/h3>/gs;
        for (const m of html.matchAll(re)) {
            const cSlug = m[1];
            const cPoster = m[2];
            const cTitle = m[3];
            if (!cSlug || !cTitle)
                continue;
            out.push({
                slug: cSlug,
                poster: cPoster || null,
                title: decodeEntities(cleanText(cTitle)),
                url: `https://anoboy.be/anime/${cSlug}/`,
            });
        }
        return out;
    },
    /** Daftar episode dari seksi "Daftar episode" halaman detail. */
    parseEpisodeList(html, slug) {
        const i = html.indexOf("Daftar episode");
        const seg = i >= 0 ? html.slice(i) : html;
        const re = new RegExp('href="(https://anoboy\\.be/([a-z0-9-]+)-episode-(\\d+)-subtitle-indonesia/)"[^>]*>(.*?)</a>', "gs");
        const eps = [];
        const seen = new Set();
        for (const m of seg.matchAll(re)) {
            if (m[2] !== slug)
                continue;
            const num = Number(m[3]);
            if (seen.has(num))
                continue;
            seen.add(num);
            const eUrl = m[1];
            const eLabel = m[4];
            if (!eUrl)
                continue;
            eps.push({ episode: num, url: eUrl, label: eLabel ? cleanText(eLabel) : "" });
        }
        eps.sort((a, b) => a.episode - b.episode);
        return eps;
    },
    /** Halaman detail lengkap. episodePages dihitung dari total episode. */
    parseAnimeDetails(html, slug) {
        const title = html.match(/<h1[^>]*>([^<]+)<\/h1>/s)?.[1]?.trim() ||
            html.match(/<title>([^<]+?)\s*-\s*Anoboy<\/title>/)?.[1]?.trim() ||
            slug;
        // Status ada di tabel info ("Status</th><td>Ongoing</td>") — cari di
        // teks yang sudah dibersihkan dari tag, seperti prototipe Python.
        const status = cleanText(html).match(/Status\s+(Ongoing|Completed)/)?.[1] ?? null;
        const poster = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1] ?? null;
        const synopsisRaw = html.match(/<div class="[^"]*sinopsis[^"]*"[^>]*>([\s\S]{0,3000}?)<\/div>/i)?.[1];
        const genres = [...html.matchAll(/href="https:\/\/anoboy\.be\/genre\/([a-z0-9-]+)\/"/g)]
            .map((m) => m[1])
            .filter((g) => !!g);
        const episodes = this.parseEpisodeList(html, slug);
        const latest = episodes.length ? episodes[episodes.length - 1].episode : 0;
        return {
            title: decodeEntities(cleanText(title)),
            slug,
            status,
            poster,
            synopsis: synopsisRaw ? cleanText(synopsisRaw) : null,
            genres: [...new Set(genres)],
            totalEpisodes: latest,
            episodes,
            episodePages: latest ? Math.ceil(latest / 50) : 0,
        };
    },
    /** Halaman episode: iframe embed + dropdown server (base64) + download. */
    parseEpisodePage(html, slug, episode, url) {
        const iframes = [];
        for (const m of html.matchAll(/<iframe[^>]*(?:src|data-litespeed-src)="([^"]+)"/g)) {
            const fSrc = m[1];
            if (!fSrc)
                continue;
            if (!iframes.includes(fSrc))
                iframes.push(fSrc);
        }
        const servers = [];
        for (const sel of html.matchAll(/<select[^>]*class="mirror"[^>]*>(.*?)<\/select>/gs)) {
            const selHtml = sel[1];
            if (!selHtml)
                continue;
            for (const o of selHtml.matchAll(/<option value="([^"]+)"[^>]*>\s*([^<]+?)\s*<\/option>/g)) {
                const val = o[1];
                const lab = o[2];
                if (!val || !lab)
                    continue;
                let decoded = "";
                try {
                    decoded = Buffer.from(val, "base64").toString("utf-8");
                }
                catch {
                    decoded = "";
                }
                const src = decoded.match(/(?:src|data-litespeed-src)="([^"]+)"/)?.[1] ?? null;
                servers.push({ label: lab.trim(), iframeSrc: src });
                if (src && !iframes.includes(src))
                    iframes.push(src);
            }
        }
        // Kalau tidak ada dropdown server, pakai iframe langsung.
        if (servers.length === 0) {
            for (const src of iframes)
                servers.push({ label: "Video", iframeSrc: src });
        }
        const downloads = [];
        for (const m of html.matchAll(/href="(https?:\/\/[^"]+)"[^>]*>([^<]{0,60})<\/a>/g)) {
            if (/download|480p|720p|1080p|googlevideo|drive|mega|uptobox/i.test(m[0])) {
                const dUrl = m[1];
                const dLab = m[2];
                if (!dUrl || !dLab)
                    continue;
                downloads.push({ url: dUrl, label: dLab.trim() });
            }
        }
        return { slug, episode, url, servers, downloads: downloads.slice(0, 12) };
    },
};
export default anoboyParser;
