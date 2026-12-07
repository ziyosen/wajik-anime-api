// Konfigurasi sumber Komiku untuk wajik-anime-api.
// Domain Komiku sering ganti (.id/.monster/.sbs pernah beredar);
// .org terverifikasi hidup dari VM pada 2026-12-06/07 (200, ~1-3 dtk,
// tanpa tantangan Cloudflare). https://komiku.id/ 301 ke .org.
// Kalau .org mati, cek domain aktif lewat kanal resmi Komiku lalu
// ubah SATU nilai baseUrl ini saja. JANGAN hardcode domain cadangan
// yang belum terverifikasi (.monster/.sbs baru catatan — lihat README).
const komikuConfig = {
    baseUrl: "https://komiku.org",
    // Pencarian judul yang benar ada di subdomain API ini, BUKAN di
    // komiku.org/?s= (yang itu me-load feed update chapter lewat htmx
    // dari api.komiku.org/?s= — isinya kartu chapter, bukan kartu manga).
    // /manga/?s=<keyword> mengembalikan kartu manga (judul + poster +
    // tipe + chapter awal/terbaru), 10 kartu per halaman.
    apiBaseUrl: "https://api.komiku.org",
    // Daftar chapter lengkap ada di HTML statis halaman detail —
    // terverifikasi untuk One Piece (1.220 chapter, semua di 1 halaman).
    // Gambar chapter JANGAN di-cache permanen di server (hotlink
    // langsung ke img.komiku.org) — lihat README.
};
export default komikuConfig;
