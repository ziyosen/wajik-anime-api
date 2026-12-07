// Konfigurasi sumber Oploverz (backapi) untuk wajik-anime-api.
// PENGGANTI modul oploverz upstream wajik (oploverz.am + scrape HTML)
// — domain itu sudah tidak aktif; jalur baru adalah API JSON publik
// backapi.oploverz.ac, terverifikasi dari VM 2026-12-06/07 (200,
// tanpa auth, tanpa Cloudflare). Keputusan Bos 2026-12-07 00:14 WIB:
// modul Oploverz ganti ke backapi; urutan fallback episode animeku
// Samehadaku -> Anoboy -> Oploverz.
// Domain Oploverz sering ganti (frontend aktif hari ini
// aku.oploverz.diy; landing page oploverz.in). Kalau backapi mati,
// cek ulang domain aktif lewat landing page, lalu ubah SATU nilai ini.
const oploverzBackapiConfig = {
    baseUrl: "https://backapi.oploverz.ac",
    // Daftar series & episode: 10 item per halaman (meta.perPage).
    perPage: 10,
    // URL stream (Blogger/upbolt) bisa kedaluwarsa — jangan pernah
    // di-cache permanen; ambil ulang dari backapi tiap request.
    streamTtlHours: 8,
};
export default oploverzBackapiConfig;
