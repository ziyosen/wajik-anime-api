// Scraper Komiku — lapisan fetch + orkestrasi parser.
// Mengikuti pola anoboy.scraper.ts: fetch global + UA Chrome,
// timeout 30 dtk, error kalau status bukan 2xx / body kosong.
// Parser menerima string HTML mentah (regex, lihat parsers/
// komiku.parser.ts). Kalau tim mau menyamakan dengan getHTML +
// node-html-parser, ganti fetchHTML() dengan getHTML() dari
// @helpers/getHTML.js — fungsi-fungsi di sini tidak bergantung
// pada cara HTML diambil.
//
// Gambar chapter TIDAK pernah diunduh/disimpan oleh scraper ini:
// getChapterImages hanya mengembalikan URL hotlink img.komiku.org
// untuk ditampilkan langsung oleh UI (lihat README).

import komikuConfig from "../configs/komiku.config.js";
import komikuParser from "../parsers/komiku.parser.js";
import type {
  IKomikuChapterDetails,
  IKomikuMangaDetails,
  IKomikuSearchCard,
} from "../interfaces/komiku.interface.js";

const { baseUrl, apiBaseUrl } = komikuConfig;

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function fetchHTML(url: string): Promise<string> {
  const r = await fetch(url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`Komiku HTTP ${r.status} untuk ${url}`);
  const html = await r.text();
  if (!html.trim()) throw new Error(`Komiku halaman kosong untuk ${url}`);
  return html;
}

const komikuScraper = {
  /** GET api.komiku.org/manga/?s=<keyword> — kartu manga (10/halaman). */
  async search(keyword: string): Promise<IKomikuSearchCard[]> {
    const url = `${apiBaseUrl}/manga/?s=${encodeURIComponent(keyword)}`;
    const html = await fetchHTML(url);
    return komikuParser.parseSearchResults(html);
  },

  /** GET /manga/<slug>/ — detail + daftar chapter lengkap (1 halaman). */
  async getMangaDetails(slug: string): Promise<IKomikuMangaDetails> {
    const html = await fetchHTML(`${baseUrl}/manga/${slug}/`);
    return komikuParser.parseMangaDetails(html, slug);
  },

  /**
   * GET /<chapterSlug>/ — daftar URL gambar chapter.
   * chapterSlug = segmen path tanpa slash, mis. "ao-ashi-chapter-1"
   * atau "one-piece-chapter-1201". Prefix chapter bisa beda dari
   * slug manga — jangan dibangun dari slug manga + nomor.
   */
  async getChapterImages(chapterSlug: string): Promise<IKomikuChapterDetails> {
    const html = await fetchHTML(`${baseUrl}/${chapterSlug}/`);
    return komikuParser.parseChapterImages(html, chapterSlug);
  },
};

export default komikuScraper;
