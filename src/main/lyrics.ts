/**
 * Lyrics come from LRCLIB. It is free, needs no key, and returns real synced
 * LRC for a very large slice of YouTube's catalogue - which is the whole
 * reason the now-playing screen can highlight a line.
 */

export interface LyricLine {
  timeMs: number;
  text: string;
}

export interface LyricsResult {
  synced: boolean;
  lines: LyricLine[];
  source: string;
}

const ENDPOINT = "https://lrclib.net/api";

function parseLrc(raw: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const stamp = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

  for (const row of raw.split(/\r?\n/)) {
    const stamps: number[] = [];
    let match: RegExpExecArray | null;
    stamp.lastIndex = 0;
    while ((match = stamp.exec(row))) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fraction = match[3] ? Number(match[3].padEnd(3, "0")) : 0;
      stamps.push(minutes * 60_000 + seconds * 1000 + fraction);
    }
    if (!stamps.length) continue;

    const text = row.replace(stamp, "").trim();
    for (const timeMs of stamps) lines.push({ timeMs, text });
  }

  return lines.sort((a, b) => a.timeMs - b.timeMs);
}

async function get(path: string): Promise<any | null> {
  const response = await fetch(`${ENDPOINT}${path}`, {
    headers: { "User-Agent": "Mirage-Desktop/0.1 (https://github.com/x4nzz/Mirage-Desktop)" },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`lrclib ${response.status}`);
  return response.json();
}

export async function lyrics(
  title: string,
  artist: string,
  durationMs: number
): Promise<LyricsResult> {
  const params = new URLSearchParams({
    track_name: title,
    artist_name: artist,
  });
  if (durationMs > 0) params.set("duration", String(Math.round(durationMs / 1000)));

  let hit: any = null;
  try {
    hit = await get(`/get?${params.toString()}`);
  } catch {
    hit = null;
  }

  if (!hit?.syncedLyrics && !hit?.plainLyrics) {
    try {
      const results = await get(
        `/search?${new URLSearchParams({ track_name: title, artist_name: artist }).toString()}`
      );
      if (Array.isArray(results) && results.length) {
        hit =
          results.find((row: any) => row.syncedLyrics) ||
          results.find((row: any) => row.plainLyrics) ||
          results[0];
      }
    } catch {
      /* fall through to empty */
    }
  }

  if (!hit) return { synced: false, lines: [], source: "lrclib" };

  if (hit.syncedLyrics) {
    const lines = parseLrc(hit.syncedLyrics);
    if (lines.length) return { synced: true, lines, source: "lrclib" };
  }

  if (hit.plainLyrics) {
    // unsynced lyrics still get timed as one block every 6s so the view
    // has something to scroll; the UI labels them as unsynced
    const lines = String(hit.plainLyrics)
      .split(/\r?\n/)
      .map((text: string, index: number) => ({ timeMs: index * 6000, text }));
    return { synced: false, lines, source: "lrclib" };
  }

  return { synced: false, lines: [], source: "lrclib" };
}
