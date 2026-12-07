// Parser Anichin — parsing HTML statis dengan regex, TANPA node-html-parser.
// Alasan: sama seperti Anoboy — pola markup Anichin sudah terbukti stabil
// lewat probe donghua-anichin-probe.py (2026-12-06, 2 judul,
// ujung-ke-ujung) dan regex di sini adalah port dari probe itu, jadi
// perilakunya sudah terverifikasi. Semua fungsi murni (string in ->
// data out) sehingga gampang diuji tanpa HTTP: lihat test/test-anichin.ts.
//
// Pola URL yang dipakai Anichin:
//   detail   : /series/<slug>/
//   episode  : /<slug>-episode-<NN>-subtitle-indonesia/  (NN 2 digit, 03/04/05;
//              3 digit kalau >= 100, mis. 114)
//   pencarian: /?s=<keyword>
//   server   : /<slug>-episode-<NN>-subtitle-indonesia/v/<N>/
//   katalog  : /series/ (Daftar Donghua), /az-lists/?show=<huruf>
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
        .replace(/&mdash;/g, "—")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">");
}
export const anichinParser = {
    /** Kartu hasil pencarian `/?s=<keyword>`: article.bs > a.tip. */
    parseSearchResults(html) {
        const out = [];
        const seen = new Set();
        for (const art of html.matchAll(/<article class="bs"[^>]*>([\s\S]*?)<\/article>/g)) {
            const block = art[1];
            if (!block)
                continue;
            const a = /<a href="https:\/\/anichin\.com\.co\/series\/([a-z0-9-]+)\/"[^>]*title="([^"]+)"[^>]*class="tip"/.exec(block)
                ?? /<a href="https:\/\/anichin\.com\.co\/series\/([a-z0-9-]+)\/"[^>]*class="tip"[^>]*title="([^"]+)"/.exec(block);
            if (!a)
                continue;
            const slug = a[1];
            const aTitle = a[2];
            if (!slug || !aTitle)
                continue;
            if (seen.has(slug))
                continue;
            seen.add(slug);
            const img = /<img[^>]*(?:data-src|src)="(https:\/\/[^"]+)"[^>]*>/.exec(block)?.[1]
                ?? /<img[^>]*src="(https:\/\/[^"]+)"[^>]*>/.exec(block)?.[1]
                ?? null;
            const h2 = /<h2[^>]*>([^<]+)<\/h2>/.exec(block)?.[1];
            out.push({
                slug,
                poster: img && !img.startsWith("data:") ? img : null,
                title: decodeEntities(cleanText(h2 ?? aTitle)),
                url: `https://anichin.com.co/series/${slug}/`,
            });
        }
        return out;
    },
    /** Daftar episode dari seksi .eplister halaman series. */
    parseEpisodeList(html, slug) {
        // Struktur nyata .eplister (2026-12-07):
        // <a href=".../<slug>-episode-03-subtitle-indonesia/">
        //   <div class="epl-num">03</div>
        //   <div class="epl-title">... Episode 03 Subtitle Indonesia</div>
        const re = new RegExp('href="(https://anichin\\.com\\.co/([a-z0-9-]+)-episode-(\\d+)-subtitle-indonesia/)"[^>]*>\\s*<div class="epl-num">(\\d+)</div>\\s*<div class="epl-title">([^<]+)</div>', "gs");
        const eps = [];
        const seen = new Set();
        for (const m of html.matchAll(re)) {
            if (m[2] !== slug)
                continue;
            const num = Number(m[3]);
            if (seen.has(num))
                continue;
            seen.add(num);
            const eUrl = m[1];
            const eLabel = m[5];
            if (!eUrl || !eLabel)
                continue;
            eps.push({ episode: num, url: eUrl, label: cleanText(eLabel) });
        }
        // Fallback: kalau struktur .eplister berubah, ambil semua link episode.
        if (!eps.length) {
            const re2 = new RegExp('href="(https://anichin\\.com\\.co/([a-z0-9-]+)-episode-(\\d+)-subtitle-indonesia/)"', "g");
            for (const m of html.matchAll(re2)) {
                if (m[2] !== slug)
                    continue;
                const num = Number(m[3]);
                if (seen.has(num))
                    continue;
                seen.add(num);
                const eUrl = m[1];
                if (!eUrl)
                    continue;
                eps.push({ episode: num, url: eUrl, label: `Episode ${num}` });
            }
        }
        eps.sort((a, b) => a.episode - b.episode);
        return eps;
    },
    /** Halaman series lengkap. Semua episode dalam satu halaman. */
    parseAnimeDetails(html, slug) {
        const title = html.match(/<h1 class="entry-title"[^>]*>([^<]+)<\/h1>/)?.[1]?.trim()
            ?? html.match(/<title>Nonton ([^<]+?) Sub Indo/)?.[1]?.trim()
            ?? slug;
        const status = html.match(/<b>Status:<\/b>\s*([A-Za-z]+)/)?.[1] ?? null;
        const poster = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1] ?? null;
        const synopsisRaw = html.match(/<div class="entry-content"[^>]*>([\s\S]{0,5000}?)<\/div>/i)?.[1];
        // Genre ada di .genxed: <a href=".../genres/<slug>/" rel="tag">Label</a>
        const genxed = html.match(/<div class="genxed">([\s\S]*?)<\/div>/)?.[1] ?? "";
        const genres = [...genxed.matchAll(/href="https:\/\/anichin\.com\.co\/genres\/[a-z0-9-]+\/" rel="tag">([^<]+)<\/a>/g)]
            .map((m) => m[1])
            .filter((g) => !!g)
            .map((g) => decodeEntities(cleanText(g)));
        const episodes = this.parseEpisodeList(html, slug);
        const latest = episodes.length ? episodes[episodes.length - 1].episode : 0;
        return {
            title: decodeEntities(cleanText(title)),
            slug,
            status,
            poster,
            synopsis: synopsisRaw ? decodeEntities(cleanText(synopsisRaw)) : null,
            genres: [...new Set(genres)],
            totalEpisodes: latest,
            episodes,
        };
    },
    /** Halaman episode: iframe embed + dropdown server mirror (/v/N/). */
    parseEpisodePage(html, slug, episode, url) {
        const iframes = [];
        for (const m of html.matchAll(/<iframe[^>]*(?:data-litespeed-src|src)="(https?:\/\/[^"]+)"/g)) {
            const fSrc = m[1];
            if (!fSrc || fSrc === "about:blank")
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
                    continue; // "Select Video Server" (value kosong)
                servers.push({ label: lab.trim(), serverPageUrl: val, iframeSrc: null });
            }
        }
        // Kalau tidak ada dropdown server, pakai iframe langsung.
        if (servers.length === 0) {
            for (const src of iframes) {
                servers.push({ label: hostLabel(src), serverPageUrl: null, iframeSrc: src });
            }
        }
        return { slug, episode, url, servers };
    },
};
function hostLabel(src) {
    if (src.includes("ok.ru"))
        return "OK.ru";
    if (src.includes("dailymotion.com"))
        return "Dailymotion";
    try {
        return new URL(src).hostname.replace(/^www\./, "");
    }
    catch {
        return "Video";
    }
}
export default anichinParser;
