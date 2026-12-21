import { Router } from "express";
import { serverCache } from "@middlewares/cache.js";
import komikuController from "@controllers/komiku.controller.js";

const komikuRouter = Router();

komikuRouter.get("/", komikuController.getRoot);
komikuRouter.get("/home", serverCache(30), komikuController.getHome);
for (const kind of ["popular", "latest", "ongoing", "completed"] as const) {
  komikuRouter.get(`/${kind}`, serverCache(30), (req, res, next) =>
    komikuController.getCatalogList(kind, req, res, next),
  );
}
komikuRouter.get("/schedule", serverCache(30), komikuController.getSchedule);
komikuRouter.get("/genres", serverCache(120), komikuController.getGenres);
komikuRouter.get("/genres/:genreId", serverCache(30), komikuController.getGenreMangas);
komikuRouter.get("/search", serverCache(30), komikuController.getSearchedMangas);
komikuRouter.get("/manga/:mangaId", serverCache(30), komikuController.getMangaDetails);
// Chapter diidentifikasi dengan chapterSlug lengkap ("ao-ashi-chapter-1"),
// BUKAN slug manga + nomor — prefix chapter bisa beda dari slug manga
// (mis. chapter "one-piece-..." -> manga "komik-one-piece-indo").
komikuRouter.get(
  "/chapter/:chapterSlug",
  serverCache(30),
  komikuController.getChapterImages,
);

// Dewasa 18+ terpisah (Manhwadesu) — jangan dicampur rute umum.
komikuRouter.get("/dewasa", serverCache(30), komikuController.getDewasaList);
komikuRouter.get("/dewasa/genres", serverCache(120), komikuController.getDewasaGenres);
komikuRouter.get("/dewasa/genres/:genreId", serverCache(30), komikuController.getDewasaGenreMangas);
komikuRouter.get("/dewasa/search", serverCache(30), komikuController.getDewasaSearch);
komikuRouter.get("/dewasa/manga/:mangaId", serverCache(30), komikuController.getDewasaDetails);
komikuRouter.get("/dewasa/chapter/:chapterSlug", serverCache(30), komikuController.getDewasaChapter);

export default komikuRouter;
