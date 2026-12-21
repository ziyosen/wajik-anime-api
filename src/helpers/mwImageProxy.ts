// Proxy gambar chapter dewasa (CDN gmbr.pro/manhwaland.land) dari
// Railway — Bos 2026-12-21: IP Altare ditolak CDN itu (403) walau
// file UI-nya identik VM, jadi reader 18+ rusak bila kedua VM
// suspend. UI server.mjs mencoba lokal dulu (curl VM tembus),
// gagal baru fallback ke endpoint ini. Allowlist ketat hanya CDN
// MwLand, tanpa kredensial apa pun diteruskan, isi divalidasi
// magic-byte gambar (halaman 403 HTML tidak boleh lolos sebagai
// gambar — bug 4.830B di UI lama).
import { spawn } from "node:child_process";
import type { Request, Response } from "express";
import { gotScraping } from "got-scraping";

// Allowlist host gambar komik/donghua yang terbukti dipakai katalog,
// detail, dan reader. Proxy same-origin UI di Altare terbukti hang/
// truncate untuk host-host ini (audit 2026-12-21: /img publik >70dtk
// untuk poster kc.dondon, muse lokal 0,17dtk), jadi UI memakai proxy
// Railway ini sebagai jalur utama gambar komik.
const HOST_RE = /(^|\.)(gmbr\.pro|manhwaland\.land|dondon\.my\.id|westmanga\.top|komiku\.(org|to)|voratoon\.com|mangaku\.top|anichin\.(moe|space)|anichin\.com\.co|desu\.xxx|komikindo\.sh|komikstation\.org)$|\.(lol|asia)$/i;
const refererFor = (host: string): string | undefined => {
  const h = host.toLowerCase();
  if (/(^|\.)(gmbr\.pro|manhwaland\.land)$/.test(h)) return "https://beta.mwland.my/";
  if (/\.(lol|asia)$/.test(h) || h.endsWith("komikindo.sh")) return "https://komikindo.sh/";
  if (/(^|\.)anichin\./.test(h)) return "https://anichin.moe/";
  if (/(^|\.)westmanga\.top$/.test(h)) return "https://v1.westmanga.top/";
  return undefined;
};
// Cache buffer poster/gambar: katalog yang sama diminta banyak
// pengunjung; tanpa cache tiap poster fetch ulang ke CDN sumber.
const imgCache = new Map<string, { at: number; buf: Buffer }>();
let imgCacheBytes = 0;
const IMG_CACHE_TTL = 3600000, IMG_CACHE_MAX = 64 * 1024 * 1024;
const MAX_BYTES = 15 * 1024 * 1024;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const rlMap = new Map<string, { count: number; reset: number }>();
function rateOk(req: Request): boolean {
  const xff = String(req.headers["x-forwarded-for"] || "")
    .split(",").map((x) => x.trim()).filter(Boolean);
  const ip = (xff[xff.length - 1] || req.socket.remoteAddress || "unknown").slice(0, 64);
  const now = Date.now();
  let e = rlMap.get(ip);
  if (!e || now > e.reset) { e = { count: 0, reset: now + 60000 }; rlMap.set(ip, e); }
  e.count++;
  if (rlMap.size > 5000) for (const [k, v] of rlMap) if (now > v.reset) rlMap.delete(k);
  return e.count <= 600;
}

function imageType(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.toString("hex", 0, 8) === "89504e470d0a1a0a") return "image/png";
  if (buf.toString("ascii", 0, 4) === "GIF8") return "image/gif";
  return null;
}

