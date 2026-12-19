import { Router } from "express";
import { serverCache } from "@middlewares/cache.js";
import anichinController from "@controllers/anichin.controller.js";

const anichinRouter = Router();

anichinRouter.get("/", anichinController.getRoot);
anichinRouter.get("/home", serverCache(10), anichinController.getHome);
for (const kind of ["latest", "ongoing", "completed", "popular", "movies"] as const) {
  anichinRouter.get(`/${kind}`, serverCache(10), (req, res, next) =>
    anichinController.getCatalogList(kind, req, res, next),
  );
}
anichinRouter.get("/genres", serverCache(30), anichinController.getGenres);
anichinRouter.get("/genres/:genreId", serverCache(10), anichinController.getGenreAnimes);
anichinRouter.get("/schedule", serverCache(10), anichinController.getSchedule);
anichinRouter.get("/search", serverCache(10), anichinController.getSearchedAnimes);
anichinRouter.get("/series/:animeId", serverCache(10), anichinController.getSeriesDetails);
anichinRouter.get(
  "/episode/:slug/:episodeNumber",
  serverCache(10),
  anichinController.getEpisodeDetails,
);

export default anichinRouter;
