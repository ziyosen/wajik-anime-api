// Komikstation (komikstation.org) — fallback komik Indo kedua.
// Terverifikasi 2026-12-19: detail /manga/<slug>/, chapter
// /<slug>-chapter-<n>/, gambar hotlink 200. Search /?s= kena CF,
// jadi pencarian tetap lewat Komikcast.
import getHTML from "../helpers/getHTML.js";
import komikindoParser from "../parsers/komikindo.parser.js";
const baseUrl = "https://komikstation.org";
const komikstationScraper = {
    async getMangaDetails(slug) {
        const html = await getHTML(baseUrl, `/manga/${slug}/`);
        return komikindoParser.parseMangaDetails(html, slug);
    },
    async getChapterImages(chapterSlug) {
        const html = await getHTML(baseUrl, `/${chapterSlug}/`);
        return komikindoParser.parseChapterImages(html, chapterSlug);
    },
};
export default komikstationScraper;
