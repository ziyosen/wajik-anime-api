// Resolver embed Dailymotion (geo.dailymotion.com/player/...?video=<id>).
// Metadata publik: GET https://www.dailymotion.com/player/metadata/video/<id>
// -> 200, qualities.auto[0].url = manifest m3u8 (cdndirector).
// Port dari donghua-anichin-probe.py resolve_dailymotion() — sudah
// terverifikasi 2026-12-06 untuk Tales of Herding Gods ep 114
// (metadata 200, hls URL ketemu).
//
// CATATAN PENTING: manifest-nya 403 dari VM ini (2026-12-06/07),
// dengan atau tanpa Referer — kemungkinan blokir IP egress.
// Hermes melaporkan manifest yang sama 200 dari gateway (22:20 WIB,
// 2026-12-06). Karena itu resolver ini TETAP mengembalikan hlsUrl
// dari metadata dan mencatat hlsStatus apa adanya (403), bukan
// menganggap resolve gagal. Pemutar / gateway bisa mencoba sendiri;
// jangan klaim 200 kalau 403.

import type { IAnichinStream } from "../interfaces/anichin.interface.js";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface IDailymotionResolution {
  host: string;
  videoId: string | null;
  embedTitle: string | null;
  hlsUrl: string | null;
  // Fallback player-side: kalau hlsUrl 403 dari egress server (403
  // dari VM ini, 200 dari gateway — E005/E006), UI bisa memutar
  // embed ini langsung di <iframe> tanpa lewat manifest server-side.
  embedUrl: string | null;
  hlsStatus: number | null;
  hlsContentType: string | null;
}

export async function resolveDailymotion(
  embedUrl: string,
): Promise<IDailymotionResolution> {
  const empty: IDailymotionResolution = {
    host: "dailymotion",
    videoId: null,
    embedTitle: null,
    hlsUrl: null,
    embedUrl: null,
    hlsStatus: null,
    hlsContentType: null,
  };
  const vid = /[?&]video=([A-Za-z0-9]+)/.exec(embedUrl)?.[1]
    ?? /dailymotion\.com\/(?:embed\/video|video)\/([A-Za-z0-9]+)/.exec(embedUrl)?.[1];
  if (!vid) return empty;
  const res: IDailymotionResolution = {
    ...empty,
    videoId: vid,
    // iframeSrc ASLI dari halaman episode (geo/nunadrama/dll).
    // Konstruksi geo.dailymotion.com/player.html?video= terbukti
    // 403 (2026-12-19) — jangan dibuat-buat.
    embedUrl,
  };
  let meta: unknown;
  try {
    const r = await fetch(`https://www.dailymotion.com/player/metadata/video/${vid}`, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) return res;
    meta = await r.json();
  } catch {
    return res;
  }
  const d = meta as { title?: string; qualities?: { auto?: { url?: string }[] } };
  res.embedTitle = typeof d.title === "string" ? d.title : null;
  res.hlsUrl = d.qualities?.auto?.[0]?.url ?? null;
  if (!res.hlsUrl) return res;
  // Cek manifest apa adanya — 403 dari VM dicatat, bukan disembunyikan.
  try {
    const r2 = await fetch(res.hlsUrl, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(30000),
    });
    res.hlsStatus = r2.status;
    res.hlsContentType = r2.headers.get("Content-Type");
    await r2.text().catch(() => undefined);
  } catch {
    res.hlsStatus = 0;
  }
  return res;
}

export default resolveDailymotion;
