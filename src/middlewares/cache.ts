import type { Request, Response, NextFunction } from "express";
import { LRUCache } from "lru-cache";
import path from "path";

const defaultTTL = 1000 * 60 * 60 * 12;
const lruCache = new LRUCache({
  max: 100,
  allowStale: false,
  updateAgeOnGet: false,
  updateAgeOnHas: false,
  ttl: defaultTTL,
});

/**
 * @param ttl minutes, default = 720
 */
export function serverCache(ttl?: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const newTTL = ttl ? 1000 * 60 * ttl : defaultTTL;
    const key = path.join(req.originalUrl, "/").replace(/\\/g, "/");
    const cachedData = lruCache.get(key);

    if (cachedData) {
      // console.log("hit");

      res.json(cachedData);

      return;
    }

    // console.log("miss");

    const originalJson = res.json.bind(res);

    res.json = (body: IPayload) => {
      /* Episode tanpa server/embed sama sekali jangan di-cache: itu
         kegagalan parse/sumber sesaat, bukan jawaban final — request
         berikutnya harus mencoba lagi, bukan mengulang kekosongan
         selama TTL. Sekalian cegah cache klien (clientCache global). */
      const data = (body as { data?: { serverList?: unknown; embedList?: unknown } })?.data;
      const emptyEpisode =
        Array.isArray(data?.serverList) &&
        Array.isArray(data?.embedList) &&
        data.serverList.length === 0 &&
        data.embedList.length === 0;
      if (emptyEpisode) {
        res.setHeader("Cache-Control", "no-store");
      } else if (res.statusCode < 399) {
        lruCache.set(key, body, { ttl: newTTL });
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
