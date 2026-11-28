import { useEffect, useMemo, useRef, useState } from "react";
import type { LyricsResult } from "../../../shared/types";
import { engine } from "../lib/engine";

interface LyricsProps {
  lyrics: LyricsResult | null;
  loading: boolean;
  position: number;
  onSeek: (ms: number) => void;
}

/**
 * Synced lyrics.
 *
 * The clock is the whole feature, so it does not come from React state.
 * `position` in the store is written on `timeupdate`, which fires about four
 * times a second; driving a karaoke sweep from it means every line arrives up
 * to 250 ms late and the fill moves in visible steps. So this component runs
 * its own animation frame and reads the active deck's `currentTime` directly,
 * which is the same number the audio hardware is using.
 *
 * Everything else follows from that:
 *
 *   - the active line is found by binary search against the LRC timestamps,
 *     once per frame, and only *stored* when it changes, so React re-renders
 *     on line boundaries and never in between;
 *   - the karaoke fill is written straight onto the active node as a CSS
 *     variable, bypassing React entirely, so it is smooth at 60 fps;
 *   - the scroll is a lerp toward the active line's offset, not a class flip
 *     with a 620 ms transition, so a fast passage glides instead of stuttering
 *     and the line you are reading never jumps out from under you.
 *
 * Timestamps in an LRC file mark when a line *starts*, and a singer's first
 * syllable lands a few tens of milliseconds after that. `LEAD_MS` compensates
 * for the sum of that and human reaction time; it is small on purpose. The
 * previous build used 140 ms plus a 4 Hz clock, which is why lines appeared to
 * run ahead of the vocal.
 */

/** How far ahead of the timestamp a line lights up. */
const LEAD_MS = 45;

/** Scroll easing per frame at 60 fps. Lower is heavier. */
const SCROLL_EASE = 0.16;

/** Where the active line sits vertically in the column, 0 = top. */
const ANCHOR = 0.38;

export function Lyrics({ lyrics, loading, position, onSeek }: LyricsProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const scrollRef = useRef(0);
  const activeRef = useRef(-1);

  const lines = useMemo(() => lyrics?.lines ?? [], [lyrics]);
  const synced = Boolean(lyrics?.synced);

  const [activeIndex, setActiveIndex] = useState(-1);

  /** timestamps only, so the search does not walk objects */
  const times = useMemo(() => lines.map((line) => line.timeMs), [lines]);

  /* reset the column when the track changes */
  useEffect(() => {
    scrollRef.current = 0;
    activeRef.current = -1;
    setActiveIndex(-1);
    if (trackRef.current) trackRef.current.style.transform = "translate3d(0, 0, 0)";
  }, [lyrics]);

  useEffect(() => {
    if (!synced || times.length === 0) return;

    let frame = 0;
    let previous = -1;

    const tick = (): void => {
      frame = requestAnimationFrame(tick);

      const container = containerRef.current;
      const track = trackRef.current;
      if (!container || !track) return;

      const now = engine.clock() + LEAD_MS;

      // binary search for the last line at or before `now`
      let low = 0;
      let high = times.length - 1;
      let found = -1;
      while (low <= high) {
        const mid = (low + high) >> 1;
        if (times[mid] <= now) {
          found = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }

      if (found !== previous) {
        previous = found;
        if (activeRef.current !== found) {
          activeRef.current = found;
          setActiveIndex(found);
        }
      }

      /* karaoke fill, straight onto the node */
      const node = lineRefs.current[found];
      if (node) {
        const start = times[found];
        const end = times[found + 1] ?? start + 4_000;
        const span = Math.max(300, end - start);
        const progress = Math.min(1, Math.max(0, (now - LEAD_MS - start) / span));
        node.style.setProperty("--fill", `${progress * 100}%`);
      }

      /* eased scroll toward the anchor */
      const target = node
        ? Math.max(0, node.offsetTop + node.offsetHeight / 2 - container.clientHeight * ANCHOR)
        : 0;

      const current = scrollRef.current;
      const delta = target - current;
      const next = Math.abs(delta) < 0.4 ? target : current + delta * SCROLL_EASE;
      scrollRef.current = next;
      track.style.transform = `translate3d(0, ${-next}px, 0)`;
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [synced, times]);

  /* a plain-text sheet has no clock; park the column at the top */
  useEffect(() => {
    if (synced) return;
    scrollRef.current = 0;
    if (trackRef.current) trackRef.current.style.transform = "translate3d(0, 0, 0)";
  }, [synced, lyrics]);

  if (loading) {
    return (
      <div className="lyrics lyrics-status">
        <span className="spinner" />
        <p>Looking for lyrics</p>
      </div>
    );
  }

  if (!lyrics || lines.length === 0) {
    return (
      <div className="lyrics lyrics-status">
        <p className="lyrics-empty-title">No lyrics for this one</p>
        <p className="lyrics-empty-body">
          LRCLIB, NetEase and Kugou all came back empty. The audio still plays;
          the view just stays quiet.
        </p>
      </div>
    );
  }

  return (
    <div
      className={`lyrics${synced ? " is-synced is-live" : ""}`}
      ref={containerRef}
      data-position={Math.round(position)}
    >
      <div className="lyrics-track" ref={trackRef}>
        <div className="lyrics-lead" />

        {lines.map((line, index) => {
          const active = index === activeIndex;
          const distance = activeIndex < 0 ? 3 : Math.abs(index - activeIndex);
          return (
            <button
              key={`${line.timeMs}:${index}`}
              ref={(node) => {
                lineRefs.current[index] = node;
              }}
              type="button"
              className={`lyric-line${active ? " is-active" : ""}`}
              data-distance={Math.min(distance, 4)}
              onClick={() => onSeek(line.timeMs)}
              tabIndex={active ? 0 : -1}
            >
              {line.text || "\u00A0"}
            </button>
          );
        })}

        <div className="lyrics-tail" />

        <p className="lyrics-credit">
          {lyrics.synced
            ? `Synced by ${lyrics.source || "LRCLIB"}`
            : `Plain text from ${lyrics.source || "LRCLIB"} - timing is approximate`}
        </p>
      </div>
    </div>
  );
}
