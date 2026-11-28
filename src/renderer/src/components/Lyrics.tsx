import { useEffect, useMemo, useRef } from "react";
import type { LyricsResult } from "../../../shared/types";

interface LyricsProps {
  lyrics: LyricsResult | null;
  loading: boolean;
  position: number;
  onSeek: (ms: number) => void;
}

/**
 * Synced lyrics, animated the way Apple Music animates them.
 *
 * The rules, in order of how much they matter:
 *
 *   - the active line is the only fully white one, and it is the only one
 *     at full scale. Everything else recedes by distance, not by a class
 *     that flips on and off;
 *   - the recede is opacity *and* blur *and* scale, because opacity alone
 *     reads as a list with a highlighted row rather than as depth;
 *   - the active line fills left to right as the line is sung, so the
 *     display is a clock and not just a marker;
 *   - the scroll is one transform on a track, not a scrollTo per line, so
 *     it springs instead of stuttering when a fast passage goes by.
 */

const LOOKAHEAD = 140;

export function Lyrics({ lyrics, loading, position, onSeek }: LyricsProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const lines = lyrics?.lines ?? [];
  const synced = Boolean(lyrics?.synced);

  const activeIndex = useMemo(() => {
    if (!synced || lines.length === 0) return -1;
    let index = -1;
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].timeMs <= position + LOOKAHEAD) index = i;
      else break;
    }
    return index;
  }, [synced, lines, position]);

  const fill = useMemo(() => {
    if (activeIndex < 0) return 0;
    const start = lines[activeIndex].timeMs;
    const end = lines[activeIndex + 1]?.timeMs ?? start + 4_000;
    const span = Math.max(400, end - start);
    return Math.min(1, Math.max(0, (position - start) / span));
  }, [activeIndex, lines, position]);

  /* one transform per frame-batch, not a scroll per line */
  useEffect(() => {
    const container = containerRef.current;
    const track = trackRef.current;
    const node = lineRefs.current[activeIndex];
    if (!container || !track) return;

    if (!node) {
      track.style.transform = "translate3d(0, 0, 0)";
      return;
    }

    const target = node.offsetTop + node.offsetHeight / 2 - container.clientHeight * 0.4;
    track.style.transform = `translate3d(0, ${-Math.max(0, target)}px, 0)`;
  }, [activeIndex, lines.length]);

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
    <div className={`lyrics${synced ? " is-synced" : ""}`} ref={containerRef}>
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
              style={
                active
                  ? ({ "--fill": `${fill * 100}%` } as React.CSSProperties)
                  : undefined
              }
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
