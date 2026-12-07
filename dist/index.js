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
import zonaRouter from "./routes/zona.routes.js";
import setPayload from "./helpers/setPayload.js";
import { probeSources } from "./helpers/sourceStatus.js";
import cors from "cors";
const { PORT } = appConfig;
const app = express();
app.use(cors());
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
            description: "Samehadaku (engine bellonime ditampung wajik)",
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
            path: "/zona",
            description: "Proxy Zona Cinema (play/movie/search) — bypass blok CF ke IP Vercel",
            pathParams: [],
            queryParams: [],
        },
        {
            method: "GET",
            path: "/anoboy",
            description: "Anoboy",
            pathParams: [],
            queryParams: [],
        },
    ];
    res.json(setPayload(res, {
        data: { routes },
    }));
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
app.use("/zona", zonaRouter);
app.use(errorHandler);
app.listen(PORT, () => {
    console.log(`server is running on http://localhost:${PORT}`);
});
