import { getJson, settle } from "../net";
import { parseLrc, timedPlain, type LyricLine } from "./lrc";

/**
 * LRCLIB is the best free source for synced lyrics in English-language
 * pop and rock: it is a direct LRC database, it needs no key, and its
 * `/get` endpoint takes a duration so an exact master match is one request.
 */

export interface ProviderResult {
  source: string;
  synced: boolean;
  lines: LyricLine[];
}

const ENDPOINT = "https://lrclib.net/api";

interface LrclibHit {
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

async function get(path: string): Promise<LrclibHit | null> {
  try {
    return await getJson<LrclibHit>(`${ENDPOINT}${path}`, { timeoutMs: 7_000 });
  } catch {
    return null;
  }
}

export async function fromLrclib(
  title: string,
  artist: string,
  durationMs: number
): Promise<ProviderResult | null> {
  const exact = new URLSearchParams({ track_name: title, artist_name: artist });
  if (durationMs > 0) exact.set("duration", String(Math.round(durationMs / 1000)));

  let hit = await get(`/get?${exact.toString()}`);

  if (!hit?.syncedLyrics && !hit?.plainLyrics) {
    const results = await settle(
      getJson<LrclibHit[]>(
        `${ENDPOINT}/search?${new URLSearchParams({
          track_name: title,
          artist_name: artist,
        }).toString()}`,
        { timeoutMs: 7_000 }
      )
    );
    if (Array.isArray(results) && results.length) {
      hit =
        results.find((row) => row.syncedLyrics) ||
        results.find((row) => row.plainLyrics) ||
        results[0];
    }
  }

  if (!hit) return null;

  if (hit.syncedLyrics) {
    const lines = parseLrc(hit.syncedLyrics);
    if (lines.length >= 4) return { source: "LRCLIB", synced: true, lines };
  }

  if (hit.plainLyrics) {
    const lines = timedPlain(hit.plainLyrics, durationMs);
    if (lines.length >= 4) return { source: "LRCLIB", synced: false, lines };
  }

  return null;
}
