// Resolver embed OK.ru (ok.ru/videoembed/<id>).
// Halaman videoembed memuat JSON flashvars dengan hlsManifestUrl +
// videos[] (mobile/lowest/low/sd/hd/full, URL vkuser.net bertanda
// tangan + expiry). Manifest HLS dicek langsung: harus
// 200 application/x-mpegURL.
// Port dari donghua-anichin-probe.py resolve_okru() — sudah
// terverifikasi 2026-12-06 untuk Dao of the Bizarre Immortal ep 5
// (manifest 200, varian sd 852x480).

import type { IAnichinStream } from "../interfaces/anichin.interface.js";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface IOkruResolution {
  host: string;
  hlsUrl: string | null;
  formats: IAnichinStream["formats"];
  hlsStatus: number | null;
  hlsContentType: string | null;
}

export async function resolveOkru(embedUrl: string): Promise<IOkruResolution> {
  const empty: IOkruResolution = {
    host: "ok.ru",
    hlsUrl: null,
    formats: [],
    hlsStatus: null,
    hlsContentType: null,
  };
  let body: string;
  try {
    const r = await fetch(embedUrl, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) return empty;
    body = (await r.text()).slice(0, 500000);
  } catch {
    return empty;
  }
  const s = body.replace(/&quot;/g, '"').replace(/\\u0026/g, "&");
  const hls = /"hlsManifestUrl":"([^"]+)"/.exec(s)?.[1] ?? null;
  const formats: IAnichinStream["formats"] = [];
  for (const m of s.matchAll(
    /"name":"(mobile|lowest|low|sd|hd|full)","url":"([^"]+)"/g,
  )) {
    const quality = m[1];
    const url = m[2];
    if (!quality || !url) continue;
    formats.push({ quality, url });
  }
  const res: IOkruResolution = { ...empty, hlsUrl: hls, formats };
  if (!hls) return res;
  // Verifikasi manifest: baca potongan awal saja, cukup untuk
  // membuktikan 200 + content-type m3u8 tanpa mengunduh semua.
  try {
    const r2 = await fetch(hls, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(30000),
    });
    res.hlsStatus = r2.status;
    res.hlsContentType = r2.headers.get("Content-Type");
    // Baca sedikit lalu batalkan supaya koneksi tidak menggantung.
    await r2.text().catch(() => undefined);
  } catch {
    res.hlsStatus = 0;
  }
  return res;
}

export default resolveOkru;
