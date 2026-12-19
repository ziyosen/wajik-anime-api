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
export {};
