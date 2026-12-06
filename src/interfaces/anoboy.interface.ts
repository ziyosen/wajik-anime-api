// Tipe data Anoboy — mengikuti bentuk interface sumber lain di wajik
// (oploverz/samehadaku), tapi field-nya disesuaikan dengan yang
// benar-benar ada di HTML Anoboy (terverifikasi 2026-12-06).

export interface IAnoboySearchCard {
  title: string;
  slug: string;
  poster: string | null;
  url: string;
}

export interface IAnoboyEpisodeRef {
  episode: number;
  url: string;
  label: string;
}

export interface IAnoboyAnimeDetails {
  title: string;
  slug: string;
  status: string | null; // "Ongoing" | "Completed" | null
  poster: string | null;
  synopsis: string | null;
  genres: string[];
  totalEpisodes: number; // = nomor episode terbaru
  episodes: IAnoboyEpisodeRef[]; // halaman 1 = ~50 terbaru
  episodePages: number; // jumlah halaman ?episode_page=N
}

export interface IAnoboyServer {
  label: string; // "Video" | "HD-1" | "HD-2" | ...
  iframeSrc: string | null; // https://www.blogger.com/video.g?token=...
}

export interface IAnoboyStreamFormat {
  itag: number; // 18 = 360p, 22 = 720p
  mime: string | null;
  durS: number | null;
  url: string; // googlevideo videoplayback, bertanda tangan, ±8 jam
}

export interface IAnoboyEpisodeDetails {
  slug: string;
  episode: number;
  url: string;
  servers: IAnoboyServer[];
  // Stream langsung yang sudah terverifikasi via Range request (206).
  // null kalau semua token mati (kasus: Tokyo Revengers ep 1).
  stream: {
    host: string;
    formats: IAnoboyStreamFormat[];
    bestItag: number | null;
    rangeStatus: number | null;
    rangeContentType: string | null;
  } | null;
  downloads: { url: string; label: string }[];
}
