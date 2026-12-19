import { Router } from "express";
import { serverCache } from "../middlewares/cache.js";
import komikindoController from "../controllers/komikindo.controller.js";
const komikindoRouter = Router();
komikindoRouter.get("/", komikindoController.getRoot);
komikindoRouter.get("/search", serverCache(10), komikindoController.search);
komikindoRouter.get("/komik/:slug", serverCache(10), komikindoController.getMangaDetails);
komikindoRouter.get("/chapter/:chapterSlug", serverCache(10), komikindoController.getChapterImages);
export default komikindoRouter;
