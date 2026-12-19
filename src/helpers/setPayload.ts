import type { Response } from "express";
import http from "http";

interface IPayloadProps {
  message?: string;
  data?: Record<string, any>;
  pagination?: IPagination | undefined;
}

/* sourceUrl:false ditegakkan di satu tempat: URL halaman sumber
   (samehadakuUrl/otakudesuUrl/dll) tidak bocor ke klien. URL yang
   memang dibutuhkan player/UI (poster, embed, gambar, download)
   tetap lewat. */
const SOURCE_KEYS = new Set([
  "sourceUrl", "samehadakuUrl", "otakudesuUrl", "kuramanimeUrl",
  "animekiidUrl", "anoboyUrl", "oploverzUrl", "anichinUrl",
  "komikuUrl", "komikindoUrl", "serverPageUrl", "engine",
]);

const SOURCE_HOSTS = [
  "samehadaku.li", "v1.samehadaku.si", "anoboy.be", "anichin.com.co",
  "anichin.moe", "v1.anichin.space", "komiku.org", "komikindo.sh",
  "otakudesu.blog", "otakudesu.show", "v9.kuramanime.work", "animekiid.com",
];

function isSourcePageUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    return SOURCE_HOSTS.includes(new URL(value).hostname);
  } catch {
    return false;
  }
}

function stripSourceUrls(value: any): any {
  if (Array.isArray(value)) return value.map(stripSourceUrls);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key, v]) => !SOURCE_KEYS.has(key) && !(key === "url" && isSourcePageUrl(v)))
        .map(([key, v]) => [key, stripSourceUrls(v)])
    );
  }
  return value;
}

export default function setPayload(res: Response, props?: IPayloadProps): IPayload {
  return {
    statusCode: res.statusCode,
    statusMessage: http.STATUS_CODES[res.statusCode] || "",
    message: props?.message || "",
    data: props?.data ? stripSourceUrls(props.data) : null,
    pagination: props?.pagination || null,
  };
}
