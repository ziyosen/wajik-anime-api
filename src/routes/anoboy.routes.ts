import { Router } from "express";
import { serverCache } from "@middlewares/cache.js";
import anoboyController from "@controllers/anoboy.controller.js";

const anoboyRouter = Router();

anoboyRouter.get("/", anoboyController.getRoot);
anoboyRouter.get("/search", serverCache(10), anoboyController.getSearchedAnimes);
anoboyRouter.get("/anime/:animeId", serverCache(10), anoboyController.getAnimeDetails);
anoboyRouter.get(
  "/anime/:animeId/episodes",
  serverCache(10),
  anoboyController.getAnimeEpisodePage,
);
anoboyRouter.get(
  "/episode/:slug/:episodeNumber",
  serverCache(10),
  anoboyController.getEpisodeDetails,
);

export default anoboyRouter;
