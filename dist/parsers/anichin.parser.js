// Parser Anichin — parsing HTML statis dengan regex, TANPA node-html-parser.
// Alasan: sama seperti Anoboy — pola markup Anichin sudah terbukti stabil
// lewat probe donghua-anichin-probe.py (2026-12-06, 2 judul,
// ujung-ke-ujung) dan regex di sini adalah port dari probe itu, jadi
// perilakunya sudah terverifikasi. Semua fungsi murni (string in ->
// data out) sehingga gampang diuji tanpa HTTP: lihat test/test-anichin.ts.
//
// Pola URL yang dipakai Anichin:
//   detail   : .moe /<slug>/ (katalog .moe slug polos, episode
//              lengkap) dan .com.co /series/<slug>/ (episode sering
//              terpotong, tapi sinopsis asli)
//   episode  : /<slug>-episode-<NN>-subtitle-indonesia/  (NN 2 digit, 03/04/05;
//              3 digit kalau >= 100, mis. 114), varian -episode-<NN>-tamat-/
//              -end-/-subtitle-indonesia-2/, tanpa suffix /-episode-<NN>/,
//              dan movie /<slug>-subtitle-indonesia/ (epl-num "Movie")
//   pencarian: /?s=<keyword>
//   server   : .com.co /<...>/v/<N>/; .moe option mirror value=base64
//              HTML iframe (bukan URL)
//   katalog  : .moe /anime/?type=Donghua|Movie
function stripTags(s) {
    return s.replace(/<[^>]+>/g, " ");
}
function cleanText(s) {
    return stripTags(s).replace(/\s+/g, " ").trim();
}
function decodeEntities(s) {
    return s
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#039;|&#8217;/g, "'")
        .replace(/&mdash;/g, "—")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">");
}
/** Absolutkan URL relatif .moe (poster/genre/episode). */
function absolutize(u) {
    if (!u)
        return null;
    const clean = decodeEntities(u);
    if (clean.startsWith("//"))
        return "https:" + clean;
    if (clean.startsWith("/"))
        return "https://anichin.moe" + clean;
    return clean;
}
export const anichinParser = {
    /**
     * Kartu hasil pencarian `/?s=<keyword>`: article.bs > a.tip.
     * .moe href slug polos /<slug>/, .com.co /series/<slug>/.
     * Kartu episode (slug -episode-/-subtitle-indonesia) dibuang.
     */
    parseSearchResults(html) {
        const out = [];
        const seen = new Set();
        for (const art of html.matchAll(/<article class="bs"[^>]*>([\s\S]*?)<\/article>/g)) {
            const block = art[1];
            if (!block)
                continue;
            const a = /<a href="(?:https:\/\/anichin\.(?:com\.co|moe))?\/(?:series\/)?([a-z0-9][a-z0-9-]*)\/"[^>]*title="([^"]+)"/.exec(block)
                ?? /<a href="(?:https:\/\/anichin\.(?:com\.co|moe))?\/(?:series\/)?([a-z0-9][a-z0-9-]*)\/"[^>]*class="tip"/.exec(block);
            if (!a)
                continue;
            const slug = a[1];
            if (!slug || /-episode-\d|-subtitle-indonesia/.test(slug))
                continue;
            if (seen.has(slug))
                continue;
            seen.add(slug);
            const img = /<img[^>]*data-src="([^"]+)"/.exec(block)?.[1]
                ?? /<img[^>]*src="([^"]+)"/.exec(block)?.[1]
                ?? null;
            const h2 = /<h2[^>]*>([^<]+)<\/h2>/.exec(block)?.[1];
            out.push({
                slug,
                poster: img && !img.startsWith("data:") ? absolutize(img) : null,
                title: decodeEntities(cleanText(h2 ?? a[2] ?? slug)),
                url: `https://anichin.moe/${slug}/`,
            });
        }
        return out;
    },
    /** Daftar episode dari seksi .eplister halaman series. */
    parseEpisodeList(html, slug) {
        // Struktur nyata .eplister (com.co + .moe, terverifikasi
        // 2026-12-19): <a href="..."><div class="epl-num">03</div>
        // <div class="epl-title">... Episode 03 ...</div>. href .moe
        // relatif, .com.co absolut. Pola href bervariasi:
        //   -episode-03-subtitle-indonesia/  -episode-42-tamat-subtitle-.../
        //   -episode-14-end-subtitle-.../    -episode-01-subtitle-indonesia-2/
        //   -episode-237-263-...-tamat-subtitle-.../  -episode-01/ (tanpa suffix)
        //   movie: /<slug>-subtitle-indonesia/ dengan epl-num "Movie"
        // Prefix episode TIDAK selalu = slug series. Jadi ambil semua
        // tautan di dalam .eplister saja (otoritatif; sidebar di luar
        // seksi tidak ikut), nomor dari .epl-num (otoritatif), fallback
        // dari href. Movie = episode 1.
        const start = html.indexOf('class="eplister"');
        const seg = start >= 0 ? html.slice(start, start + 800000) : "";
        const end = seg.indexOf("</ul>");
        const scope = end > 0 ? seg.slice(0, end) : seg;
        const byNum = new Map();
        const add = (href, numRaw, labelRaw) => {
            const url = absolutize(href);
            if (!url)
                return;
            let num = Number.parseInt(numRaw, 10);
            if (!Number.isFinite(num)) {
                const fromHref = /-episode-(\d+)(?:[-/]|$)/.exec(href)?.[1];
                if (fromHref)
                    num = Number(fromHref);
                else if (/movie/i.test(numRaw) || /-(?:movie-)?subtitle-indonesia(?:-\d+)?\/?$/.test(href))
                    num = 1;
                else
                    return;
            }
            if (num < 1)
                return;
            // Duplikat nomor (mis. The First Order: S2 ep01/02 + S1
            // ep01..16 dalam satu daftar): utamakan prefix href persis
            // slug series (= season yang diminta), lalu prefix slug-.
            const path = url.replace(/^https?:\/\/[^/]+/, "");
            const prefix = path.replace(/^\//, "").replace(/-episode-\d+.*$/, "").replace(/\/$/, "");
            const score = prefix === slug ? 2 : prefix.startsWith(slug + "-") ? 1 : 0;
            const prev = byNum.get(num);
            if (prev && prev.score >= score)
                return;
            byNum.set(num, {
                episode: num,
                url,
                label: labelRaw
                    ? decodeEntities(cleanText(labelRaw))
                    : num === 1 && /movie/i.test(numRaw)
                        ? "Movie"
                        : `Episode ${num}`,
                score,
            });
        };
        for (const m of scope.matchAll(/<a href="([^"]+)"[^>]*>\s*<div class="epl-num">([^<]*)<\/div>\s*<div class="epl-title">([^<]*)<\/div>/g)) {
            if (m[1])
                add(m[1], m[2] ?? "", m[3]);
        }
        if (byNum.size === 0) {
            // Fallback href saja (markup tanpa .epl-num/.epl-title).
            for (const m of scope.matchAll(/href="((?:https:\/\/anichin\.(?:com\.co|moe))?\/[^"]*?-episode-(\d+)(?:-[^"/]*)?\/?)"/g)) {
                if (m[1] && m[2])
                    add(m[1], m[2]);
            }
            for (const m of scope.matchAll(/href="((?:https:\/\/anichin\.(?:com\.co|moe))?\/[^"]*?-(?:movie-)?subtitle-indonesia(?:-\d+)?\/)"/g)) {
                if (m[1] && !/-episode-\d/.test(m[1]))
                    add(m[1], "Movie");
            }
        }
        return [...byNum.values()]
            .sort((a, b) => a.episode - b.episode)
            .map(({ episode, url, label }) => ({ episode, url, label }));
    },
    /** Halaman series lengkap. Semua episode dalam satu halaman. */
    parseAnimeDetails(html, slug) {
        const title = html.match(/<h1 class="entry-title"[^>]*>([^<]+)<\/h1>/)?.[1]?.trim()
            ?? html.match(/<title>Nonton ([^<]+?) Sub Indo/)?.[1]?.trim()
            ?? slug;
        const status = html.match(/<b>Status:<\/b>\s*([A-Za-z]+)/)?.[1] ?? null;
        // og:image .moe relatif (/wp-content/...) — absolutkan.
        const poster = absolutize(html.match(/<meta property="og:image" content="([^"]+)"/)?.[1] ?? null);
        const synopsisRaw = html.match(/<div class="entry-content"[^>]*>([\s\S]{0,5000}?)<\/div>/i)?.[1];
        // Genre ada di .genxed: <a href=".../genres/<slug>/" rel="tag">Label</a>
        // (.moe href relatif /genres/<slug>/)
        const genxed = html.match(/<div class="genxed">([\s\S]*?)<\/div>/)?.[1] ?? "";
        const genres = [...genxed.matchAll(/href="(?:https:\/\/anichin\.(?:com\.co|moe))?\/genres\/[a-z0-9-]+\/" rel="tag">([^<]+)<\/a>/g)]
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
    /**
     * Halaman episode: iframe embed + dropdown server mirror.
     * .com.co: option value = URL halaman server /v/N/.
     * .moe: option value = base64 HTML iframe — decode, ambil src
     * jadi iframeSrc (serverPageUrl null). Iframe langsung di
     * halaman tetap dipakai mengisi server yang belum punya
     * iframeSrc (server default) walau serverPageUrl ada.
     */
    parseEpisodePage(html, slug, episode, url) {
        const iframes = [];
        for (const m of html.matchAll(/<iframe[^>]*(?:data-litespeed-src|src)="(https?:\/\/[^"]+)"/gi)) {
            const fSrc = m[1] ? decodeEntities(m[1]) : null;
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
                if (/^https?:\/\//.test(val)) {
                    servers.push({ label: lab.trim(), serverPageUrl: val, iframeSrc: null });
                }
                else {
                    const iframeSrc = decodeMirrorIframe(val);
                    if (iframeSrc)
                        servers.push({ label: lab.trim(), serverPageUrl: null, iframeSrc });
                }
            }
        }
        // Isi iframeSrc dari iframe langsung untuk server /v/N/ yang
        // belum punya (yang pertama = server default yang sedang
        // tampil); sisanya diisi scraper dari halaman servernya.
        const used = new Set(servers.map((s) => s.iframeSrc).filter(Boolean));
        for (const server of servers) {
            if (server.iframeSrc)
                continue;
            const direct = iframes.find((src) => !used.has(src));
            if (!direct)
                break;
            server.iframeSrc = direct;
            used.add(direct);
        }
        // Iframe langsung yang tidak terwakili mirror mana pun tetap
        // jadi server (embed-first UI tidak boleh kehilangan sumber).
        for (const src of iframes) {
            if (!used.has(src))
                servers.unshift({ label: hostLabel(src), serverPageUrl: null, iframeSrc: src });
        }
        // Dedupe iframeSrc sama (label pertama menang).
        const seen = new Set();
        const deduped = servers.filter((s) => {
            if (!s.iframeSrc)
                return true;
            if (seen.has(s.iframeSrc))
                return false;
            seen.add(s.iframeSrc);
            return true;
        });
        return { slug, episode, url, servers: deduped };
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
/** Option mirror .moe: value base64 HTML iframe -> src iframe. */
function decodeMirrorIframe(value) {
    let decoded;
    try {
        decoded = Buffer.from(value.replace(/\s+/g, ""), "base64").toString("utf-8");
    }
    catch {
        return null;
    }
    if (!/<iframe/i.test(decoded))
        return null;
    const src = /<iframe[^>]*\ssrc="([^"]+)"/i.exec(decoded)?.[1]
        ?? /<iframe[^>]*\ssrc='([^']+)'/i.exec(decoded)?.[1]
        ?? null;
    if (!src)
        return null;
    const clean = decodeEntities(src.trim());
    if (clean.startsWith("//"))
        return "https:" + clean;
    return /^https?:\/\//.test(clean) ? clean : null;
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
