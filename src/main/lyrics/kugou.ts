import { getJson, settle } from "../net";
import { scoreMatch } from "../match";
import { parseLrc, type LyricLine } from "./lrc";

/**
 * Kugou.
 *
 * Three hops: search for the song hash, ask the lyric service for a
 * candidate id and access key, then download the LRC. The payload is
 * base64 in a JSON envelope rather than raw text, which is why this one
 * decodes before parsing.
 *
 * Kugou is the strongest source for Cantonese and Mandarin catalogue, and
 * its timings are tighter than NetEase's on older releases.
 */

export interface ProviderResult {
  source: string;
  synced: boolean;
  lines: LyricLine[];
}

interface SongRow {
  hash?: string;
  songname?: string;
  singername?: string;
  duration?: number;
  album_name?: string;
}

interface Candidate {
  id?: string | number;
  accesskey?: string;
  song?: string;
  singer?: string;
}

export async function fromKugou(
  title: string,
  artist: string,
  durationMs: number
): Promise<ProviderResult | null> {
  const term = [title, artist].filter(Boolean).join(" ");

  const search = await getJson<{ data?: { info?: SongRow[] } }>(
    "https://mobilecdn.kugou.com/api/v3/search/song?format=json&page=1&pagesize=8&showtype=1&keyword=" +
      encodeURIComponent(term),
    { timeoutMs: 7_000 }
  );

  const rows = search.data?.info || [];
  if (!rows.length) return null;

  const best = rows
    .map((row) => ({
      row,
      score: scoreMatch(
        { title, artists: [artist].filter(Boolean), durationMs },
        {
          title: row.songname || "",
          artist: row.singername || "",
          durationMs: row.duration ? row.duration * 1000 : undefined,
        }
      ),
    }))
    .sort((a, b) => b.score - a.score)[0];

  if (!best || best.score < 0.5 || !best.row.hash) return null;

  const candidates = await settle(
    getJson<{ candidates?: Candidate[] }>(
      "https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=" +
        encodeURIComponent(`${best.row.songname || title} ${best.row.singername || artist}`) +
        `&duration=${Math.round(durationMs || (best.row.duration || 0) * 1000)}` +
        `&hash=${encodeURIComponent(best.row.hash)}`,
      { timeoutMs: 7_000 }
    )
  );

  for (const candidate of (candidates?.candidates || []).slice(0, 2)) {
    if (!candidate.id || !candidate.accesskey) continue;

    const payload = await settle(
      getJson<{ content?: string; fmt?: string }>(
        "https://lyrics.kugou.com/download?ver=1&client=pc&fmt=lrc&charset=utf8" +
          `&id=${encodeURIComponent(String(candidate.id))}` +
          `&accesskey=${encodeURIComponent(candidate.accesskey)}`,
        { timeoutMs: 7_000 }
      )
    );

    if (!payload?.content) continue;

    const decoded = Buffer.from(payload.content, "base64").toString("utf8");
    const lines = parseLrc(decoded);
    if (lines.length >= 4) return { source: "Kugou", synced: true, lines };
  }

  return null;
}
