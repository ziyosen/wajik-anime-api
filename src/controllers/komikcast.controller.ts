import type { Request, Response, NextFunction } from "express";
import komikcastScraper from "@scrapers/komikcast.scraper.js";
import setPayload from "@helpers/setPayload.js";

const SLUG = /^[a-z0-9][a-z0-9-]*$/i;
function slugParam(value: unknown): string {
  const slug = String(value ?? "").trim();
  if (!SLUG.test(slug)) throw Object.assign(new Error("Slug tidak valid"), { status: 400 });
  return slug;
}

const komikcastController = {
  async getRoot(req: Request, res: Response, next: NextFunction) {
    const routes: IRouteData[] = [
      { method: "GET", path: "/komikcast", description: "Komikcast (fallback komik Indo)", pathParams: [], queryParams: [] },
      {
        method: "GET",
        path: "/komikcast/search",
        description: "Pencarian komik",
        pathParams: [],
        queryParams: [{ key: "q", value: "string", defaultValue: null, required: true }],
      },
      {
        method: "GET",
        path: "/komikcast/manga/{slug}",
        description: "Detail komik + daftar chapter",
        pathParams: [{ key: "slug", value: "string", defaultValue: null, required: true }],
        queryParams: [],
      },
      {
        method: "GET",
        path: "/komikcast/manga/{slug}/chapter/{chapter}",
        description: "Chapter + daftar URL gambar",
        pathParams: [
          { key: "slug", value: "string", defaultValue: null, required: true },
          { key: "chapter", value: "number", defaultValue: null, required: true },
        ],
        queryParams: [],
      },
    ];
    res.json(setPayload(res, { message: "Status: OK", data: { routes } }));
  },

  async search(req: Request, res: Response, next: NextFunction) {
    try {
      const q = String(req.query.q ?? "").trim();
      if (!q) throw Object.assign(new Error("Query ?q= wajib diisi"), { status: 400 });
      res.json(setPayload(res, { data: { mangaList: await komikcastScraper.search(q) } }));
    } catch (error) {
      next(error);
    }
  },

  async getMangaDetails(req: Request, res: Response, next: NextFunction) {
    try {
      const details = await komikcastScraper.getMangaDetails(slugParam(req.params.slug));
      res.json(setPayload(res, { data: { details } }));
    } catch (error) {
      next(error);
    }
  },

  async getChapterImages(req: Request, res: Response, next: NextFunction) {
    try {
      const chapter = Number(req.params.chapter);
      if (!Number.isFinite(chapter) || chapter <= 0)
        throw Object.assign(new Error("Chapter tidak valid"), { status: 400 });
      const details = await komikcastScraper.getChapterImages(slugParam(req.params.slug), chapter);
      res.json(setPayload(res, { data: { details } }));
    } catch (error) {
      next(error);
    }
  },
};

export default komikcastController;
