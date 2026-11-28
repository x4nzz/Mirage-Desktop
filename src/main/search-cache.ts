import type { SourceId, Track } from "../shared/types";

/**
 * A short-lived cache in front of the provider searches.
 *
 * Every search is one socket round trip to YouTube or SoundCloud - 420-570 ms
 * on a warm machine, which is most of what "search feels slow" means in this
 * app. Typing is already debounced, but the queries that hurt are the ones a
 * person actually repeats: back to the same artist, the same album, the query
 * they mistyped one character ago. Ten minutes of memory turns those into a
 * synchronous hit.
 *
 * Two rules keep it honest. A cached list is the *same array* the caller got,
 * so nothing downstream may mutate it. And identical requests in flight share
 * one promise, because Enter on a query the debounce already fired used to
 * cost a second round trip and could land out of order.
 */

const TTL = 10 * 60 * 1000;
const MAX = 80;

interface Entry {
  at: number;
  rows: Track[];
}

const done = new Map<string, Entry>();
const live = new Map<string, Promise<Track[]>>();

function key(source: string, limit: number, query: string): string {
  return `${source}\u0000${limit}\u0000${query.trim().toLowerCase()}`;
}

/** Drop the oldest insertions until the cache is under the cap. */
function trim(): void {
  while (done.size > MAX) {
    const oldest = done.keys().next();
    if (oldest.done) return;
    done.delete(oldest.value);
  }
}

export async function cachedSearch(
  query: string,
  source: SourceId,
  limit: number,
  run: () => Promise<Track[]>
): Promise<Track[]> {
  const id = key(source, limit, query);

  const hit = done.get(id);
  if (hit && Date.now() - hit.at < TTL) return hit.rows;
  if (hit) done.delete(id);

  const pending = live.get(id);
  if (pending) return pending;

  const work = run()
    .then((rows) => {
      // re-inserting moves the key to the end, so the eviction order is
      // least-recently-stored rather than least-recently-used - close enough
      // for a ten-minute window, and it costs nothing to maintain.
      done.delete(id);
      done.set(id, { at: Date.now(), rows });
      trim();
      return rows;
    })
    .finally(() => {
      live.delete(id);
    });

  live.set(id, work);
  return work;
}

/** Called when a source is repaired or a session changes underneath us. */
export function clearSearchCache(): void {
  done.clear();
  live.clear();
}
