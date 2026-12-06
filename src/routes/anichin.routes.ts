import { Router } from "express";
import { serverCache } from "@middlewares/cache.js";
import anichinController from "@controllers/anichin.controller.js";

const anichinRouter = Router();

anichinRouter.get("/", anichinController.getRoot);
anichinRouter.get("/search", serverCache(10), anichinController.getSearchedAnimes);
anichinRouter.get("/series/:animeId", serverCache(10), anichinController.getSeriesDetails);
anichinRouter.get(
  "/episode/:slug/:episodeNumber",
  serverCache(10),
  anichinController.getEpisodeDetails,
);

export default anichinRouter;
