const samehadakuConfig = {
    /* Native scraping, tanpa engine lokal: .li utama (parser terbukti),
       mirror v1.samehadaku.si fallback. Bos minta movie dicari yang v2
       (2026-12-19 malam): v2.samehadaku.how + samehadaku.how + v3
       terverifikasi redirect ke v1 dan 5 movie gagal 404 di sana,
       samehadaku.today embed-nya sama persis dengan .li. Movie/episode
       sisa diselamatkan fallback Anichin mirror + Anikuya di
       helpers/episodeFallback.ts. */
    baseUrl: "https://samehadaku.li",
    mirrorUrl: "https://v1.samehadaku.si",
};
export default samehadakuConfig;
