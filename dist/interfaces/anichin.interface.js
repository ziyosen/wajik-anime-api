// Tipe data Anichin — mengikuti bentuk interface Anoboy di wajik
// (search card, details, episode, server, stream), tapi field-nya
// disesuaikan dengan yang benar-benar ada di HTML Anichin
// (terverifikasi 2026-12-07: series Dao + Tales of Herding Gods).
//
// Perbedaan utama vs Anoboy:
// - Series di /series/<slug>/ (bukan /anime/<slug>/); daftar episode
//   lengkap dalam satu halaman, tanpa pagination.
// - Embed multi-HOST (OK.ru / Dailymotion), bukan multi-token satu
//   host — stream-nya HLS (m3u8), bukan mp4 progresif.
// - Server dropdown berisi URL halaman server /v/N/ (bukan base64);
//   halaman server memuat iframe embed yang sama dengan halaman
//   episode.
export {};
