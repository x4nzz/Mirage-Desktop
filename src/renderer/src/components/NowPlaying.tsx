import { useEffect } from "react";
import { engine } from "../lib/engine";
import { useArtSrc } from "../lib/art";
import { cssVars } from "../lib/css";
import { artistLine, formatTime } from "../lib/format";
import { useMirage } from "../lib/useMirage";
import { ArtBackdrop } from "./ArtStage";
import { Lyrics } from "./Lyrics";
import {
  IconChevronDown,
  IconHeart,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconRepeat,
  IconRepeatOne,
  IconShuffle,
} from "./Icons";

const SOURCE_LABEL: Record<string, string> = {
  ytmusic: "YouTube Music",
  soundcloud: "SoundCloud",
  local: "Local file",
  spotify: "Spotify",
};

/**
 * The full-screen view.
 *
 * Art on the left, lyrics on the right, transport under the art - the shape
 * every serious client settled on, because it puts the two things you look at
 * side by side instead of stacking them and leaving a dead half-screen.
 *
 * Glass belongs to the controls. The content layer has no surface at all.
 */
export function NowPlaying(): JSX.Element | null {
  const s = useMirage();
  // Called before the early return: hooks cannot sit behind a conditional, and
  // this one owns the object-URL fetch for local covers.
  const art = useArtSrc(s.track?.artHi || s.track?.artFull || s.track?.artUrl);

  useEffect(() => {
    if (!s.nowPlayingOpen) return;

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        engine.setNowPlaying(false);
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [s.nowPlayingOpen]);

  if (!s.nowPlayingOpen || !s.track) return null;

  const duration = s.duration || s.track.durationMs;
  const progress = duration > 0 ? Math.min(1, s.position / duration) : 0;
  const liked = engine.isLiked(s.track);
  const remaining = Math.max(0, duration - s.position);
  const sourceLabel = SOURCE_LABEL[s.track.source] || s.track.source;

  return (
    <div
      className={`now-playing backdrop-${s.config.lyricsBackdrop}`}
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
          <IconChevronDown size={18} />
        </button>

        <span className="np-kicker">
          {sourceLabel}
          {s.track.album ? ` · ${s.track.album}` : ""}
        </span>

        <span className="np-head-spacer" aria-hidden />
      </header>

      <div className="np-stage">
        <section className="np-left">
          <div className="np-art">
            {art ? (
              <img src={art} alt="" draggable={false} />
            ) : (
              <div className="np-art-blank" aria-hidden />
            )}
          </div>

          <div className="np-scrub-row">
            <span className="np-time">{formatTime(s.position)}</span>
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
            <span className="np-time">-{formatTime(remaining)}</span>
          </div>

          <div className="np-controls">
            <button
              className={`np-button${s.shuffle ? " is-on" : ""}`}
              type="button"
              title="Shuffle"
              onClick={() => engine.toggleShuffle()}
            >
              <IconShuffle size={19} />
            </button>

            <button
              className="np-button"
              type="button"
              title="Previous"
              onClick={() => void engine.prev()}
            >
              <IconPrev size={22} />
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
              <IconNext size={22} />
            </button>

            <button
              className={`np-button${s.repeat !== "off" ? " is-on" : ""}`}
              type="button"
              title={`Repeat: ${s.repeat}`}
              onClick={() => engine.cycleRepeat()}
            >
              {s.repeat === "one" ? <IconRepeatOne size={19} /> : <IconRepeat size={19} />}
            </button>
          </div>

          <div className="np-under">
            <button
              className={`np-chip${liked ? " is-on" : ""}`}
              type="button"
              title={liked ? "Remove from library" : "Save to library"}
              onClick={() => engine.toggleLike(s.track!)}
            >
              <IconHeart size={15} filled={liked} />
              {liked ? "Saved" : "Save"}
            </button>
          </div>
        </section>

        <section className="np-right">
          <div className="np-info">
            <h1 className="np-title">{s.track.title}</h1>
            <p className="np-artist">{artistLine(s.track.artists)}</p>
            {s.track.album ? <p className="np-album">{s.track.album}</p> : null}
          </div>

          <Lyrics
            lyrics={s.lyrics}
            loading={s.lyricsLoading}
            position={s.position}
            onSeek={(ms) => engine.seek(ms)}
          />
        </section>
      </div>
    </div>
  );
}
