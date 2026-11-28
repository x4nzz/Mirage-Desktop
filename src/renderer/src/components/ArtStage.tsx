import { useEffect, useRef, useState } from "react";

/**
 * Two layers, one crossfade.
 *
 * The bed and the cover both need the same behaviour: hold the outgoing
 * image until the incoming one has decoded, fade the old one out underneath
 * it, then drop it. Rendering one element and swapping `src` instead would
 * flash white for a frame on every skip, which is the difference between a
 * player that feels built and one that feels assembled.
 */
interface Layer {
  id: number;
  art: string;
}

function useFadeLayers(art: string, holdMs: number): Layer[] {
  const [layers, setLayers] = useState<Layer[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    if (!art) {
      setLayers([]);
      return;
    }
    const id = ++seq.current;
    setLayers((prev) => {
      const last = prev[prev.length - 1];
      if (last?.art === art) return prev;
      return [...prev.slice(-1), { id, art }];
    });
  }, [art]);

  useEffect(() => {
    if (layers.length < 2) return;
    const timer = window.setTimeout(() => setLayers((prev) => prev.slice(-1)), holdMs);
    return () => window.clearTimeout(timer);
  }, [layers, holdMs]);

  return layers;
}

interface ArtProps {
  art: string;
  title?: string;
  onActivate?: () => void;
}

/**
 * The cover. The drift is the only ambient motion in the app and it lives
 * here on purpose: this is the one screen the user opens to look at
 * something, so it is the one screen that moves on its own.
 */
export function ArtStage({ art, title, onActivate }: ArtProps): JSX.Element {
  const layers = useFadeLayers(art, 1_050);

  return (
    <div
      className={`art-stage${onActivate ? " is-clickable" : ""}`}
      onClick={onActivate}
      role={onActivate ? "button" : undefined}
      tabIndex={onActivate ? 0 : undefined}
      onKeyDown={(event) => {
        if (!onActivate) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onActivate();
        }
      }}
      aria-label={onActivate ? "Show lyrics" : undefined}
    >
      <div className="art-halo" aria-hidden />
      {layers.map((layer, index) => {
        const live = index === layers.length - 1;
        return (
          <div key={layer.id} className={`art-plate${live ? " is-live" : " is-leaving"}`}>
            <img
              className="art-plate-image"
              src={layer.art}
              alt={live ? title || "" : ""}
              draggable={false}
            />
          </div>
        );
      })}
    </div>
  );
}

/** The colour bed behind the overlay, crossfaded the same way. */
export function ArtBackdrop({ art }: { art: string }): JSX.Element {
  const layers = useFadeLayers(art, 900);

  return (
    <div className="art-bed-stack" aria-hidden>
      {layers.map((layer, index) => (
        <div
          key={layer.id}
          className={`art-bed-layer${index === layers.length - 1 ? " is-live" : " is-leaving"}`}
          style={{ backgroundImage: `url("${layer.art}")` }}
        />
      ))}
    </div>
  );
}
