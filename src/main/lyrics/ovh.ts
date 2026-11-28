import { getJson } from "../net";
import { timedPlain, type LyricLine } from "./lrc";

/**
 * lyrics.ovh is a thin, unauthenticated wrapper over the old Genius scrape.
 * It only ever returns plain text - no timings - so it is the last resort
 * for tracks the LRC databases have never heard of. Timed at load, not at
 * play, so the view still scrolls.
 */

export interface ProviderResult {
  source: string;
  synced: boolean;
  lines: LyricLine[];
}

const FRENCH_HEADER = /^paroles de la chanson .+ par .+$/i;

export async function fromOvh(
  title: string,
  artist: string,
  durationMs: number
): Promise<ProviderResult | null> {
  if (!title || !artist) return null;

  const payload = await getJson<{ lyrics?: string }>(
    `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`,
    { timeoutMs: 8_000 }
  );

  if (!payload.lyrics) return null;

  const cleaned = payload.lyrics
    .split(/\r?\n/)
    .filter((line) => !FRENCH_HEADER.test(line.trim()))
    .join("\n")
    .trim();

  const lines = timedPlain(cleaned, durationMs);
  if (lines.length < 4) return null;

  return { source: "lyrics.ovh", synced: false, lines };
}
