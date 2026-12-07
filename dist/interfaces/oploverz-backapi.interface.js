// Tipe data Oploverz backapi — bentuk mentah sesuai JSON yang
// dikembalikan https://backapi.oploverz.ac (terverifikasi 2026-12-07)
// plus bentuk normalisasi yang dipakai scraper/controller wajik.
//
// Catatan bentuk mentah:
// - /api/series?q= & /api/series/<slug>/episodes?page= -> { meta, data: [] }
// - /api/series/<slug> -> { data: {...} } (tanpa meta)
// - episodeNumber berupa STRING ("1180"), streamUrl = [{source, url}]
export {};
