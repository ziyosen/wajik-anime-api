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
        // Prefix episode TIDAK selalu = slug series: bisa beda akhiran
        // (series "crowned-in-a-hundred-days-odfo", episode
        // "crowned-in-a-hundred-days-...") dan bisa persen-terencode
        // ("magical%e2%98%85explorer"). Jadi ambil semua tautan di
        // dalam .eplister saja (otoritatif untuk series ini; tautan
        // sidebar di luar seksi tidak ikut), tanpa syarat prefix.
        const start = html.indexOf('class="eplister"');
        const seg = start >= 0 ? html.slice(start, start + 400000) : "";
        const end = seg.indexOf("</ul>");
        const scope = end > 0 ? seg.slice(0, end) : seg;
        const eps = [];
        const seen = new Set();
        for (const m of scope.matchAll(/href="(https:\/\/anichin\.(?:com\.co|moe)\/[^"]+-episode-(\d+)-subtitle-indonesia\/)"/g)) {
            const num = Number(m[2]);
            if (!m[1] || seen.has(num))
                continue;
            seen.add(num);
            eps.push({ episode: num, url: m[1], label: `Episode ${num}` });
        }
        // Label asli dari .epl-title bila ada.
        for (const m of scope.matchAll(/-episode-(\d+)-subtitle-indonesia\/"[^>]*>\s*<div class="epl-num">\d+<\/div>\s*<div class="epl-title">([^<]+)<\/div>/g)) {
            const ep = eps.find((e) => e.episode === Number(m[1]));
            if (ep && m[2])
                ep.label = decodeEntities(cleanText(m[2]));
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
    /**
     * Kartu katalog series: /series/?status=&type=&order= dan
     * /genres/<slug>/ (article.bs > .bsx, href /series/<slug>/).
     * Terverifikasi 2026-12-19: order=update|popular|latest|rating|
     * title benar-benar mengurutkan; status=completed memfilter
     * (17 judul), status=ongoing mengecualikan completed;
     * /anime/, /ongoing/, /completed/, /schedule/ di .com.co = 404.
     * Pagination katalog pakai ?page=N (bukan /page/N/ yang
     * redirect dan mengembalikan halaman 1); halaman genre pakai
     * /genres/<slug>/page/N/ dengan total halaman di tautan.
     */
    parseCatalogCards(html, currentPage) {
        const animeList = parseCards(html);
        const pages = new Set();
        for (const m of html.matchAll(/[?&]page=(\d+)/g))
            pages.add(Number(m[1]));
        // /series/page/N/ adalah tautan nav generik, BUKAN pagination
        // filter (muncul juga saat hasil cuma 1 halaman) — abaikan.
        for (const m of html.matchAll(/\/genres\/[a-z0-9-]+\/page\/(\d+)\//g))
            pages.add(Number(m[1]));
        const maxPage = pages.size ? Math.max(...pages) : currentPage;
        return {
            animeList,
            hasNextPage: maxPage > currentPage,
            // Tautan katalog series hanya prev/next: total tidak
            // diketahui jujur kecuali ada lompatan >1 (halaman genre).
            totalPages: maxPage > currentPage + 1 ? maxPage : null,
        };
    },
    /** Daftar genre dari /genres-list/ (.ac-genre-grid, 74 genre). */
    parseGenreList(html) {
        const grid = html.match(/class="ac-genre-grid">([\s\S]*?)<\/div>/)?.[1] ?? "";
        const out = [];
        const seen = new Set();
        for (const m of grid.matchAll(/href="(?:https:\/\/anichin\.(?:com\.co|moe))?\/genres\/([a-z0-9-]+)\/"[^>]*>([^<]+)<\/a>/g)) {
            const genreId = m[1];
            const title = m[2];
            if (!genreId || !title || seen.has(genreId))
                continue;
            seen.add(genreId);
            out.push({ title: decodeEntities(cleanText(title)), genreId });
        }
        return out;
    },
    /**
     * Jadwal dari /jadwal/ (bukan /schedule/ — 404): kotak
     * .schedulepage.sch_<day> per hari, kartu div.bs (bukan
     * article.bs) berisi hitung mundur rilis, tanpa status/tipe.
     * Urutan keluaran Senin..Minggu walau halaman mulai Minggu.
     */
    parseSchedule(html) {
        const order = [
            "monday", "tuesday", "wednesday", "thursday",
            "friday", "saturday", "sunday",
        ];
        const days = [];
        for (const day of order) {
            const start = html.indexOf(`sch_${day}"`);
            if (start < 0)
                continue;
            const rest = html.slice(start);
            const nextBox = rest.indexOf("schedulepage", 10);
            const seg = nextBox > 0 ? rest.slice(0, nextBox) : rest;
            days.push({
                day: day[0].toUpperCase() + day.slice(1),
                animeList: parseCards(seg),
            });
        }
        return days;
    },
};
/** Kartu .bsx apa pun (article.bs katalog / div.bs jadwal). */
function parseCards(html) {
    const out = [];
    const seen = new Set();
    for (const m of html.matchAll(/<(?:article|div) class="bs"[^>]*>([\s\S]*?)(?=<(?:article|div) class="bs"|<\/div>\s*<\/div>\s*<div class="pagination|$)/g)) {
        // Batasi blok: kartu terakhir tidak boleh menelan sidebar.
        const block = m[1]?.slice(0, 2000);
        if (!block)
            continue;
        const link = /href="https:\/\/anichin\.(?:com\.co|moe)\/series\/([^"/]+)\/"[^>]*(?:title="([^"]*)")?/.exec(block)
            ?? /href="\/([a-z0-9][a-z0-9-]*)\/"[^>]*title="([^"]*)"/.exec(block);
        if (!link?.[1])
            continue;
        let slug = link[1];
        try {
            slug = decodeURIComponent(slug);
        }
        catch {
            // slug persen rusak: pakai apa adanya
        }
        if (seen.has(slug))
            continue;
        const h2 = /<h2[^>]*>([^<]+)<\/h2>/.exec(block)?.[1];
        const tt = /<div class="tt[^"]*">\s*([^<]+)/.exec(block)?.[1];
        const title = decodeEntities(cleanText(h2 ?? tt ?? link[2] ?? slug));
        if (!title)
            continue;
        seen.add(slug);
        const poster = /<img[^>]*data-src="((?:https:\/\/[^"]+|\/[^"]+))"/.exec(block)?.[1] ??
            /<img[^>]*src="((?:https:\/\/[^"]+|\/[^"]+))"/.exec(block)?.[1] ??
            null;
        const epx = /<span class="epx[^"]*"[^>]*>([^<]+)<\/span>/.exec(block)?.[1]?.trim();
        const epNum = epx?.match(/^Ep\s*(\d+(?:\.\d+)?)$/i)?.[1];
        const scoreRaw = /class="numscore"[^>]*>([\d.]+)</.exec(block)?.[1];
        const genres = [
            ...block.matchAll(/href="https:\/\/anichin\.(?:com\.co|moe)\/genres\/[a-z0-9-]+\/"[^>]*>([^<]+)<\/a>/g),
        ]
            .map((g) => g[1])
            .filter((g) => !!g)
            .map((g) => decodeEntities(cleanText(g)));
        out.push({
            title,
            slug,
            poster: poster ? decodeEntities(poster.startsWith("/") ? "https://anichin.moe" + poster : poster) : null,
            status: epx === "Ongoing" || epx === "Completed" ? epx : null,
            type: /<div class="typez[^"]*">([^<]+)<\/div>/.exec(block)?.[1]?.trim() ?? null,
            episode: epNum ? Number(epNum) : null,
            score: scoreRaw ? Number(scoreRaw) : null,
            genres: [...new Set(genres)],
        });
    }
    return out;
}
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
