// Resolver embed Blogger (blogger.com/video.g?token=...).
// Dipakai BERSAMA oleh Anoboy dan Oploverz-backapi (streamUrl Blogger
// episode lama) — JANGAN ubah jadi "itag tertinggi menang": itag
// tertinggi bisa saja WebM (itag 43 360p), jadi bestItag selalu
// memprioritaskan mime video/mp4 (mis. itag 22 720p) kalau ada.
// Halaman video.g memuat streamingData (formats googlevideo, mp4
// progresif — TIDAK ada m3u8). Ambil itag tertinggi (22 = 720p),
// lalu verifikasi dengan Range request (harus 206 video/mp4).
// Port dari anoboy_proto.py resolve_blogger() — sudah terverifikasi
// 2026-12-06 untuk One Piece ep 1180, Tokyo Revengers ep 10,
// Demon's Crest ep 6. Token yang mati (tanpa streamingData, mis.
// Tokyo Revengers ep 1) mengembalikan formats=[] — bukan error.

import type { IAnoboyStreamFormat } from "../interfaces/anoboy.interface.js";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface IBloggerResolution {
  host: string;
  formats: IAnoboyStreamFormat[];
  bestItag: number | null;
  rangeStatus: number | null;
  rangeContentType: string | null;
}

export async function resolveBlogger(tokenUrl: string): Promise<IBloggerResolution> {
  const empty: IBloggerResolution = {
    host: "www.blogger.com",
    formats: [],
    bestItag: null,
    rangeStatus: null,
    rangeContentType: null,
  };
  let body: string;
  try {
    const r = await fetch(tokenUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) return empty;
    body = (await r.text()).slice(0, 200000);
  } catch {
    return empty;
  }
  const s = body
    .replace(/\\u([0-9a-fA-F]{4})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&quot;/g, '"')
    .replace(/\\"/g, '"')
    .replace(/\\\//g, "/");
  const urls = s.match(/https:\/\/[a-z0-9-]+\.googlevideo\.com\/videoplayback\?[^\s"<>]+/g) ?? [];
  const formats = new Map<number, IAnoboyStreamFormat>();
  for (const u of urls) {
    const itag = Number(/([?&])itag=(\d+)/.exec(u)?.[2] ?? 0);
    if (!itag) continue;
    formats.set(itag, {
      itag,
      mime: /mime=([^&]+)/.exec(u)?.[1] ?? null,
      durS: Number(/dur=([\d.]+)/.exec(u)?.[1] ?? 0) || null,
      url: u,
    });
  }
  const list = [...formats.values()].sort((a, b) => a.itag - b.itag);
  const res: IBloggerResolution = { ...empty, formats: list };
  if (!list.length) return res;
  // Prioritaskan mime video/mp4 (mis. itag 22 720p) daripada itag numerik
  // tertinggi yang bisa saja WebM (itag 43 360p).
  const mp4 = list.filter(
    (f) => f.mime && /video%2Fmp4|video\/mp4/i.test(decodeURIComponent(f.mime)),
  );
  const best = (mp4.length ? mp4 : list)[(mp4.length ? mp4 : list).length - 1]!;
  res.bestItag = best.itag;
  try {
    const r2 = await fetch(best.url, {
      headers: { "User-Agent": UA, Range: "bytes=0-1023" },
      signal: AbortSignal.timeout(30000),
    });
    // Body harus dibaca (atau di-cancel) supaya koneksi tidak menggantung.
    await r2.arrayBuffer().catch(() => undefined);
    res.rangeStatus = r2.status;
    res.rangeContentType = r2.headers.get("Content-Type");
  } catch {
    res.rangeStatus = 0;
  }
  return res;
}

export default resolveBlogger;
