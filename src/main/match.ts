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

/* ----------------------------------------------------------
   strict matching
   ----------------------------------------------------------
   `scoreMatch` answers "how similar are these". That is the wrong question
   when the alternative to a match is silence, because the highest-scoring
   result for a Spotify exclusive is frequently a karaoke upload with the
   exact title and a 4:12 runtime. Playing that is worse than not playing:
   the user asked for a song and got a stranger singing it.

   `strictBest` answers "is this the same recording". It refuses on three
   grounds - wrong length, a version marker the original did not carry, or a
   title that is only loosely related - and the caller greys the track out
   instead of substituting.
   ---------------------------------------------------------- */

/**
 * Words that mark a recording as a *different recording*.
 *
 * Matched against the raw title, not the normalised one, because `normalise`
 * strips brackets and these markers live inside them: "Song (Karaoke Version)"
 * is exactly the case that has to be caught.
 */
const VERSION_MARKERS: { marker: string; label: string }[] = [
  { marker: "karaoke", label: "karaoke" },
  { marker: "nightcore", label: "nightcore" },
  { marker: "sped up", label: "sped up" },
  { marker: "speed up", label: "sped up" },
  { marker: "slowed", label: "slowed" },
  { marker: "reverb", label: "reverb" },
  { marker: "8d audio", label: "8D audio" },
  { marker: "bass boost", label: "bass boost" },
  { marker: "instrumental", label: "instrumental" },
  { marker: "backing track", label: "backing track" },
  { marker: "tribute", label: "tribute" },
  { marker: "parody", label: "parody" },
  { marker: "reaction", label: "reaction" },
  { marker: "mashup", label: "mashup" },
  { marker: "1 hour", label: "loop" },
  { marker: "10 hours", label: "loop" },
  { marker: "cover", label: "cover" },
  { marker: "live at", label: "live" },
  { marker: "live from", label: "live" },
  { marker: "(live", label: "live" },
  { marker: "[live", label: "live" },
  { marker: "concert", label: "live" },
  { marker: "acoustic", label: "acoustic" },
  { marker: "demo", label: "demo" },
  { marker: "remix", label: "remix" },
  { marker: "bootleg", label: "bootleg" },
  { marker: "extended mix", label: "extended" },
  { marker: "radio edit", label: "radio edit" },
];

/** Which markers a title carries, lowercased and deduped. */
function markersIn(text: string): Set<string> {
  const lower = ` ${text.toLowerCase()} `;
  const found = new Set<string>();
  for (const { marker, label } of VERSION_MARKERS) {
    if (lower.includes(marker)) found.add(label);
  }
  return found;
}

/**
 * A marker the candidate carries and the original does not.
 *
 * The asymmetry matters: if the Spotify track is literally "Song (Acoustic)",
 * an acoustic candidate is correct and must not be refused. Only markers the
 * *candidate* adds are disqualifying.
 */
export function addedVersionMarker(queryTitle: string, candidateTitle: string): string | null {
  const wanted = markersIn(queryTitle);
  for (const label of markersIn(candidateTitle)) {
    if (!wanted.has(label)) return label;
  }
  return null;
}

/** Both durations known and more than this apart means a different recording. */
export const DURATION_TOLERANCE_MS = 4_000;

export interface StrictQuery {
  title: string;
  artists: string[];
  durationMs?: number;
}

export interface StrictCandidate {
  title: string;
  artist: string;
  durationMs?: number;
}

export interface StrictVerdict<T extends StrictCandidate> {
  candidate: T;
  score: number;
  /** null when the candidate is acceptable */
  rejected: string | null;
}

/**
 * Rank candidates and mark each one playable or not.
 *
 * Every candidate comes back, including the rejected ones, because the UI
 * wants to say *why* a track is unavailable ("only a karaoke upload exists")
 * rather than showing a bare grey row.
 */
export function strictRank<T extends StrictCandidate>(
  query: StrictQuery,
  candidates: T[]
): StrictVerdict<T>[] {
  return candidates
    .map((candidate) => {
      const title = similarity(query.title, candidate.title);
      const artist = query.artists.length
        ? Math.max(...query.artists.map((name) => similarity(name, candidate.artist)))
        : 0;

      let score = title * 0.5 + artist * 0.25 + 0.25;

      let rejected: string | null = null;

      if (title < 0.55) rejected = "title does not match";
      else if (query.artists.length && artist < 0.28) rejected = "different artist";

      if (!rejected) {
        const marker = addedVersionMarker(query.title, candidate.title);
        if (marker) rejected = `only a ${marker} version exists`;
      }

      if (!rejected && query.durationMs && candidate.durationMs) {
        const delta = Math.abs(query.durationMs - candidate.durationMs);
        if (delta > DURATION_TOLERANCE_MS) {
          rejected = `length differs by ${Math.round(delta / 1000)}s`;
        } else {
          // within tolerance: closer is better, but a 0.1 s difference and a
          // 3.9 s difference are both "the same recording"
          score += (1 - delta / DURATION_TOLERANCE_MS) * 0.18;
        }
      }

      return { candidate, score: Math.min(1, score), rejected };
    })
    .sort((a, b) => {
      if (a.rejected && !b.rejected) return 1;
      if (!a.rejected && b.rejected) return -1;
      return b.score - a.score;
    });
}

/** The best acceptable candidate, or null. */
export function strictBest<T extends StrictCandidate>(
  query: StrictQuery,
  candidates: T[]
): T | null {
  const ranked = strictRank(query, candidates);
  const winner = ranked[0];
  return winner && !winner.rejected ? winner.candidate : null;
}
