import { getJson, settle } from "../net";
import { scoreMatch } from "../match";
import { parseLrc, timedPlain, type LyricLine } from "./lrc";

/**
 * NetEase Cloud Music.
 *
 * The web player's own endpoints are unauthenticated and stable enough that
 * every open-source lyrics client uses them. Two requests: a song search to
 * find the id, then the lyric endpoint for that id. It carries the largest
 * catalogue of synced Chinese, Japanese and K-pop lyrics, which is exactly
 * where LRCLIB is thinnest.
 */

export interface ProviderResult {
  source: string;
  synced: boolean;
  lines: LyricLine[];
}

const HEADERS = {
  Referer: "https://music.163.com/",
  Cookie: "appver=2.0.2; os=pc",
};

interface Song {
  id?: number;
  name?: string;
  duration?: number;
  artists?: { name?: string }[];
  album?: { name?: string };
}

interface LyricPayload {
  lrc?: { lyric?: string };
  tlyric?: { lyric?: string };
}

export async function fromNetease(
  title: string,
  artist: string,
  durationMs: number
): Promise<ProviderResult | null> {
  const term = [title, artist].filter(Boolean).join(" ");
  const search = await getJson<{ result?: { songs?: Song[] } }>(
    "https://music.163.com/api/search/get/web?type=1&offset=0&total=true&limit=8&s=" +
      encodeURIComponent(term),
    { headers: HEADERS, timeoutMs: 7_000 }
  );

  const songs = search.result?.songs || [];
  if (!songs.length) return null;

  const ranked = songs
    .map((song) => ({
      song,
      score: scoreMatch(
        { title, artists: [artist].filter(Boolean), durationMs },
        {
          title: song.name || "",
          artist: song.artists?.[0]?.name || "",
          durationMs: song.duration,
        }
      ),
    }))
    .sort((a, b) => b.score - a.score);

  for (const { song, score } of ranked.slice(0, 3)) {
    if (score < 0.5 || !song.id) continue;

    const payload = await settle(
      getJson<LyricPayload>(
        `https://music.163.com/api/song/lyric?id=${song.id}&lv=1&kv=1&tv=-1`,
        { headers: HEADERS, timeoutMs: 7_000 }
      )
    );

    const raw = payload?.lrc?.lyric;
    if (!raw) continue;

    const lines = parseLrc(raw);
    if (lines.length >= 4) return { source: "NetEase", synced: true, lines };

    const plain = timedPlain(raw, durationMs);
    if (plain.length >= 4) return { source: "NetEase", synced: false, lines: plain };
  }

  return null;
}
