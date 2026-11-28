/**
 * Equalizer profiles.
 *
 * Ten bands is a workshop, not a listening position. Almost nobody wants to
 * move eight sliders to fix a pair of headphones; they want "less boom" or
 * "more air". So the bank ships with named curves, and touching a slider
 * after choosing one flips the bank back to Custom.
 *
 * The gains are calibrated to be *useful*, not dramatic. A curve that needs
 * more than 6 dB anywhere is usually fixing a problem the track does not
 * have, and the headroom that a big boost eats comes straight out of the
 * limiter.
 *
 * Band order matches `EQ_BANDS` in lib/audio.ts:
 *   31  62  125  250  500  1k  2k  4k  8k  16k
 */

export interface EqProfile {
  id: string;
  label: string;
  /** one line, shown under the selector */
  note: string;
  /** ten gains in dB */
  gains: number[];
}

export const EQ_PROFILES: EqProfile[] = [
  {
    id: "flat",
    label: "Flat",
    note: "No colour. The mix as mastered.",
    gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  {
    id: "warm",
    label: "Warm",
    note: "Weight in the low mids. Vinyl and older masters.",
    gains: [2, 2, 1.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5],
  },
  {
    id: "bass",
    label: "Bass",
    note: "Sub and kick forward, mids held still.",
    gains: [6, 5, 3.5, 1, -0.5, -1, -0.5, 0, 0.5, 1],
  },
  {
    id: "vocal",
    label: "Vocal",
    note: "Presence at 2-4k. Cuts through a noisy room.",
    gains: [-2, -2, -1, 0.5, 1.5, 2.5, 3.5, 2.5, 1, 0],
  },
  {
    id: "air",
    label: "Air",
    note: "Top end opened up. Strings, cymbals, breath.",
    gains: [0, 0, -0.5, -0.5, 0, 0.5, 1.5, 2.5, 3.5, 3],
  },
  {
    id: "loud",
    label: "Loud",
    note: "A shallow smile. Quiet headphones, quiet rooms.",
    gains: [3.5, 3, 1.5, 0, -1, -0.5, 0.5, 1.5, 2.5, 2.5],
  },
  {
    id: "podcast",
    label: "Voice",
    note: "Speech band only. Kills rumble and hiss.",
    gains: [-8, -7, -4, 0, 2, 3, 3, 1.5, -2, -4],
  },
];

export const FLAT: number[] = EQ_PROFILES[0].gains;

/** Which profile a set of gains matches, or null for a custom curve. */
export function matchProfile(gains: number[]): EqProfile | null {
  for (const profile of EQ_PROFILES) {
    if (profile.gains.length !== gains.length) continue;
    if (profile.gains.every((value, index) => value === gains[index])) return profile;
  }
  return null;
}

export function profileById(id: string): EqProfile | null {
  return EQ_PROFILES.find((profile) => profile.id === id) ?? null;
}
