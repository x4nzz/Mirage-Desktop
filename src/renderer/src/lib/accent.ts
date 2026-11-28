/**
 * Accent extraction.
 *
 * The whole visual identity of the app hangs off one colour, and that colour
 * has to come from the cover. Two things make this harder than it looks:
 *
 *  - YouTube's thumbnails are frequently a single flat hue with a huge white
 *    or black region, so "average the pixels" returns grey. The fix is to
 *    bucket by hue, weight each bucket by saturation, and pick the bucket
 *    with the most *colour* in it, not the most pixels.
 *  - cross-origin canvas reads throw unless the image was fetched with
 *    CORS. i.ytimg.com sends `access-control-allow-origin: *`, but a proxy
 *    or an offline cache will not, so every failure has to fall through to
 *    a deterministic hue rather than leaving the UI grey.
 */

export interface Accent {
  /** hex, ready for a CSS custom property */
  primary: string;
  secondary: string;
  /** "r, g, b" for rgba() composition */
  primaryRgb: string;
  secondaryRgb: string;
}

const FALLBACK: Accent = {
  primary: "#7c5cff",
  secondary: "#4ad9ff",
  primaryRgb: "124, 92, 255",
  secondaryRgb: "74, 217, 255",
};

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let hue = 0;
  if (delta !== 0) {
    if (max === rn) hue = ((gn - bn) / delta) % 6;
    else if (max === gn) hue = (bn - rn) / delta + 2;
    else hue = (rn - gn) / delta + 4;
  }
  hue = (hue * 60 + 360) % 360;

  const lightness = (max + min) / 2;
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
  return [hue, saturation, lightness];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;

  let rgb: [number, number, number];
  if (hue < 60) rgb = [c, x, 0];
  else if (hue < 120) rgb = [x, c, 0];
  else if (hue < 180) rgb = [0, c, x];
  else if (hue < 240) rgb = [0, x, c];
  else if (hue < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];

  const toByte = (v: number): number =>
    Math.max(0, Math.min(255, Math.round((v + m) * 255)));
  return `#${[toByte(rgb[0]), toByte(rgb[1]), toByte(rgb[2])]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;
}

function hexToRgb(hex: string): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

function fromHue(hue: number): Accent {
  // lifted lightness: these colours sit on dark glass and have to read as
  // light sources, not as fills
  const primary = hslToHex(hue, 0.72, 0.62);
  const secondary = hslToHex(hue + 42, 0.74, 0.66);
  return {
    primary,
    secondary,
    primaryRgb: hexToRgb(primary),
    secondaryRgb: hexToRgb(secondary),
  };
}

/** deterministic fallback: the same track always gets the same hue */
export function fallbackAccent(seed: string): Accent {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) % 360;
  }
  return fromHue(hash);
}

const BUCKETS = 12;
const SAMPLE = 32;

export async function extractAccent(
  url: string,
  seed: string
): Promise<Accent> {
  if (!url) return fallbackAccent(seed);

  const image = new Image();
  // a private scheme has no CORS headers to answer, and asking for them
  // fails the load. same-origin covers need no request option at all.
  if (/^https?:/i.test(url)) image.crossOrigin = "anonymous";
  image.referrerPolicy = "no-referrer";

  const loaded = await new Promise<HTMLImageElement | null>((resolve) => {
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
    // a stalled CDN must not hold the colour hostage
    window.setTimeout(() => resolve(null), 6000);
  });

  if (!loaded) return fallbackAccent(seed);

  try {
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE;
    canvas.height = SAMPLE;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return fallbackAccent(seed);

    ctx.drawImage(loaded, 0, 0, SAMPLE, SAMPLE);
    const { data } = ctx.getImageData(0, 0, SAMPLE, SAMPLE);

    // bucket weight, and the summed rgb per bucket so the winner can be
    // averaged back into a real colour instead of a bare hue
    const weights = new Array<number>(BUCKETS).fill(0);
    const sums = Array.from({ length: BUCKETS }, () => [0, 0, 0]);

    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3];
      if (alpha < 200) continue;

      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const [hue, saturation, lightness] = rgbToHsl(r, g, b);

      // near-white and near-black carry no hue, and desaturated pixels are
      // usually the thumbnail's letterboxing
      if (saturation < 0.16) continue;
      if (lightness < 0.08 || lightness > 0.94) continue;

      const bucket = Math.floor(hue / (360 / BUCKETS)) % BUCKETS;
      // mid-lightness pixels are the ones that read as a "cover colour"
      const weight = saturation * (1 - Math.abs(lightness - 0.5) * 1.2);
      weights[bucket] += weight;
      sums[bucket][0] += r * weight;
      sums[bucket][1] += g * weight;
      sums[bucket][2] += b * weight;
    }

    let best = -1;
    let bestWeight = 0;
    for (let i = 0; i < BUCKETS; i += 1) {
      if (weights[i] > bestWeight) {
        bestWeight = weights[i];
        best = i;
      }
    }

    // fewer than ~1% of sampled pixels carrying hue means the cover is
    // monochrome; the seed hue is more alive than a grey
    if (best < 0 || bestWeight < 1.5) return fallbackAccent(seed);

    const [sr, sg, sb] = sums[best].map((v) => v / bestWeight);
    const [hue, saturation, lightness] = rgbToHsl(sr, sg, sb);

    const primary = hslToHex(hue, Math.max(0.42, Math.min(0.78, saturation)), 0.6);
    const secondary = hslToHex(
      hue + 40,
      Math.max(0.44, Math.min(0.8, saturation)),
      Math.min(0.72, lightness + 0.16)
    );

    return {
      primary,
      secondary,
      primaryRgb: hexToRgb(primary),
      secondaryRgb: hexToRgb(secondary),
    };
  } catch {
    return fallbackAccent(seed);
  }
}

export { FALLBACK as FALLBACK_ACCENT };
