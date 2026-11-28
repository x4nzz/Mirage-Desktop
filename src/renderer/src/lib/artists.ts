import type { Track } from "../../../shared/types";

export interface ArtistHit {
  name: string;
  /** a cover from one of their tracks, used until the portrait lands */
  art: string;
  count: number;
  tracks: Track[];
  /** 0..1, how well the name answers the query */
  affinity: number;
}

function plain(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Artist-first grouping for a result list.
 *
 * A search for "lucki" returns thirty rows that are mostly LUCKI, a few
 * features, and one upload by a producer whose name happens to contain the
 * word. Flat, that reads as noise. Grouped by credited artist it reads as:
 * this is the person you meant, here is their work.
 *
 * The scoring is deliberately blunt - an exact name match beats a prefix beats
 * a substring, and a bigger share of the result list breaks the tie. The point
 * is to pick the *top* artist reliably, not to rank every act on the page.
 */
export function artistHits(query: string, tracks: Track[], limit = 4): ArtistHit[] {
  const wanted = plain(query);
  if (!wanted) return [];

  const map = new Map<string, ArtistHit>();

  for (const track of tracks) {
    for (const name of track.artists) {
      const key = plain(name);
      if (!key) continue;

      let hit = map.get(key);
      if (!hit) {
        hit = { name, art: track.artUrl, count: 0, tracks: [], affinity: 0 };
        map.set(key, hit);
      }
      hit.count += 1;
      if (hit.tracks.length < 12) hit.tracks.push(track);
      if (!hit.art) hit.art = track.artUrl;
    }
  }

  for (const hit of map.values()) {
    const key = plain(hit.name);
    if (key === wanted) hit.affinity = 1;
    else if (key.startsWith(wanted) || wanted.startsWith(key)) hit.affinity = 0.82;
    else if (key.includes(wanted) || wanted.includes(key)) hit.affinity = 0.62;
    else if (wanted.split(" ").every((word) => key.includes(word))) hit.affinity = 0.5;
    else hit.affinity = 0;

    // share of the result list, capped so a huge discography cannot outrank
    // an exact name match
    hit.affinity += Math.min(0.18, hit.count / Math.max(10, tracks.length * 1.4));
  }

  return [...map.values()]
    .filter((hit) => hit.count >= 2 || hit.affinity >= 0.6)
    .sort((a, b) => b.affinity - a.affinity || b.count - a.count)
    .slice(0, limit);
}

/** The single artist a search most likely means, or null. */
export function topArtist(query: string, tracks: Track[]): ArtistHit | null {
  const hits = artistHits(query, tracks, 1);
  const best = hits[0];
  return best && best.affinity >= 0.55 ? best : null;
}
