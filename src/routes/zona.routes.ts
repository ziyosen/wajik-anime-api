import { Router, type Request, type Response, type NextFunction } from "express";
import { serverCache } from "@middlewares/cache.js";
import setPayload from "@helpers/setPayload.js";

const zonaRouter = Router();

/* Proxy Zona Cinema (riset 2026-11-28, bersama Muse):
   UI bellonime-same di Vercel kena 403 Cloudflare saat fetch langsung
   ke zone-cinema.xinquins.de5.net (IP datacenter Vercel diblok), sedangkan
   IP server wajik (VPS) lolos normal. Route ini menjadi proxy server-side:
   UI fetch ke /zona/* di sini → wajik fetch ke zone-cinema → balasan JSON
   diteruskan apa adanya (termasuk HLS /direct url untuk player).

   Endpoint yang diproxy (semua GET):
   - /zona/play/:slug       → zone-cinema /movies/:slug/play  (HLS resolver)
   - /zona/search/:query    → zone-cinema /search?s=:query     (untuk mapping slug)
   - /zona/movies/:slug     → zone-cinema /movies/:slug        (detail, bila perlu)
   Slug/query di-decode dulu agar slug dengan karakter khusus aman. */

const ZONA_BASE = String(process.env.ZONA_CINEMA_BASE_URL || "https://zone-cinema.xinquins.de5.net").replace(/\/?$/, "/");

async function proxyZona(path: string, res: Response) {
  const target = new URL(path, ZONA_BASE);
  const upstream = await fetch(target, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(20_000),
  });

  const text = await upstream.text();
  let payload: unknown = text;
  try {
    payload = JSON.parse(text);
  } catch {
    /* balasan non-JSON diteruskan apa adanya */
  }
  res.status(upstream.status);
  res.json(payload);
}

zonaRouter.get("/play/:slug", serverCache(10), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const slug = encodeURIComponent(decodeURIComponent(req.params.slug ?? ""));
    await proxyZona(`movies/${slug}/play`, res);
  } catch (err) {
    next(err);
  }
});

zonaRouter.get("/movies/:slug", serverCache(10), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const slug = encodeURIComponent(decodeURIComponent(req.params.slug ?? ""));
    await proxyZona(`movies/${slug}`, res);
  } catch (err) {
    next(err);
  }
});

zonaRouter.get("/search/:query", serverCache(10), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const query = encodeURIComponent(decodeURIComponent(req.params.query ?? ""));
    await proxyZona(`search?s=${query}`, res);
  } catch (err) {
    next(err);
  }
});

zonaRouter.get("/", (_req: Request, res: Response) => {
  res.json(
    setPayload(res, {
      data: {
        routes: [
          { method: "GET", path: "/zona/play/{slug}", description: "Proxy Zona Cinema /movies/{slug}/play (HLS)" },
          { method: "GET", path: "/zona/movies/{slug}", description: "Proxy Zona Cinema detail movie" },
          { method: "GET", path: "/zona/search/{query}", description: "Proxy Zona Cinema /search?s=" },
        ],
      },
    })
  );
});

export default zonaRouter;
