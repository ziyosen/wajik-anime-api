// Konfigurasi sumber Anoboy untuk wajik-anime-api.
// Domain Anoboy sering ganti (.by/.nl/.wiki/.io pernah dipakai);
// .be terverifikasi hidup dari VM pada 2026-12-06 (200, ~1 dtk, tanpa
// tantangan Cloudflare). Kalau .be mati, cek domain aktif lewat
// kanal resmi Anoboy lalu ubah SATU nilai ini saja.
const anoboyConfig = {
    baseUrl: "https://anoboy.be",
    // Halaman detail menampilkan ~50 episode terbaru saja;
    // daftar lengkap lewat ?episode_page=N (terverifikasi).
    episodesPerPage: 50,
    // URL stream googlevideo kedaluwarsa ±8 jam — jangan pernah
    // di-cache permanen; resolve ulang dari video.g tiap request.
    streamTtlHours: 8,
};
export default anoboyConfig;