async function viaGotScraping(target: URL): Promise<Buffer | null> {
  try {
    const r = await gotScraping({
      url: target.toString(),
      http2: false,
      retry: { limit: 0 },
      timeout: { request: 20000 },
      responseType: "buffer",
      throwHttpErrors: false,
      headerGeneratorOptions: {
        browsers: [{ name: "chrome" }],
        operatingSystems: ["windows"],
      },
      headers: { ...(refererFor(target.hostname) ? { Referer: refererFor(target.hostname)! } : {}), Accept: "image/*" },
    });
    const finalHost = new URL(r.url).hostname;
    if (r.statusCode !== 200 || !HOST_RE.test(finalHost)) return null;
    const buf = Buffer.isBuffer(r.body) ? r.body : Buffer.from(r.body as unknown as string);
    return buf.length > 1000 && buf.length <= MAX_BYTES && imageType(buf) ? buf : null;
  } catch { return null; }
}

async function viaFetch(target: URL): Promise<Buffer | null> {
  try {
    const r = await fetch(target, {
      headers: { "User-Agent": UA, Accept: "image/*", ...(refererFor(target.hostname) ? { Referer: refererFor(target.hostname)! } : {}) },
      redirect: "manual",
      signal: AbortSignal.timeout(20000),
    });
    if ([301,302,303,307,308].includes(r.status)) {
      const loc = r.headers.get("location");
      if (!loc) return null;
      const next = new URL(loc, target);
      if (next.protocol !== "https:" || !HOST_RE.test(next.hostname)) return null;
      return viaFetch(next);
    }
    if (r.status !== 200) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length > 1000 && buf.length <= MAX_BYTES && imageType(buf) ? buf : null;
  } catch { return null; }
}

function viaCurl(target: URL): Promise<Buffer | null> {
  return new Promise((resolveCurl) => {
    const ref = refererFor(target.hostname);
    const child = spawn("curl", ["-sL", "-f", "--max-time", "25", "--proto", "=https",
      "--max-redirs", "3", "-A", UA, ...(ref ? ["-e", ref] : []), "--", target.toString()],
      { timeout: 30000 });
    const chunks: Buffer[] = []; let total = 0;
    child.stdout.on("data", (d: Buffer) => {
      total += d.length;
      if (total > MAX_BYTES) child.kill(); else chunks.push(d);
    });
    child.on("error", () => resolveCurl(null));
    child.on("close", (code) => {
      if (code !== 0) return resolveCurl(null);
      const buf = Buffer.concat(chunks);
      resolveCurl(buf.length > 1000 && imageType(buf) ? buf : null);
    });
  });
}

export async function mwImageProxy(req: Request, res: Response): Promise<void> {
  if (!rateOk(req)) { res.status(429).type("text/plain").send("Too Many Requests"); return; }
  let target: URL;
  try { target = new URL(String(req.query.u || "").replace(/ /g, "%20")); }
  catch { res.status(400).type("text/plain").send("Bad Request"); return; }
  if (target.protocol !== "https:" || !HOST_RE.test(target.hostname)) {
    res.status(403).type("text/plain").send("host tidak diizinkan"); return;
  }
  const cacheKey = target.toString();
  const hit = imgCache.get(cacheKey);
  let buf: Buffer | null = hit && Date.now() - hit.at < IMG_CACHE_TTL ? hit.buf : null;
  if (!buf) {
    // Fetch polos dulu (cepat untuk kc/westmanga/voratoon), gotScraping
    // hanya fallback sidik TLS (gmbr.pro), curl terakhir.
    buf = (await viaFetch(target)) || (await viaGotScraping(target)) || (await viaCurl(target));
    if (buf) {
      imgCache.set(cacheKey, { at: Date.now(), buf });
      imgCacheBytes += buf.length;
      while (imgCacheBytes > IMG_CACHE_MAX && imgCache.size > 1) {
        const [k, v] = imgCache.entries().next().value as [string, { buf: Buffer }];
        imgCache.delete(k); imgCacheBytes -= v.buf.length;
      }
    }
  }
  if (!buf) { res.status(502).type("text/plain").send("Bad Gateway"); return; }
  res.set({
    "Content-Type": imageType(buf) || "application/octet-stream",
    "Cache-Control": "public, max-age=86400",
    "X-Content-Type-Options": "nosniff",
  });
  res.send(req.method === "HEAD" ? undefined : buf);
}
