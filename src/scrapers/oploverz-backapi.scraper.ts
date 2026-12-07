// Scraper Oploverz backapi — lapisan fetch JSON + orkestrasi parser.
// Menggantikan modul oploverz upstream wajik (scrape HTML di
// oploverz.am): jalur baru adalah API JSON publik backapi.oploverz.ac
// (tanpa auth, tanpa DOM parsing, sudah termasuk streamUrl +
// downloadUrl per episode).
// Kalau tim mau menyamakan dengan getHTML() bawaan wajik, ganti
// fetchJSON() dengan helper itu — fungsi-fungsi di sini tidak
// bergantung pada cara JSON diambil.

import oploverzBackapiConfig from "../configs/oploverz-backapi.config.js";
import oploverzBackapiParser from "../parsers/oploverz-backapi.parser.js";
import { resolveBlogger } from "../helpers/resolveBlogger.js";
import type {
  IOploverzEpisodeDetails,
  IOploverzEpisodePage,
  IOploverzSeriesCard,
  IOploverzSeriesDetails,
} from "../interfaces/oploverz-backapi.interface.js";

const { baseUrl, perPage } = oploverzBackapiConfig;

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function fetchJSON<T>(pathname: string): Promise<T> {
  const url = new URL(pathname, baseUrl);
  const r = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`Oploverz backapi HTTP ${r.status} untuk ${url}`);
  const data = (await r.json()) as T;
  if (data === null || data === undefined) {
    throw new Error(`Oploverz backapi respons kosong untuk ${url}`);
  }
  return data;
}

const oploverzBackapiScraper = {
  /** GET /api/series?q=<keyword> — 10 hasil per halaman. */
  async search(keyword: string, page = 1): Promise<{ meta: unknown; series: IOploverzSeriesCard[] }> {
    const raw = await fetchJSON<{
      meta?: import("../interfaces/oploverz-backapi.interface.js").IOploverzRawPageMeta;
      data?: import("../interfaces/oploverz-backapi.interface.js").IOploverzRawSeries[];
    }>(`/api/series?q=${encodeURIComponent(keyword)}&page=${page}`);
    const parsed = oploverzBackapiParser.parseSeriesList(raw);
    return { meta: parsed.meta, series: parsed.series };
  },

  /** GET /api/series — daftar katalog, 10 per halaman (total 990). */
  async listSeries(page = 1): Promise<{ meta: unknown; series: IOploverzSeriesCard[] }> {
    const raw = await fetchJSON<{
      meta?: import("../interfaces/oploverz-backapi.interface.js").IOploverzRawPageMeta;
      data?: import("../interfaces/oploverz-backapi.interface.js").IOploverzRawSeries[];
    }>(`/api/series?page=${page}`);
    const parsed = oploverzBackapiParser.parseSeriesList(raw);
    return { meta: parsed.meta, series: parsed.series };
  },

  /** GET /api/series/<slug> */
  async getSeriesDetails(slug: string): Promise<IOploverzSeriesDetails> {
    const raw = await fetchJSON<{
      data?: import("../interfaces/oploverz-backapi.interface.js").IOploverzRawSeries;
    }>(`/api/series/${encodeURIComponent(slug)}`);
    return oploverzBackapiParser.parseSeriesDetails(raw);
  },

  /** GET /api/series/<slug>/episodes?page=N — daftar menurun, 10/hal. */
  async getSeriesEpisodes(slug: string, page = 1): Promise<IOploverzEpisodePage> {
    const raw = await fetchJSON<{
      meta?: import("../interfaces/oploverz-backapi.interface.js").IOploverzRawPageMeta;
      data?: import("../interfaces/oploverz-backapi.interface.js").IOploverzRawEpisode[];
    }>(`/api/series/${encodeURIComponent(slug)}/episodes?page=${page}`);
    return oploverzBackapiParser.parseEpisodePage(raw);
  },

  /**
   * Detail satu episode + resolve stream.
   * - Cari nomor episode lewat halaman daftar yang tepat (dihitung dari
   *   totalEpisodes, tanpa scan 118 halaman).
   * - streamUrl Blogger -> resolveBlogger() sampai ada format (Range 206).
   * - streamUrl upbolt/filedon -> TIDAK di-resolve dari egress ini
   *   (upbolt 403 dari VM, terverifikasi 2026-12-06); tetap dikembalikan
   *   mentah di streamSources supaya UI/gateway bisa mencoba sendiri.
   * - stream: null kalau tidak ada Blogger yang berhasil — BUKAN error.
   */
  async getEpisodeDetails(slug: string, episode: number): Promise<IOploverzEpisodeDetails> {
    const details = await this.getSeriesDetails(slug);
    const page = oploverzBackapiParser.episodePageFor(details.totalEpisodes, episode, perPage);
    const list = await this.getSeriesEpisodes(slug, page);
    const found = list.episodes.find((e) => e.episode === episode);
    if (!found) {
      throw new Error(`Oploverz backapi: episode ${episode} tidak ada di ${slug} (total ${details.totalEpisodes})`);
    }
    let stream: IOploverzEpisodeDetails["stream"] = null;
    for (const src of found.streamSources) {
      if (src.host !== "blogger") continue;
      const res = await resolveBlogger(src.url);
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
    return {
      slug,
      episode,
      title: found.title,
      subbed: found.subbed,
      releasedAt: found.releasedAt,
      stream,
      streamSources: found.streamSources,
      downloads: found.downloads,
    };
  },
};

export default oploverzBackapiScraper;
