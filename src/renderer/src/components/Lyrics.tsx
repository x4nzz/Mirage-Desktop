import { useEffect, useMemo, useRef } from "react";
import type { LyricsResult } from "../../../shared/types";

interface LyricsProps {
  lyrics: LyricsResult | null;
  loading: boolean;
  position: number;
  onSeek: (ms: number) => void;
}

export function Lyrics({ lyrics, loading, position, onSeek }: LyricsProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const lines = lyrics?.lines ?? [];

  const activeIndex = useMemo(() => {
    if (!lyrics?.synced || lines.length === 0) return -1;
    let index = -1;
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].timeMs <= position + 120) index = i;
      else break;
    }
    return index;
  }, [lyrics?.synced, lines, position]);

  useEffect(() => {
    const container = containerRef.current;
    const node = lineRefs.current[activeIndex];
    if (!container || !node) return;

    const target = node.offsetTop - container.clientHeight / 2 + node.clientHeight / 2;
    container.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
  }, [activeIndex]);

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
    <div className="lyrics" ref={containerRef}>
      <div className="lyrics-inner">
        {lines.map((line, index) => {
          const active = index === activeIndex;
          const past = activeIndex >= 0 && index < activeIndex;
          return (
            <button
              key={`${line.timeMs}:${index}`}
              ref={(node) => {
                lineRefs.current[index] = node;
              }}
              type="button"
              className={`lyric-line${active ? " is-active" : ""}${past ? " is-past" : ""}`}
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
