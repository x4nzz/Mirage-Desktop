import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

/**
 * The bed behind the app, cross-dissolved.
 *
 * `background-image` is not an animatable property in Chromium, so a cover
 * change used to cut: one record's light replaced another's inside a single
 * frame. Two stacked layers solve it - the incoming image is written to
 * whichever layer is currently invisible, then that layer fades in over
 * 900ms, so the room changes light instead of swapping photographs.
 *
 * Only opacity moves, and only on two full-window surfaces, so the whole
 * effect composites on the GPU.
 */

type Front = "a" | "b";

interface Bed {
  front: Front;
  a: string | null;
  b: string | null;
}

export function ArtBed({ src }: { src?: string }): JSX.Element {
  const [bed, setBed] = useState<Bed>(() => ({
    front: "a",
    a: src ?? null,
    b: null,
  }));
  // the last image written, not the last image rendered: a fade that is still
  // running must not be restarted by a re-render that carries the same cover
  const seen = useRef<string | null>(src ?? null);

  useEffect(() => {
    const next = src ?? null;
    if (next === seen.current) return;
    seen.current = next;

    setBed((prev) => {
      const back: Front = prev.front === "a" ? "b" : "a";
      return back === "a"
        ? { front: "a", a: next, b: prev.b }
        : { front: "b", a: prev.a, b: next };
    });
  }, [src]);

  const layer = (image: string | null): CSSProperties | undefined =>
    image ? { backgroundImage: `url("${image}")` } : undefined;

  return (
    <div className="art-bed" aria-hidden>
      <span
        className={`art-bed-img${bed.front === "a" ? " is-front" : ""}`}
        style={layer(bed.a)}
      />
      <span
        className={`art-bed-img${bed.front === "b" ? " is-front" : ""}`}
        style={layer(bed.b)}
      />
    </div>
  );
}
