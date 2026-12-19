// Komikindo (komikindo.sh) — detail /komik/<id>-<slug>/, chapter
// /<slug>-chapter-<n>/. HTML 403 dari jaringan Keira, hidup dari
// Railway; gambar CDN *.lol/*.asia hidup dengan Referer komikindo.sh
// / tanpa Referer (proxy UI yang mengatur itu).
import getHTML from "@helpers/getHTML.js";
import komikindoConfig from "@configs/komikindo.config.js";
import komikindoParser from "@parsers/komikindo.parser.js";

const { baseUrl } = komikindoConfig;

const komikindoScraper = {
  async search(keyword: string) {
    const html = await getHTML(
      baseUrl,
      `/?s=${encodeURIComponent(keyword)}&post_type=wp-manga`,
    );
    return komikindoParser.parseSearchResults(html, keyword);
  },
  async getMangaDetails(slug: string) {
    const html = await getHTML(baseUrl, `/komik/${slug}/`);
    return komikindoParser.parseMangaDetails(html, slug);
  },
  async getChapterImages(chapterSlug: string) {
    const html = await getHTML(baseUrl, `/${chapterSlug}/`);
    return komikindoParser.parseChapterImages(html, chapterSlug);
  },
};

export default komikindoScraper;
