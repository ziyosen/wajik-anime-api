// Parser Komiku — parsing HTML statis dengan regex, TANPA node-html-parser.
// Mengikuti pola anoboy.parser.ts (regex atas string HTML, fungsi murni
// string -> data, gampang diuji tanpa HTTP: lihat test/test-komiku.ts).
//
// Pola URL yang dipakai Komiku (terverifikasi 2026-12-06/07 dari VM):
//   pencarian : https://api.komiku.org/manga/?s=<keyword> (kartu .bge)
//   detail    : /manga/<slug>/
//   chapter   : /<prefix>-chapter-<n>/  (n bisa "06" atau "1-1"/"140-5";
//               prefix chapter BISA beda dari slug manga, mis.
//               chapter "one-piece-..." -> manga "komik-one-piece-indo")
//   gambar    : <img data-src="https://img.komiku.org/..."> class "klazy",
//               id numerik = urutan baca (LAZY-LOAD: URL ada di data-src,
//               BUKAN di src — jangan parse src!)
//
// Perhatian pencarian: JANGAN pakai api.komiku.org/?s= (tanpa /manga/) —
// endpoint itu mengembalikan feed update chapter (kartu "Untitled"),
// bukan kartu manga. Dan query harus kata dipisah spasi ("ao ashi");
// "ao-ashi" (tanda hubung) mengembalikan "Tidak ada hasil".
// Catatan: parser ini TIDAK mengimpor komiku.config.ts supaya bisa
// dijalankan langsung oleh Node type-stripping tanpa build (lihat
// test/test-komiku.ts — sama seperti anoboy.parser.ts yang tidak
// mengimpor anoboy.config.ts). Nilai di bawah HARUS sama dengan
// baseUrl di src/configs/komiku.config.ts.
const baseUrl = "https://komiku.org";
function stripTags(s) {
    return s.replace(/<[^>]+>/g, " ");
}
function cleanText(s) {
    return stripTags(s).replace(/\s+/g, " ").trim();
}
function decodeEntities(s) {
    return s
        .replace(/&#038;/g, "&")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#039;|&#39;|&#8217;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">");
}
/** URL gambar: spasi -> %20. */
function encodeImageUrl(url) {
    return decodeEntities(url).trim().replace(/ /g, "%20");
}
/**
 * Normalisasi nomor chapter dari potongan href atau label.
 * "06" -> 6, "1-1" -> 1.1, "140-5" -> 140.5, "Chapter 410" -> 410.
 * Mengembalikan null kalau tidak ada angka yang bisa dibaca.
 */
export function normalizeChapterNumber(raw) {
    const m = raw.match(/(\d+)(?:[-.](\d+))?/);
    if (!m)
        return null;
    const whole = Number(m[1]);
    const frac = m[2] ? Number(m[2]) : 0;
    // Bagian desimal ditulis sesudah "-" atau "." di URL Komiku
    // ("chapter-1-1" = Chapter 1.1). "chapter-06" -> 6 (tanpa desimal).
    if (m[2] === undefined)
        return whole;
    // Hindari "140-5" dibaca sebagai 140.05: pecahan ditulis apa adanya.
    return whole + frac / Math.pow(10, m[2].length);
}
/** Ambil nomor chapter dari href "...-chapter-<n>/" atau "...-chapter-<a>-<b>/". */
function chapterNumberFromHref(href) {
    const m = href.match(/-chapter-(\d+)(?:[-.](\d+))?\/*$/);
    if (!m)
        return null;
    const whole = m[1];
    if (!whole)
        return null;
    return normalizeChapterNumber(m[2] ? `${whole}-${m[2]}` : whole);
}
export const komikuParser = {
    /**
     * Kartu hasil pencarian `api.komiku.org/manga/?s=<keyword>`:
     * blok `<div class="bge">` berisi kartu manga (href /manga/<slug>/,
     * img poster, <b>Tipe</b>, tautan chapter Awal/Terbaru).
     */
    parseSearchResults(html) {
        const out = [];
        const seen = new Set();
        for (const block of html.split('<div class="bge">').slice(1)) {
            const slug = block.match(/href="\/manga\/([a-z0-9-]+)\/"/)?.[1];
            if (!slug || seen.has(slug))
                continue;
            const titleRaw = block.match(/<h3>([^<]+)<\/h3>/)?.[1];
            if (!titleRaw)
                continue; // blok chapter ("Untitled") bukan kartu manga
            seen.add(slug);
            const poster = block.match(/<img[^>]*src="([^"]+)"[^>]*>/)?.[1] ?? null;
            const type = block.match(/<div class="tpe1_inf">\s*<b>([^<]+)<\/b>/)?.[1]?.trim() ?? null;
            // Tautan chapter Awal / Terbaru di dalam kartu.
            let firstChapter = null;
            let latestChapter = null;
            for (const m of block.matchAll(/<a href="(\/[a-z0-9-]+-chapter-[0-9]+(?:-[0-9]+)?\/)"[^>]*>\s*<span>(Awal|Terbaru):\s*<\/span>\s*<span>([^<]+)<\/span>/g)) {
                const chHref = m[1];
                const chLabel = m[3];
                if (!chHref || !chLabel)
                    continue;
                const num = chapterNumberFromHref(chHref) ?? normalizeChapterNumber(chLabel);
                if (m[2] === "Awal")
                    firstChapter = num;
                else
                    latestChapter = num;
            }
            out.push({
                title: decodeEntities(cleanText(titleRaw)),
                slug,
                poster: poster ? encodeImageUrl(poster) : null,
                url: `${baseUrl}/manga/${slug}/`,
                type,
                firstChapter,
                latestChapter,
            });
        }
        return out;
    },
    /**
     * Daftar chapter dari tabel #Daftar_Chapter halaman detail.
     * Dibatasi ke tabel itu supaya tautan navigasi (Next/Prev) di luar
     * tabel tidak ikut; dedupe berdasarkan nomor ternormalisasi
     * (mis. href "chapter-06" cuma satu entri bernomor 6).
     */
    parseChapterList(html, _mangaSlug) {
        const tableStart = html.indexOf('id="Daftar_Chapter"');
        const seg = tableStart >= 0 ? html.slice(tableStart) : html;
        const tableEnd = seg.indexOf("</table>");
        const table = tableEnd >= 0 ? seg.slice(0, tableEnd) : seg;
        const refs = [];
        const seen = new Set();
        for (const m of table.matchAll(/<a href="\/([a-z0-9-]+-chapter-[0-9]+(?:-[0-9]+)?)\/"[^>]*title="([^"]*)"[^>]*>([\s\S]{0,300}?)<\/a>/g)) {
            const chapterSlug = m[1];
            if (!chapterSlug)
                continue;
            const num = chapterNumberFromHref(`/${chapterSlug}/`);
            if (num === null || seen.has(num))
                continue;
            seen.add(num);
            const labelRaw = (m[3] ?? "").match(/<b>([^<]+)<\/b>/)?.[1] ?? m[2] ?? `Chapter ${num}`;
            refs.push({
                chapter: num,
                chapterSlug,
                url: `${baseUrl}/${chapterSlug}/`,
                label: decodeEntities(cleanText(labelRaw)),
            });
        }
        refs.sort((a, b) => a.chapter - b.chapter);
        return refs;
    },
    /** Halaman detail lengkap (/manga/<slug>/). */
    parseMangaDetails(html, slug) {
        // Judul diambil dari dalam <h1> — JANGAN match itemprop="name"
        // di seluruh dokumen: breadcrumb di atas juga punya span itu
        // (isinya "Komiku") dan akan menang kalau dicari global.
        const h1 = html.match(/<h1[^>]*>([\s\S]{0,300}?)<\/h1>/)?.[1] ?? "";
        const title = h1.match(/<span itemprop="name"[^>]*>([^<]+)<\/span>/)?.[1]?.trim() ||
            html.match(/<tr><td>Judul:<\/td><td[^>]*>([^<]+)<\/td><\/tr>/)?.[1]?.trim() ||
            html.match(/<title>(?:Komik\s+)?([^<]+?)\s*-\s*Komiku<\/title>/)?.[1]?.trim() ||
            slug;
        const altTitle = html.match(/<tr><td>Judul Alternatif:<\/td><td>([^<]*)<\/td><\/tr>/)?.[1]?.trim() || null;
        const type = html.match(/<tr><td>Tipe:<\/td><td><strong>([^<]+)<\/strong><\/td><\/tr>/)?.[1]?.trim() ?? null;
        const status = html.match(/<tr><td>Status:<\/td><td>(Ongoing|Completed)<\/td><\/tr>/)?.[1] ?? null;
        const author = html.match(/<tr><td>Author:<\/td><td>([^<]*)<\/td><\/tr>/)?.[1]?.trim() || null;
        const poster = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1] ?? null;
        const synopsisRaw = html.match(/<p class="desc"[^>]*>([\s\S]{0,5000}?)<\/p>/)?.[1];
        // Genre HANYA dari baris Genre tabel detail (.inftable >
        // <tr><td>Genre:</td><td><ul class="genre">...), bukan semua
        // tautan /genre/ sehalaman (rekomendasi di bawah ikut terbawa).
        const genreRow = html.match(/<tr><td>Genre:<\/td><td>([\s\S]*?)<\/td><\/tr>/)?.[1] ?? "";
        const genres = [
            ...genreRow.matchAll(/<a href="\/genre\/[a-z0-9-]+\/"[^>]*>\s*<span>([^<]+)<\/span>/g),
        ]
            .map((m) => m[1])
            .filter((g) => !!g)
            .map((g) => decodeEntities(cleanText(g)));
        const chapters = this.parseChapterList(html, slug);
        const latest = chapters.length ? chapters[chapters.length - 1].chapter : 0;
        return {
            title: decodeEntities(cleanText(title)),
            slug,
            altTitle: altTitle ? decodeEntities(cleanText(altTitle)) : null,
            type,
            status,
            author: author ? decodeEntities(cleanText(author)) : null,
            poster: poster ? encodeImageUrl(poster) : null,
            synopsis: synopsisRaw ? decodeEntities(cleanText(synopsisRaw)) : null,
            genres: [...new Set(genres)],
            totalChapters: chapters.length,
            latestChapter: latest,
            chapters,
        };
    },
    /**
     * Halaman chapter (/<prefix>-chapter-<n>/): daftar gambar baca.
     * Gambar ada di <img class="klazy"> dengan URL di atribut data-src
     * (lazy-load) — BUKAN src. Urutan baca dari atribut id numerik;
     * kalau id tidak ada, pakai urutan kemunculan di dokumen.
     */
    parseChapterImages(html, chapterSlug) {
        const title = html.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1]?.trim() ||
            html.match(/<title>([^<]+?)\s*-\s*Komiku<\/title>/)?.[1]?.trim() ||
            chapterSlug;
        const mangaSlug = html.match(/href="\/manga\/([a-z0-9-]+)\/"/)?.[1] ?? null;
        const mangaTitle = html.match(/<meta property="og:title" content="([^<"]+?)\s+Chapter\s/)?.[1]?.trim() ??
            (title.includes(" Chapter ") ? title.split(" Chapter ")[0] : null);
        const chapter = chapterNumberFromHref(`/${chapterSlug}/`) ?? 0;
        const images = [];
        const seen = new Set();
        for (const m of html.matchAll(/<img[^>]*>/g)) {
            const tag = m[0];
            if (!/klazy/.test(tag))
                continue;
            // Host gambar bisa ganti (img.komiku.org terbukti mati
            // 2026-12-19): terima host https apa pun di img.klazy,
            // buang banner/logo/gif. Host mati disaring di controller
            // (fallback sumber lain), bukan di parser.
            const rawUrl = tag.match(/data-src="(https:\/\/[^"]+)"/)?.[1]
                ?? tag.match(/src="(https:\/\/[^"]+)"/)?.[1];
            if (!rawUrl)
                continue;
            const url = encodeImageUrl(rawUrl);
            if (/logo|avatar|banner|icon/i.test(url) || /\.gif(\?|$)/i.test(url))
                continue;
            if (seen.has(url))
                continue;
            seen.add(url);
            const idAttr = tag.match(/id="(\d+)"/)?.[1];
            images.push({
                page: idAttr ? Number(idAttr) : images.length + 1,
                url,
            });
        }
        images.sort((a, b) => a.page - b.page);
        // Nomor ulang berurutan 1..N sesuai urutan baca (id di HTML sudah
        // berurutan, tapi jangan percaya buta — yang dipakai urutan sort).
        images.forEach((img, i) => {
            img.page = i + 1;
        });
        let prevChapterSlug = null;
        let nextChapterSlug = null;
        for (const m of html.matchAll(/<a href="\/([a-z0-9-]+-chapter-[0-9]+(?:-[0-9]+)?)\/"[^>]*>([\s\S]{0,60}?)<\/a>/g)) {
            const navSlug = m[1];
            const navText = m[2];
            if (!navSlug || !navText)
                continue;
            const text = cleanText(navText);
            if (/berikutnya|next/i.test(text))
                nextChapterSlug = navSlug;
            if (/sebelumnya|prev/i.test(text))
                prevChapterSlug = navSlug;
        }
        return {
            chapterSlug,
            chapter,
            title: decodeEntities(cleanText(title)),
            mangaSlug,
            mangaTitle: mangaTitle ? decodeEntities(mangaTitle) : null,
            url: `${baseUrl}/${chapterSlug}/`,
            prevChapterSlug,
            nextChapterSlug,
            images,
        };
    },
};
export default komikuParser;
