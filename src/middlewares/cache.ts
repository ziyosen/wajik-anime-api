import type { Request, Response, NextFunction } from "express";
import { LRUCache } from "lru-cache";
import path from "path";

const defaultTTL = 1000 * 60 * 60 * 12;
const lruCache = new LRUCache({
  // 100 entri lama terlalu kecil: katalog/genre/search/detail saling
  // mengusir, klik berikutnya rebuild scrape + relay Westmanga
  // 12-42 dtk (keluhan Bos 2026-12-21 komik delay lama).
  max: 1000,
  allowStale: true,
  updateAgeOnGet: false,
  updateAgeOnHas: false,
  ttl: defaultTTL,
});

type Entry = { body: IPayload; at: number };
const refreshing = new Set<string>();

/* Refresh latar lewat request internal ke diri sendiri: handler
   jalan normal, hasilnya menimpa cache, user tidak menunggu. */
function refreshInBackground(req: Request, key: string) {
  if (refreshing.has(key)) return;
  refreshing.add(key);
  const port = process.env.PORT || 3000;
  fetch(`http://127.0.0.1:${port}${req.originalUrl}`, {
    headers: { "x-swr-refresh": "1" },
    signal: AbortSignal.timeout(120000),
  }).catch(() => {}).finally(() => refreshing.delete(key));
}

/**
 * Cache stale-while-revalidate: segar < ttl langsung balas; basi
 * tetap dibalas seketika sambil refresh latar (jendela basi 6x ttl),
 * jadi kedaluwarsa tidak pernah memblokir user menunggu scrape.
 * @param ttl minutes, default = 720
 */
export function serverCache(ttl?: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const newTTL = ttl ? 1000 * 60 * ttl : defaultTTL;
    const key = path.join(req.originalUrl, "/").replace(/\\/g, "/");
    const isRefresh = req.headers["x-swr-refresh"] === "1";
    const cachedData = lruCache.get(key) as Entry | undefined;

    if (cachedData && !isRefresh && req.method === "GET") {
      if (Date.now() - cachedData.at >= newTTL)
        refreshInBackground(req, key);
      res.json(cachedData.body);
      return;
    }

    const originalJson = res.json.bind(res);

    res.json = (body: IPayload) => {
      /* Episode tanpa server/embed sama sekali jangan di-cache: itu
         kegagalan parse/sumber sesaat, bukan jawaban final — request
         berikutnya harus mencoba lagi, bukan mengulang kekosongan
         selama TTL. Sekalian cegah cache klien (clientCache global). */
      const data = (body as { data?: { serverList?: unknown; embedList?: unknown } })?.data;
      const emptyEpisode =
        Array.isArray(data?.serverList) && Array.isArray(data?.embedList) &&
        data.serverList.length === 0 && data.embedList.length === 0;
      if (emptyEpisode || res.getHeader("x-no-cache") === "1") {
        // x-no-cache: hasil belum lengkap (mis. Westmanga timeout di
        // jalur user) jangan dikunci di cache; request berikut coba
        // lagi sesudah relay latar mengisi cache Westmanga.
        res.setHeader("Cache-Control", "no-store");
      } else if (res.statusCode < 399) {
        lruCache.set(key, { body, at: Date.now() }, { ttl: newTTL * 6 });
      }

      return originalJson(body);
    };

    next();
  };
}

/**
 * @param maxAge minutes, default = 1
 */
export function clientCache(maxAge?: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", `public, max-age=${maxAge ? maxAge * 60 : 60}`);

    next();
  };
}
