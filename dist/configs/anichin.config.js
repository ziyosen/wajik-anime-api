// Konfigurasi sumber Anichin untuk wajik-anime-api.
// Domain Anichin banyak tiruannya (.moe/.cafe/.site/.top/.vip);
// .com.co adalah domain resmi menurut FAQ-nya sendiri dan
// terverifikasi hidup dari VM pada 2026-12-06/07 (200, tanpa
// tantangan Cloudflare). Kalau .com.co mati, cek domain aktif
// lewat kanal resmi Anichin lalu ubah SATU nilai ini saja.
const anichinConfig = {
    baseUrl: "https://anichin.com.co",
    // Fallback antar-mirror (2026-12-19, semua 200 dari Keira):
    // .com.co utama, .moe untuk search/episode pola slug sama,
    // v1.anichin.space __data.json untuk detail series.
    mirrors: ["https://anichin.com.co", "https://anichin.moe"],
    dataUrl: "https://v1.anichin.space",
    // Halaman series menampilkan SEMUA episode sekaligus (Tales of
    // Herding Gods: 82 episode dalam satu halaman) — tidak ada
    // pagination seperti Anoboy.
    // URL stream OK.ru (vkuser.net) bertanda tangan + expiry — jangan
    // pernah di-cache permanen; resolve ulang tiap request.
    streamTtlHours: 8,
};
export default anichinConfig;
