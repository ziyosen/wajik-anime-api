import anoboyConfig from "@configs/anoboy.config.js";
import oploverzBackapiConfig from "@configs/oploverz-backapi.config.js";
import anichinConfig from "@configs/anichin.config.js";
import komikuConfig from "@configs/komiku.config.js";
import otakudesuConfig from "@configs/otakudesu.config.js";
import kuramanimeConfig from "@configs/kuramanime.config.js";
import samehadakuConfig from "@configs/samehadaku.config.js";
import komikindoConfig from "@configs/komikindo.config.js";
import { userAgent } from "./getHTML.js";

export interface ISourceStatus {
  source: string;
  reachable: boolean;
  blocked: boolean;
  status: number | null;
  latencyMs: number;
  note: string;
}

const PROBE_TIMEOUT_MS = 10_000;

async function probe(source: string, url: string): Promise<ISourceStatus> {
  const started = Date.now();
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": userAgent, Accept: "text/html,application/json" },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const text = await response.text().catch(() => "");
    const blocked = response.status === 403 || /just a moment/i.test(text);
    return {
      source,
      reachable: response.status >= 200 && response.status < 400 && !blocked,
      blocked,
      status: response.status,
      latencyMs: Date.now() - started,
      note: blocked ? "Diblokir Cloudflare dari IP server ini" : response.ok ? "Terjangkau" : "Menjawab bukan 2xx",
    };
  } catch (err: any) {
    return {
      source,
      reachable: false,
      blocked: false,
      status: null,
      latencyMs: Date.now() - started,
      note: `Tidak terjangkau: ${String(err?.message || err).slice(0, 120)}`,
    };
  }
}

/* Status kejujuran sumber: UI/agregator bisa membedakan
   "API kita mati" vs "sumbernya yang memblokir server ini". */
export async function probeSources(): Promise<ISourceStatus[]> {
  return Promise.all([
    probe("anoboy", anoboyConfig.baseUrl),
    probe("otakudesu", otakudesuConfig.baseUrl),
    probe("kuramanime", kuramanimeConfig.baseUrl),
    probe("samehadaku", samehadakuConfig.baseUrl),
    probe("samehadaku-v1", samehadakuConfig.mirrorUrl || "https://v1.samehadaku.si"),
    probe("animekiid", "https://animekiid.com"),
    probe("oploverz-backapi", `${oploverzBackapiConfig.baseUrl}/api/series?q=one%20piece`),
    probe("anichin", anichinConfig.baseUrl),
    probe("anichin-moe", "https://anichin.moe"),
    probe("anichin-space", "https://v1.anichin.space"),
    probe("komikindo", komikindoConfig.baseUrl),
    probe("komikcast", "https://komikcast.app"),
    probe("komikstation", "https://komikstation.org"),
    probe("komiku", komikuConfig.baseUrl),
  ]);
}
