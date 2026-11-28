/**
 * LRC parsing, shared by every provider.
 *
 * Providers disagree about punctuation, about whether the fraction is two or
 * three digits, and about whether a line carries one timestamp or three
 * (chorus repeats are written as `[00:12.00][01:40.00]same words`). All of
 * that lands here so the providers only have to produce a string.
 */

export interface LyricLine {
  timeMs: number;
  text: string;
}

const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_STAMP = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

/** Credit lines that providers ship at the top of the file, not as lyrics. */
const CREDIT =
  /^(作词|作曲|编曲|混音|制作人|监制|出品|吉他|贝斯|鼓|和声|录音|母带|lyrics?|composer|arranger|producer|written by|mixed by|mastered by|performed by)\s*[:：]/i;

function fractionToMs(raw: string | undefined): number {
  if (!raw) return 0;
  if (raw.length === 1) return Number(raw) * 100;
  if (raw.length === 2) return Number(raw) * 10;
  return Number(raw.slice(0, 3));
}

export function parseLrc(raw: string): LyricLine[] {
  const lines: LyricLine[] = [];

  for (const row of raw.split(/\r?\n/)) {
    const stamps: number[] = [];
    let match: RegExpExecArray | null;
    STAMP.lastIndex = 0;
    while ((match = STAMP.exec(row))) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      stamps.push(minutes * 60_000 + seconds * 1000 + fractionToMs(match[3]));
    }
    if (!stamps.length) continue;

    const text = row.replace(STAMP, "").replace(WORD_STAMP, "").trim();
    if (CREDIT.test(text)) continue;

    for (const timeMs of stamps) lines.push({ timeMs, text });
  }

  return lines.sort((a, b) => a.timeMs - b.timeMs);
}

/**
 * Unsynced lyrics still need timestamps, because the view scrolls. Spreading
 * them evenly means the active line moves at a readable pace instead of all
 * of them sitting at zero.
 */
export function timedPlain(raw: string, durationMs = 0): LyricLine[] {
  const rows = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !CREDIT.test(line));

  if (!rows.length) return [];

  const span = durationMs > 30_000 ? durationMs * 0.92 : rows.length * 6_000;
  const step = span / rows.length;

  return rows.map((text, index) => ({ timeMs: Math.round(index * step), text }));
}

/** Trailing blank stamps are common; they break the "last line" heuristic. */
export function lastStamp(lines: LyricLine[]): number {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].text.length > 0) return lines[i].timeMs;
  }
  return 0;
}
