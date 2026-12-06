// Scraper Anoboy — lapisan fetch + orkestrasi parser.
// Mengikuti pola sumber lain di wajik (scrapeDOM -> parser), tapi
// parser Anoboy menerima string HTML mentah (lihat parsers/
// anoboy.parser.ts) karena markup-nya diparse dengan regex yang
// sudah terverifikasi lewat prototipe Python.
// Kalau tim mau menyamakan dengan getHTML + node-html-parser,
// ganti fetchHTML() dengan getHTML() dari @helpers/getHTML.js —
// fungsi-fungsi di sini tidak bergantung pada cara HTML diambil.

import anoboyConfig from "../configs/anoboy.config.js";
import anoboyParser from "../parsers/anoboy.parser.js";
import { resolveBlogger } from "../helpers/resolveBlogger.js";
import type {
  IAnoboyAnimeDetails,
  IAnoboyEpisodeDetails,
  IAnoboySearchCard,
} from "../interfaces/anoboy.interface.js";

const { baseUrl } = anoboyConfig;

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function fetchHTML(pathname: string): Promise<string> {
  const url = new URL(pathname, baseUrl);
  const r = await fetch(url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`Anoboy HTTP ${r.status} untuk ${url}`);
  const html = await r.text();
  if (!html.trim()) throw new Error(`Anoboy halaman kosong untuk ${url}`);
  return html;
}

const anoboyScraper = {
  /** GET /?s=<keyword> */
  async search(keyword: string): Promise<IAnoboySearchCard[]> {
    const html = await fetchHTML(`/?s=${encodeURIComponent(keyword)}`);
    return anoboyParser.parseSearchResults(html);
  },

  /** GET /anime/<slug>/ — halaman 1 daftar episode (~50 terbaru). */
  async getAnimeDetails(slug: string): Promise<IAnoboyAnimeDetails> {
    const html = await fetchHTML(`/anime/${slug}/`);
    return anoboyParser.parseAnimeDetails(html, slug);
  },

  /** GET /anime/<slug>/?episode_page=N — sambungan daftar episode. */
  async getAnimeEpisodePage(
    slug: string,
    page: number,
  ): Promise<IAnoboyAnimeDetails["episodes"]> {
    const html = await fetchHTML(`/anime/${slug}/?episode_page=${page}`);
    return anoboyParser.parseEpisodeList(html, slug);
  },

  /** GET /<slug>-episode-<n>-subtitle-indonesia/ + resolve stream. */
  async getEpisodeDetails(
    slug: string,
    episode: number,
  ): Promise<IAnoboyEpisodeDetails> {
    const url = `/${slug}-episode-${episode}-subtitle-indonesia/`;
    const html = await fetchHTML(url);
    const parsed = anoboyParser.parseEpisodePage(html, slug, episode, `${baseUrl}${url}`);
    // Resolve server pertama yang punya iframe Blogger; kalau token
    // mati, coba server berikutnya (multi-token, bukan multi-host).
    let stream: IAnoboyEpisodeDetails["stream"] = null;
    for (const server of parsed.servers) {
      if (!server.iframeSrc || !server.iframeSrc.includes("blogger.com/video.g")) continue;
      const res = await resolveBlogger(server.iframeSrc);
      if (res.formats.length > 0) {
        stream = {
          host: res.host,
          formats: res.formats,
          bestItag: res.bestItag,
          rangeStatus: res.rangeStatus,
          rangeContentType: res.rangeContentType,
        };
        break;
      }
    }
    return { ...parsed, stream };
  },
};

export default anoboyScraper;
