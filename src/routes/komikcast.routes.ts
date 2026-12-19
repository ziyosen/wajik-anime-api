import { Router } from "express";
import { serverCache } from "@middlewares/cache.js";
import komikcastController from "@controllers/komikcast.controller.js";

const komikcastRouter = Router();

komikcastRouter.get("/", komikcastController.getRoot);
komikcastRouter.get("/search", serverCache(10), komikcastController.search);
komikcastRouter.get("/manga/:slug", serverCache(10), komikcastController.getMangaDetails);
komikcastRouter.get(
  "/manga/:slug/chapter/:chapter",
  serverCache(10),
  komikcastController.getChapterImages
);

export default komikcastRouter;
