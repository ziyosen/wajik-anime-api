import { clientCache } from "./middlewares/cache.js";
import appConfig from "./configs/app.config.js";
import express from "express";
import errorHandler from "./middlewares/errorHandler.js";
import anoboyRouter from "./routes/anoboy.routes.js";
import oploverzBackapiRouter from "./routes/oploverz-backapi.routes.js";
import anichinRouter from "./routes/anichin.routes.js";
import komikuRouter from "./routes/komiku.routes.js";
import otakudesuRouter from "./routes/otakudesu.routes.js";
import samehadakuRouter from "./routes/samehadaku.routes.js";
import animekiidRouter from "./routes/animekiid.routes.js";
import kuramanimeRouter from "./routes/kuramanime.routes.js";
import catalogRouter from "./routes/catalog.routes.js";
import komikindoRouter from "./routes/komikindo.routes.js";
import komikcastRouter from "./routes/komikcast.routes.js";
import setPayload from "./helpers/setPayload.js";
import { probeSources } from "./helpers/sourceStatus.js";
import cors from "cors";
const { PORT } = appConfig;
const app = express();
/* CORS dibatasi: domain Bos (*.xinquins.de5.net) + localhost dev,
   bisa ditambah lewat env CORS_ORIGINS (pisah koma). Request tanpa
   Origin (curl/server) tetap lewat. */
const extraOrigins = (process.env.CORS_ORIGINS || "").split(",").map((v) => v.trim()).filter(Boolean);
app.use(cors({
    origin(origin, callback) {
        if (!origin)
            return callback(null, true);
        let host = "";
        try {
            host = new URL(origin).hostname;
        }
        catch {
            return callback(null, false);
        }
        const ok = extraOrigins.includes(origin) ||
            host === "xinquins.de5.net" ||
            host.endsWith(".xinquins.de5.net") ||
            host === "localhost" ||
            host === "127.0.0.1";
        callback(null, ok);
    },
}));
app.disable("x-powered-by");
app.use(clientCache(1));
app.get("/", (req, res) => {
    const routes = [
        {
            method: "GET",
            path: "/otakudesu",
            description: "Otakudesu",
            pathParams: [],
            queryParams: [],
        },
        {
            method: "GET",
            path: "/kuramanime",
            description: "Kuramanime",
            pathParams: [],
            queryParams: [],
        },
        {
            method: "GET",
            path: "/samehadaku",
            description: "Samehadaku (native samehadaku.li + mirror v1.samehadaku.si)",
            pathParams: [],
            queryParams: [],
        },
        {
            method: "GET",
            path: "/anoboy",
            description: "Anoboy (native anoboy.be, stream Blogger)",
            pathParams: [],
            queryParams: [],
        },
        {
            method: "GET",
            path: "/oploverz",
            description: "Oploverz (backapi JSON, fallback episode Samehadaku -> Anoboy -> Oploverz)",
            pathParams: [],
            queryParams: [],
        },
        {
            method: "GET",
            path: "/anichin",
            description: "Anichin (donghua, stream OK.ru / Dailymotion)",
            pathParams: [],
            queryParams: [],
        },
        {
            method: "GET",
            path: "/komiku",
            description: "Komiku (baca komik, gambar hotlink img.komiku.org)",
            pathParams: [],
            queryParams: [],
        },
        {
            method: "GET",
            path: "/sumber/status",
            description: "Status jangkauan tiap sumber dari server ini",
            pathParams: [],
            queryParams: [],
        },
        {
            method: "GET",
            path: "/katalog",
            description: "Katalog gabungan anti-dobel lintas sumber",
            pathParams: [],
            queryParams: [],
        },
        {
            method: "GET",
            path: "/animekiid",
            description: "Animekiid (native animekiid.com)",
            pathParams: [],
            queryParams: [],
        },
        {
            method: "GET",
            path: "/komikindo",
            description: "Komikindo (baca komik, fallback Komikcast)",
            pathParams: [],
            queryParams: [],
        },
        {
            method: "GET",
            path: "/komikcast",
            description: "Komikcast (fallback komik bahasa Indonesia)",
            pathParams: [],
            queryParams: [],
        },
        {
            method: "GET",
            path: "/health",
            description: "Healthcheck Railway",
            pathParams: [],
            queryParams: [],
        },
    ];
    res.json(setPayload(res, {
        data: { routes },
    }));
});
app.get("/health", (req, res) => {
    res.json(setPayload(res, { message: "OK", data: { status: "ok" } }));
});
app.get("/sumber/status", async (req, res, next) => {
    try {
        const sources = await probeSources();
        res.json(setPayload(res, { data: { sources } }));
    }
    catch (err) {
        next(err);
    }
});
app.use("/anoboy", anoboyRouter);
app.use("/oploverz", oploverzBackapiRouter);
app.use("/anichin", anichinRouter);
app.use("/komiku", komikuRouter);
app.use("/otakudesu", otakudesuRouter);
app.use("/kuramanime", kuramanimeRouter);
app.use("/samehadaku", samehadakuRouter);
app.use("/animekiid", animekiidRouter);
app.use("/katalog", catalogRouter);
app.use("/komikindo", komikindoRouter);
app.use("/komikcast", komikcastRouter);
app.use((req, res) => {
    res.status(404).json(setPayload(res, { message: "Route tidak ditemukan" }));
});
app.use(errorHandler);
app.listen(PORT, () => {
    console.log(`server is running on http://localhost:${PORT}`);
});
