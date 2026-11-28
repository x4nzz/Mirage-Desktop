import type { LyricsResult } from "../../shared/types";
import { settle } from "../net";
import { lastStamp, type LyricLine } from "./lrc";
import { fromKugou } from "./kugou";
import { fromLrclib } from "./lrclib";
import { fromNetease } from "./netease";
import { fromOvh } from "./ovh";

/**
 * The lyrics chain.
 *
 * Three synced-capable providers are asked at the same time, not in
 * sequence: each one answers in 200-900ms and a fallback chain would make
 * the worst case the sum of three round trips. Whichever synced result
 * lines up best with the track duration wins, so a live version from
 * NetEase cannot beat the studio version from LRCLIB on line count alone.
 *
 * Plain text is only reached when nothing synced came back.
 */

export type { LyricLine };

const EMPTY: LyricsResult = { synced: false, lines: [], source: "" };

function stripCredits(value: string): string {
  return value
    .replace(/\s*[([][^)\]]*[)\]]/g, "")
    .replace(/\s+(feat\.?|ft\.?|featuring)\s+.+$/i, "")
    .trim();
}

function rank(candidates: LyricsResult[], durationMs: number): LyricsResult {
  let best = candidates[0];
  let bestScore = -Infinity;

  for (const candidate of candidates) {
    // a twelve-line chorus-only file is worse than a full 48-line lyric
    let score = Math.min(1, candidate.lines.length / 40) * 0.4;

    if (durationMs > 20_000) {
      // the last timestamp should land near the end of the track; a 30s
      // miss means a different edit, an interlude, or a wrong song
      const delta = Math.abs(lastStamp(candidate.lines) - durationMs * 0.94);
      score += Math.max(0, 1 - delta / 30_000) * 0.6;
    } else {
      score += 0.6;
    }

    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }

  return best;
}

export async function lyrics(
  rawTitle: string,
  rawArtist: string,
  durationMs: number
): Promise<LyricsResult> {
  const title = stripCredits(String(rawTitle || ""));
  const artist = stripCredits(String(rawArtist || ""));
  if (!title) return EMPTY;

  const asked = await Promise.all([
    settle(fromLrclib(title, artist, durationMs)),
    settle(fromNetease(title, artist, durationMs)),
    settle(fromKugou(title, artist, durationMs)),
  ]);

  const results = asked.filter((row): row is NonNullable<typeof row> => !!row);
  const synced = results.filter((row) => row.synced);

  if (synced.length) {
    const winner = rank(
      synced.map((row) => ({ synced: true, lines: row.lines, source: row.source })),
      durationMs
    );
    return winner;
  }

  const plain = results.filter((row) => !row.synced);
  if (plain.length) {
    return rank(
      plain.map((row) => ({ synced: false, lines: row.lines, source: row.source })),
      durationMs
    );
  }

  const ovh = await settle(fromOvh(title, artist, durationMs));
  if (ovh) return { synced: false, lines: ovh.lines, source: ovh.source };

  return EMPTY;
}
