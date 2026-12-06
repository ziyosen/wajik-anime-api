// Tipe data Oploverz backapi — bentuk mentah sesuai JSON yang
// dikembalikan https://backapi.oploverz.ac (terverifikasi 2026-12-07)
// plus bentuk normalisasi yang dipakai scraper/controller wajik.
//
// Catatan bentuk mentah:
// - /api/series?q= & /api/series/<slug>/episodes?page= -> { meta, data: [] }
// - /api/series/<slug> -> { data: {...} } (tanpa meta)
// - episodeNumber berupa STRING ("1180"), streamUrl = [{source, url}]

export interface IOploverzRawGenre {
  id: number;
  name: string;
  slug: string;
}

export interface IOploverzRawSeries {
  id: number;
  seriesId: number;
  title: string;
  japaneseTitle: string | null;
  slug: string;
  description: string | null;
  releaseDate: string | null;
  status: string | null; // "Ongoing" | "Completed" | null
  poster: string | null;
  duration: string | null;
  releaseType: string | null; // "TV" | "Special" | "Live Action" | ...
  score: number | null;
  genres: IOploverzRawGenre[];
  studio: { id: number; name: string; slug: string } | null;
  season: { id: number; name: string; slug: string } | null;
  totalEpisodes: number;
  batchDownloadUrl: unknown;
}

export interface IOploverzRawStreamSource {
  source: string; // "Nonton Online 720p" | "sd" | "HD" | ...
  url: string;
}

export interface IOploverzRawDownloadLink {
  host: string;
  url: string;
}

export interface IOploverzRawDownload {
  format: string;
  resolutions: {
    quality: string;
    download_links: IOploverzRawDownloadLink[];
  }[];
}

export interface IOploverzRawEpisode {
  id: number;
  subbed: string | null; // "Sub"
  title: string | null;
  episodeNumber: string; // "1180" — string di API
  downloadUrl: IOploverzRawDownload[];
  streamUrl: IOploverzRawStreamSource[];
  releasedAt: string | null;
  isDraft: boolean;
  series?: IOploverzRawSeries;
}

export interface IOploverzRawPageMeta {
  currentPage: number;
  firstPage: number;
  lastPage: number;
  perPage: number;
  total: number;
}

// ---- Bentuk normalisasi (yang dikembalikan scraper) ----

export interface IOploverzSeriesCard {
  title: string;
  slug: string;
  poster: string | null;
  status: string | null;
  score: number | null;
  totalEpisodes: number;
  genres: string[];
  studio: string | null;
  season: string | null;
}

export interface IOploverzSeriesDetails extends IOploverzSeriesCard {
  japaneseTitle: string | null;
  description: string | null;
  releaseDate: string | null;
  releaseType: string | null;
  episodePages: number; // = ceil(totalEpisodes / perPage)
}

export type IOploverzStreamHost = "blogger" | "upbolt" | "filedon" | "other";

export interface IOploverzStreamSource {
  source: string;
  url: string;
  host: IOploverzStreamHost;
  // true hanya kalau host sudah terbukti bisa di-resolve dari egress ini.
  // upbolt 403 dari VM (terverifikasi 2026-12-06) -> false, perlu cek gateway.
  verified: boolean;
}

export interface IOploverzDownloadLink {
  format: string;
  quality: string;
  host: string;
  url: string;
}

export interface IOploverzEpisodeRef {
  episode: number;
  title: string | null;
  subbed: string | null;
  releasedAt: string | null;
  streamSources: IOploverzStreamSource[];
  downloads: IOploverzDownloadLink[];
}

export interface IOploverzEpisodePage {
  page: number;
  lastPage: number;
  perPage: number;
  total: number;
  episodes: IOploverzEpisodeRef[];
}

export interface IOploverzStreamFormat {
  itag: number; // 18 = 360p, 22 = 720p
  mime: string | null;
  durS: number | null;
  url: string; // googlevideo videoplayback, bertanda tangan, ±8 jam
}

export interface IOploverzEpisodeDetails {
  slug: string;
  episode: number;
  title: string | null;
  subbed: string | null;
  releasedAt: string | null;
  // Stream langsung yang sudah terverifikasi via Range request (206).
  // Terisi HANYA kalau ada streamUrl Blogger yang berhasil di-resolve.
  // null kalau episode cuma punya upbolt/filedon (belum terverifikasi
  // dari egress ini) atau semua token Blogger mati.
  stream: {
    host: string;
    formats: IOploverzStreamFormat[];
    bestItag: number | null;
    rangeStatus: number | null;
    rangeContentType: string | null;
  } | null;
  // Semua sumber stream mentah dari backapi, apa adanya.
  streamSources: IOploverzStreamSource[];
  downloads: IOploverzDownloadLink[];
}
