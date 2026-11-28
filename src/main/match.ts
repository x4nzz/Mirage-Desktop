/**
 * Fuzzy matching for cross-provider lookups.
 *
 * A search result from Deezer, iTunes or MusicBrainz will never be byte
 * identical to a YouTube title: one says "Nights", the next says
 * "Nights (feat. Nobody) - 2016 Remaster", and the third is in Cyrillic.
 * Everything here exists to decide whether two strings are the same song
 * without asking a human.
 */

const BRACKETS = /[([{][^)\]}]*[)\]}]+/g;
const CREDIT = /\b(feat|ft|featuring|prod\.?|produced by|with)\b[\s\S]*$/i;
const NOISE =
  /\b(official|lyric|lyrics|audio|video|visuali[sz]er|remaster(ed)?|deluxe|explicit|hq|hd|4k|mv|m\/v)\b/gi;

export function normalise(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\u2019/g, "'")
    .replace(BRACKETS, " ")
    .replace(CREDIT, " ")
    .replace(NOISE, " ")
    .replace(/[^a-z0-9\u0400-\u04ff\u3040-\u30ff\u4e00-\u9fff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(value: string): string[] {
  return value ? value.split(" ").filter((token) => token.length > 1) : [];
}

function bigrams(value: string): Map<string, number> {
  const map = new Map<string, number>();
  const clean = value.replace(/\s+/g, " ");
  for (let i = 0; i < clean.length - 1; i += 1) {
    const pair = clean.slice(i, i + 2);
    map.set(pair, (map.get(pair) || 0) + 1);
  }
  return map;
}

/** Sørensen-Dice over character bigrams. Handles typos and transpositions. */
function dice(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const left = bigrams(a);
  const right = bigrams(b);
  let shared = 0;
  let total = 0;
  for (const count of left.values()) total += count;
  for (const [pair, count] of right) {
    total += count;
    shared += Math.min(count, left.get(pair) || 0);
  }
  return total === 0 ? 0 : (2 * shared) / total;
}

/** Overlap of word sets, with a bonus when every query word is present. */
function words(a: string, b: string): number {
  const left = tokens(a);
  const right = tokens(b);
  if (!left.length || !right.length) return 0;
  const set = new Set(right);
  const hits = left.filter((token) => set.has(token)).length;
  const jaccard = hits / (left.length + right.length - hits);
  const contained = hits === left.length ? 0.35 : 0;
  return Math.min(1, jaccard + contained);
}

export function similarity(a: string, b: string): number {
  const left = normalise(a);
  const right = normalise(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  return Math.max(dice(left, right), words(left, right));
}

export interface MatchQuery {
  title: string;
  artists: string[];
  durationMs?: number;
}

export interface MatchCandidate {
  title: string;
  artist: string;
  durationMs?: number;
}

/**
 * Weighted match. Title carries most of the signal; artist disambiguates
 * covers and remixes; duration kills live versions and radio edits, which
 * are the two things that look identical in text and are wrong in fact.
 */
export function scoreMatch(query: MatchQuery, candidate: MatchCandidate): number {
  const title = similarity(query.title, candidate.title);
  const artist = query.artists.length
    ? Math.max(...query.artists.map((name) => similarity(name, candidate.artist)))
    : 0;

  let score = title * 0.58 + artist * 0.3 + 0.12;

  if (query.durationMs && candidate.durationMs) {
    const delta = Math.abs(query.durationMs - candidate.durationMs);
    // 2s is a different master, 12s is a different recording
    const duration = Math.max(0, 1 - delta / 12_000);
    score = score * 0.78 + duration * 0.22;
  }

  return Math.min(1, score);
}
