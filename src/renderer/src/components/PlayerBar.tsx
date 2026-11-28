import { useEffect, useRef } from "react";
import { engine } from "../lib/engine";
import { cssVars } from "../lib/css";
import { artistLine, formatTime } from "../lib/format";
import { useMirage } from "../lib/useMirage";
import { Cover } from "./Track";
import {
  IconHeart,
  IconLyrics,
  IconMute,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconQueue,
  IconRepeat,
  IconRepeatOne,
  IconShuffle,
  IconVolume,
} from "./Icons";

export function PlayerBar(): JSX.Element {
  const s = useMirage();
  const likeRef = useRef<HTMLButtonElement | null>(null);

  const liked = engine.isLiked(s.track);
  const duration = s.duration || s.track?.durationMs || 0;
  const progress = duration > 0 ? Math.min(1, s.position / duration) : 0;

  useEffect(() => {
    if (!likeRef.current) return;
    likeRef.current.classList.toggle("is-liked", liked);
  }, [liked]);

  return (
    <footer className="player">
      <div className="player-left">
        <button
          className="player-cover"
          type="button"
          title="Now playing"
          onClick={() => engine.setNowPlaying(true)}
          disabled={!s.track}
        >
          <Cover track={s.track} size={56} rounded={10} />
        </button>

        <div className="player-meta">
          <span className="player-title">{s.track?.title || "Nothing playing"}</span>
          <span className="player-artist">
            {s.track ? artistLine(s.track.artists) : "Pick a track to start"}
          </span>
        </div>

        <button
          ref={likeRef}
          className="player-icon-button player-like"
          type="button"
          disabled={!s.track}
          title={liked ? "Remove from library" : "Save to library"}
          onClick={() => s.track && engine.toggleLike(s.track)}
        >
          <IconHeart size={16} filled={liked} />
        </button>
      </div>

      <div className="player-center">
        <div className="transport">
          <button
            className={`player-icon-button${s.shuffle ? " is-on" : ""}`}
            type="button"
            title="Shuffle"
            onClick={() => engine.toggleShuffle()}
          >
            <IconShuffle size={16} />
          </button>

          <button
            className="player-icon-button"
            type="button"
            title="Previous"
            onClick={() => void engine.prev()}
            disabled={!s.queue.length}
          >
            <IconPrev size={17} />
          </button>

          <button
            className="play-button"
            type="button"
            title={s.playing ? "Pause" : "Play"}
            onClick={() => void engine.toggle()}
            disabled={s.buffering && !s.track}
          >
            {s.buffering && s.track ? (
              <span className="spinner" aria-label="Loading" />
            ) : s.playing ? (
              <IconPause size={19} />
            ) : (
              <IconPlay size={19} />
            )}
          </button>

          <button
            className="player-icon-button"
            type="button"
            title="Next"
            onClick={() => void engine.next()}
            disabled={!s.queue.length}
          >
            <IconNext size={17} />
          </button>

          <button
            className={`player-icon-button${s.repeat !== "off" ? " is-on" : ""}`}
            type="button"
            title={`Repeat: ${s.repeat}`}
            onClick={() => engine.cycleRepeat()}
          >
            {s.repeat === "one" ? <IconRepeatOne size={16} /> : <IconRepeat size={16} />}
          </button>
        </div>

        <div className="progress-row">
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
            disabled={!s.track}
          />
          <span className="time">{formatTime(duration)}</span>
        </div>
      </div>

      <div className="player-right">
        <button
          className={`player-icon-button${s.nowPlayingOpen ? " is-on" : ""}`}
          type="button"
          title="Lyrics"
          onClick={() => engine.setNowPlaying(!s.nowPlayingOpen)}
        >
          <IconLyrics size={17} />
        </button>

        <button
          className={`player-icon-button${s.config.panel ? " is-on" : ""}`}
          type="button"
          title="Queue"
          onClick={() => engine.setConfig({ panel: !s.config.panel })}
        >
          <IconQueue size={17} />
        </button>

        <button
          className="player-icon-button"
          type="button"
          title={s.config.muted ? "Unmute" : "Mute"}
          onClick={() => engine.toggleMute()}
        >
          {s.config.muted ? <IconMute size={16} /> : <IconVolume size={16} />}
        </button>

        <input
          className="scrub volume"
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={s.config.muted ? 0 : s.config.volume}
          onChange={(event) => engine.setVolume(Number(event.target.value))}
          style={cssVars({
            "--progress": `${(s.config.muted ? 0 : s.config.volume) * 100}%`,
          })}
          aria-label="Volume"
        />
      </div>
    </footer>
  );
}
