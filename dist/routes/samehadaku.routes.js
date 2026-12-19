import { Router } from "express";
import { serverCache } from "../middlewares/cache.js";
import samehadakuController from "../controllers/samehadaku.controller.js";
const samehadakuRouter = Router();
samehadakuRouter.get("/", samehadakuController.getRoot);
/* Semua route native: samehadaku.li utama, mirror v1.samehadaku.si fallback. Tanpa engine lokal. */
samehadakuRouter.get("/home", serverCache(10), samehadakuController.homeNative);
samehadakuRouter.get("/anime", serverCache(10), samehadakuController.homeNative);
samehadakuRouter.get("/search", serverCache(10), samehadakuController.searchNative);
samehadakuRouter.get("/ongoing", serverCache(10), samehadakuController.ongoingNative);
samehadakuRouter.get("/completed", serverCache(10), samehadakuController.completedNative);
samehadakuRouter.get("/popular", serverCache(10), samehadakuController.popularNative);
samehadakuRouter.get("/movies", serverCache(10), samehadakuController.moviesNative);
samehadakuRouter.get("/genres", serverCache(30), samehadakuController.genresNative);
samehadakuRouter.get("/genres/:genreId", serverCache(10), samehadakuController.genreAnimesNative);
samehadakuRouter.get("/anime/:animeId", serverCache(10), samehadakuController.animeDetailsNative);
samehadakuRouter.get("/schedule", serverCache(10), samehadakuController.scheduleNative);
samehadakuRouter.get("/batch", serverCache(10), samehadakuController.batchesNative);
samehadakuRouter.get("/batch/:batchId", serverCache(10), samehadakuController.batchDetailsNative);
samehadakuRouter.get("/episode/:episodeId", serverCache(10), samehadakuController.episodeNative);
/* Server native dari tombol [data-embed] mirror v1; tidak ketemu = 404. */
samehadakuRouter.get("/server/:serverId", serverCache(10), samehadakuController.serverNative);
export default samehadakuRouter;
