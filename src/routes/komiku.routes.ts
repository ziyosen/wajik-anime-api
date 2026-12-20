import { Router } from "express";
import { serverCache } from "@middlewares/cache.js";
import komikuController from "@controllers/komiku.controller.js";

const komikuRouter = Router();

komikuRouter.get("/", komikuController.getRoot);
komikuRouter.get("/home", serverCache(10), komikuController.getHome);
for (const kind of ["popular", "latest", "ongoing", "completed"] as const) {
  komikuRouter.get(`/${kind}`, serverCache(10), (req, res, next) =>
    komikuController.getCatalogList(kind, req, res, next),
  );
}
komikuRouter.get("/schedule", serverCache(10), komikuController.getSchedule);
komikuRouter.get("/genres", serverCache(30), komikuController.getGenres);
komikuRouter.get("/genres/:genreId", serverCache(10), komikuController.getGenreMangas);
komikuRouter.get("/search", serverCache(10), komikuController.getSearchedMangas);
komikuRouter.get("/manga/:mangaId", serverCache(10), komikuController.getMangaDetails);
// Chapter diidentifikasi dengan chapterSlug lengkap ("ao-ashi-chapter-1"),
// BUKAN slug manga + nomor — prefix chapter bisa beda dari slug manga
// (mis. chapter "one-piece-..." -> manga "komik-one-piece-indo").
komikuRouter.get(
  "/chapter/:chapterSlug",
  serverCache(10),
  komikuController.getChapterImages,
);

// Dewasa 18+ terpisah (Manhwadesu) — jangan dicampur rute umum.
komikuRouter.get("/dewasa", serverCache(10), komikuController.getDewasaList);
komikuRouter.get("/dewasa/genres", serverCache(30), komikuController.getDewasaGenres);
komikuRouter.get("/dewasa/genres/:genreId", serverCache(10), komikuController.getDewasaGenreMangas);
komikuRouter.get("/dewasa/search", serverCache(10), komikuController.getDewasaSearch);
komikuRouter.get("/dewasa/manga/:mangaId", serverCache(10), komikuController.getDewasaDetails);
komikuRouter.get("/dewasa/chapter/:chapterSlug", serverCache(10), komikuController.getDewasaChapter);

export default komikuRouter;
