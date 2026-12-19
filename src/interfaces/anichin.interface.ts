// Tipe data Anichin — mengikuti bentuk interface Anoboy di wajik
// (search card, details, episode, server, stream), tapi field-nya
// disesuaikan dengan yang benar-benar ada di HTML Anichin
// (terverifikasi 2026-12-07: series Dao + Tales of Herding Gods).
//
// Perbedaan utama vs Anoboy:
// - Series .moe di /<slug>/ (slug katalog polos, episode lengkap),
//   .com.co di /series/<slug>/ (episode terpotong, sinopsis asli);
//   daftar episode satu halaman, tanpa pagination. Movie = 1
//   episode (episode 1, label "Movie").
// - Embed multi-HOST (OK.ru / Dailymotion), bukan multi-token satu
//   host — stream-nya HLS (m3u8), bukan mp4 progresif.
// - Server dropdown .com.co berisi URL halaman server /v/N/;
//   .moe berisi base64 HTML iframe (di-decode parser jadi
//   iframeSrc). Embed iframeSrc adalah jalur putar utama UI;
//   hlsUrl OK.ru segmennya 400 bila Origin bukan ok.ru.

export interface IAnichinSearchCard {
  title: string;
  slug: string;
  poster: string | null;
  url: string;
}

export interface IAnichinEpisodeRef {
  episode: number;
  url: string;
  label: string;
}

export interface IAnichinAnimeDetails {
  title: string;
  slug: string;
  status: string | null; // "Ongoing" | "Completed" | null
  poster: string | null;
  synopsis: string | null;
  genres: string[];
  totalEpisodes: number; // = nomor episode terbaru
  episodes: IAnichinEpisodeRef[]; // semua episode, satu halaman
}

export interface IAnichinServer {
  label: string; // "OK.ru" | "Dailymotion" | "Video" | ...
  serverPageUrl: string | null; // https://anichin.com.co/.../v/1/
  iframeSrc: string | null; // https://ok.ru/videoembed/<id> | geo.dailymotion.com/...
}

export interface IAnichinOkruFormat {
  quality: string; // mobile | lowest | low | sd | hd | full
  url: string; // vkuser.net, bertanda tangan + expiry
}

export interface IAnichinStream {
  host: string; // "ok.ru" | "dailymotion"
  hlsUrl: string; // manifest m3u8
  // OK.ru saja: varian kualitas dari halaman videoembed.
  formats: IAnichinOkruFormat[];
  // Dailymotion saja: id video + judul dari metadata uploader.
  videoId: string | null;
  embedTitle: string | null;
  // URL embed iframe ASLI dari halaman episode (iframeSrc sumber
  // stream ini) — bukan konstruksi player.html (403). UI
  // embed-first memakai ini + servers[].iframeSrc.
  embedUrl: string | null;
  // Hasil pengecekan manifest apa adanya — DICATAT, bukan disaring.
  // Dailymotion 403 dari VM ini (2026-12-06/07) tapi 200 dari
  // gateway menurut Hermes; hlsUrl TETAP dikembalikan supaya UI /
  // gateway bisa mencoba sendiri.
  hlsStatus: number | null; // 200 OK.ru; 403 Dailymotion (VM)
  hlsContentType: string | null; // "application/x-mpegURL" kalau 200
  manifestVerified: boolean; // true hanya kalau hlsStatus === 200
}

export interface IAnichinEpisodeDetails {
  slug: string;
  episode: number;
  url: string;
  servers: IAnichinServer[];
  // Stream pertama yang berhasil di-resolve (OK.ru dulu,
  // Dailymotion kedua). null kalau semua embed gagal.
  stream: IAnichinStream | null;
}

/* Kartu katalog (listupd/.bsx) untuk home/latest/ongoing/completed/
   popular/genre/schedule. Field yang tidak ada di kartu sumber
   (score/genres/episode di katalog series) = null/[] apa adanya,
   tidak diisi dari fetch detail per judul. slug = slug /series/
   yang sama dengan endpoint /anichin/series/:slug. */
export interface IAnichinCard {
  title: string;
  slug: string;
  poster: string | null;
  status: string | null; // "Ongoing" | "Completed" | null (jadwal)
  type: string | null; // label .typez sumber, mis. "Anime"
  episode: number | null; // hanya kartu episode; katalog series null
  score: number | null; // hanya bila kartu memuat .numscore
  genres: string[];
}

export interface IAnichinGenreRef {
  title: string;
  genreId: string;
}

export interface IAnichinScheduleDay {
  day: string; // "Monday" .. "Sunday"
  animeList: IAnichinCard[];
}
