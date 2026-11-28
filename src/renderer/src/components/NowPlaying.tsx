import { useEffect, useState } from "react";
import { engine } from "../lib/engine";
import { cssVars } from "../lib/css";
import { artistLine, formatTime } from "../lib/format";
import { useMirage } from "../lib/useMirage";
import { ArtBackdrop, ArtStage } from "./ArtStage";
import { Lyrics } from "./Lyrics";
import {
  IconChevronDown,
  IconHeart,
  IconLyrics,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconSpark,
} from "./Icons";

type Mode = "cover" | "lyrics";

const SOURCE_LABEL: Record<string, string> = {
  ytmusic: "YouTube Music",
  soundcloud: "SoundCloud",
  local: "Local file",
  spotify: "Spotify",
};

/**
 * The full-screen view. Two modes, one overlay:
 *
 *  cover  - the album art, drifting, on its own colour bed
 *  lyrics - the same bed, no art, type carrying everything
 *
 * Glass belongs to the controls. The content layer has no surface at all -
 * no card, no panel, no slab. Only the buttons float.
 */
export function NowPlaying(): JSX.Element | null {
  const s = useMirage();
  const [mode, setMode] = useState<Mode>("cover");

  const art = s.track ? s.track.artHi || s.track.artUrl : "";

  useEffect(() => {
    if (!s.nowPlayingOpen) return;

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        engine.setNowPlaying(false);
        return;
      }
      if (event.key.toLowerCase() === "l") {
        event.preventDefault();
        setMode((current) => (current === "lyrics" ? "cover" : "lyrics"));
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [s.nowPlayingOpen]);

  useEffect(() => {
    if (!s.nowPlayingOpen) return;
    // opening the view on a track with lyrics usually means the user wants
    // the words, but the cover stays the default until they say otherwise
    setMode("cover");
  }, [s.nowPlayingOpen]);

  if (!s.nowPlayingOpen || !s.track) return null;

  const duration = s.duration || s.track.durationMs;
  const progress = duration > 0 ? Math.min(1, s.position / duration) : 0;
  const liked = engine.isLiked(s.track);
  const sourceLabel = SOURCE_LABEL[s.track.source] || s.track.source;

  return (
    <div
      className={`now-playing mode-${mode} backdrop-${s.config.lyricsBackdrop}`}
      style={cssVars({ "--np-art": art ? `url("${art}")` : "none" })}
    >
      <ArtBackdrop art={art} />
      <div className="np-veil" aria-hidden />

      <header className="np-head">
        <button
          className="np-close"
          type="button"
          title="Close (Esc)"
          onClick={() => engine.setNowPlaying(false)}
        >
          <IconChevronDown size={20} />
        </button>

        <div className="np-head-meta">
          <span className="np-kicker">
            {mode === "lyrics" ? "Lyrics" : "Now playing"}
          </span>
          <span className="np-source">
            {sourceLabel}
            {s.track.album ? ` · ${s.track.album}` : ""}
          </span>
        </div>

        <button
          className={`np-mode${mode === "lyrics" ? " is-on" : ""}`}
          type="button"
          title={mode === "lyrics" ? "Show cover" : "Show lyrics (L)"}
          onClick={() => setMode(mode === "lyrics" ? "cover" : "lyrics")}
        >
          <IconLyrics size={17} />
        </button>
      </header>

      <div className="np-body">
        {mode === "cover" ? (
          <ArtStage
            art={art}
            title={s.track.title}
            onActivate={() => setMode("lyrics")}
          />
        ) : (
          <Lyrics
            lyrics={s.lyrics}
            loading={s.lyricsLoading}
            position={s.position}
            onSeek={(ms) => engine.seek(ms)}
          />
        )}
      </div>

      <footer className="np-foot">
        <div className="np-titles">
          <h1 className="np-title">{s.track.title}</h1>
          <p className="np-artist">{artistLine(s.track.artists)}</p>
        </div>

        <div className="np-progress-row">
          <span className="time">{formatTime(s.position)}</span>
          <input
            className="scrub"
            type="range"
            min={0}
            max={Math.max(1, duration)}
            step={250}
            value={Math.min(s.position, duration || 1)}
            onChange={(event) => engine.seek(Number(event.target.value))}
            style={cssVars({ "--progress": `${progress * 100}%` })}
            aria-label="Seek"
          />
          <span className="time">{formatTime(duration)}</span>
        </div>

        <div className="np-controls">
          <button
            className={`np-button${liked ? " is-on" : ""}`}
            type="button"
            title={liked ? "Remove from library" : "Save to library"}
            onClick={() => engine.toggleLike(s.track!)}
          >
            <IconHeart size={19} filled={liked} />
          </button>

          <button
            className="np-button"
            type="button"
            title="Previous"
            onClick={() => void engine.prev()}
          >
            <IconPrev size={21} />
          </button>

          <button
            className="np-play"
            type="button"
            title={s.playing ? "Pause" : "Play"}
            onClick={() => void engine.toggle()}
          >
            {s.playing ? <IconPause size={24} /> : <IconPlay size={24} />}
          </button>

          <button
            className="np-button"
            type="button"
            title="Next"
            onClick={() => void engine.next()}
          >
            <IconNext size={21} />
          </button>

          <button
            className="np-button"
            type="button"
            title="Open the command palette"
            onClick={() => engine.setPalette(true)}
          >
            <IconSpark size={18} />
          </button>
        </div>
      </footer>
    </div>
  );
}
