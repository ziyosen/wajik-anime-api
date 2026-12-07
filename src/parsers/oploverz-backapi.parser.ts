// Parser Oploverz backapi — fungsi MURNI (JSON mentah -> data
// normalisasi), tanpa fetch dan tanpa dependensi. Bisa dites dari
// fixture tanpa jaringan. API-nya JSON, jadi tidak ada parsing HTML
// seperti modul Anoboy — ini pengganti penuh parser HTML oploverz
// upstream wajik yang sudah tidak relevan (domain oploverz.am mati).
//
// Aturan pagination episode (daftar URUT MENURUN, terbaru dulu):
// halaman 1 = episode total..total-9, halaman terakhir = episode 1..10.
// Untuk episode n: page = floor((total - n) / perPage) + 1.

import type {
  IOploverzEpisodePage,
  IOploverzEpisodeRef,
  IOploverzRawEpisode,
  IOploverzRawPageMeta,
  IOploverzRawSeries,
  IOploverzSeriesCard,
  IOploverzSeriesDetails,
  IOploverzStreamHost,
  IOploverzStreamSource,
} from "../interfaces/oploverz-backapi.interface.js";

export function classifyStreamHost(url: string): IOploverzStreamHost {
  if (url.includes("blogger.com/video.g")) return "blogger";
  if (url.includes("upbolt.to/")) return "upbolt";
  if (url.includes("filedon.co/")) return "filedon";
  return "other";
}

export function parseStreamSources(
  raw: { source: string; url: string }[] | null | undefined,
): IOploverzStreamSource[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s) => s && typeof s.url === "string" && s.url.length > 0)
    .map((s) => {
      const host = classifyStreamHost(s.url);
      return {
        source: s.source ?? "",
        url: s.url,
        host,
        // Hanya Blogger yang terbukti bisa di-resolve dari VM
        // (resolver yang sama dengan modul Anoboy). upbolt 403 dari
        // VM 2026-12-06; filedon belum pernah di-resolve.
        verified: host === "blogger",
      };
    });
}

export function parseSeriesCard(raw: IOploverzRawSeries): IOploverzSeriesCard {
  return {
    title: raw.title,
    slug: raw.slug,
    poster: raw.poster ?? null,
    status: raw.status ?? null,
    score: raw.score ?? null,
    totalEpisodes: raw.totalEpisodes ?? 0,
    genres: (raw.genres ?? []).map((g) => g.name),
    studio: raw.studio?.name ?? null,
    season: raw.season?.name ?? null,
  };
}

export function parseSeriesList(raw: { meta?: IOploverzRawPageMeta; data?: IOploverzRawSeries[] }): {
  meta: IOploverzRawPageMeta | null;
  series: IOploverzSeriesCard[];
} {
  return {
    meta: raw.meta ?? null,
    series: (raw.data ?? []).map(parseSeriesCard),
  };
}

export function parseSeriesDetails(raw: { data?: IOploverzRawSeries }): IOploverzSeriesDetails {
  const d = raw.data;
  if (!d) throw new Error("Oploverz backapi: detail series kosong");
  return {
    ...parseSeriesCard(d),
    japaneseTitle: d.japaneseTitle ?? null,
    description: d.description ?? null,
    releaseDate: d.releaseDate ?? null,
    releaseType: d.releaseType ?? null,
    episodePages: Math.max(1, Math.ceil((d.totalEpisodes ?? 0) / 10)),
  };
}

export function parseEpisodeRef(raw: IOploverzRawEpisode): IOploverzEpisodeRef {
  const downloads = [];
  for (const dl of raw.downloadUrl ?? []) {
    for (const res of dl.resolutions ?? []) {
      for (const link of res.download_links ?? []) {
        downloads.push({
          format: dl.format ?? "",
          quality: res.quality ?? "",
          host: link.host ?? "",
          url: link.url ?? "",
        });
      }
    }
  }
  return {
    episode: Number(raw.episodeNumber) || 0,
    title: raw.title ?? null,
    subbed: raw.subbed ?? null,
    releasedAt: raw.releasedAt ?? null,
    streamSources: parseStreamSources(raw.streamUrl),
    downloads,
  };
}

export function parseEpisodePage(raw: {
  meta?: IOploverzRawPageMeta;
  data?: IOploverzRawEpisode[];
}): IOploverzEpisodePage {
  const meta = raw.meta ?? { currentPage: 1, firstPage: 1, lastPage: 1, perPage: 10, total: 0 };
  return {
    page: meta.currentPage,
    lastPage: meta.lastPage,
    perPage: meta.perPage,
    total: meta.total,
    episodes: (raw.data ?? []).map(parseEpisodeRef),
  };
}

/** Halaman daftar episode yang memuat episode n (daftar menurun). */
export function episodePageFor(totalEpisodes: number, episode: number, perPage = 10): number {
  if (!totalEpisodes || episode < 1 || episode > totalEpisodes) return 1;
  return Math.floor((totalEpisodes - episode) / perPage) + 1;
}

const oploverzBackapiParser = {
  classifyStreamHost,
  parseStreamSources,
  parseSeriesCard,
  parseSeriesList,
  parseSeriesDetails,
  parseEpisodeRef,
  parseEpisodePage,
  episodePageFor,
};

export default oploverzBackapiParser;
