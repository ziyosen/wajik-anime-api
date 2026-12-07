import { Router } from "express";
import { serverCache } from "@middlewares/cache.js";
import oploverzBackapiController from "@controllers/oploverz-backapi.controller.js";

const oploverzBackapiRouter = Router();

oploverzBackapiRouter.get("/", oploverzBackapiController.getRoot);
oploverzBackapiRouter.get("/search", serverCache(10), oploverzBackapiController.getSearchedSeries);
oploverzBackapiRouter.get("/series", serverCache(10), oploverzBackapiController.getSeriesList);
oploverzBackapiRouter.get("/series/:slug", serverCache(10), oploverzBackapiController.getSeriesDetails);
oploverzBackapiRouter.get(
  "/series/:slug/episodes",
  serverCache(10),
  oploverzBackapiController.getSeriesEpisodes,
);
oploverzBackapiRouter.get(
  "/episode/:slug/:episodeNumber",
  serverCache(10),
  oploverzBackapiController.getEpisodeDetails,
);

export default oploverzBackapiRouter;
