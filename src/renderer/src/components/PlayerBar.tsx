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

/**
 * The bar.
 *
 * Apple Music's player is three columns and almost no chrome: the transport
 * is glyphs at 55% white that go to full on hover, the scrubber is a 3px
 * line that thickens rather than a widget, and the only filled shape in the
 * whole bar is the play button. Everything here is that, sized for a desktop
 * window instead of a phone.
 */
export function PlayerBar(): JSX.Element {
  const s = useMirage();

  const liked = engine.isLiked(s.track);
  const duration = s.duration || s.track?.durationMs || 0;
  const progress = duration > 0 ? Math.min(1, s.position / duration) : 0;
  const volume = s.config.muted ? 0 : s.config.volume;

  return (
    <footer className="pbar">
      <div className="pbar-left">
        <button
          className="pbar-cover"
          type="button"
          title="Now playing"
          onClick={() => engine.setNowPlaying(true)}
          disabled={!s.track}
        >
          <Cover track={s.track} size={54} rounded={7} />
        </button>

        <div className="pbar-meta">
          <span className="pbar-title">{s.track?.title || "Nothing playing"}</span>
          <span className="pbar-artist">
            {s.track ? artistLine(s.track.artists) : "Pick a track to start"}
          </span>
        </div>

        <button
          className={`pbar-btn pbar-like${liked ? " is-on" : ""}`}
          type="button"
          disabled={!s.track}
          title={liked ? "Remove from library" : "Save to library"}
          onClick={() => s.track && engine.toggleLike(s.track)}
        >
          <IconHeart size={15} filled={liked} />
        </button>
      </div>

      <div className="pbar-center">
        <div className="pbar-transport">
          <button
            className={`pbar-btn${s.shuffle ? " is-on" : ""}`}
            type="button"
            title="Shuffle"
            onClick={() => engine.toggleShuffle()}
          >
            <IconShuffle size={15} />
          </button>

          <button
            className="pbar-btn"
            type="button"
            title="Previous"
            onClick={() => void engine.prev()}
            disabled={!s.queue.length}
          >
            <IconPrev size={16} />
          </button>

          <button
            className="pbar-play"
            type="button"
            title={s.playing ? "Pause" : "Play"}
            onClick={() => void engine.toggle()}
            disabled={s.buffering && !s.track}
          >
            {s.buffering && s.track ? (
              <span className="spinner spinner-dark" aria-label="Loading" />
            ) : s.playing ? (
              <IconPause size={15} />
            ) : (
              <IconPlay size={15} />
            )}
          </button>

          <button
            className="pbar-btn"
            type="button"
            title="Next"
            onClick={() => void engine.next()}
            disabled={!s.queue.length}
          >
            <IconNext size={16} />
          </button>

          <button
            className={`pbar-btn${s.repeat !== "off" ? " is-on" : ""}`}
            type="button"
            title={`Repeat: ${s.repeat}`}
            onClick={() => engine.cycleRepeat()}
          >
            {s.repeat === "one" ? <IconRepeatOne size={15} /> : <IconRepeat size={15} />}
          </button>
        </div>

        <div className="pbar-progress">
          <span className="pbar-time">{formatTime(s.position)}</span>
          <input
            className="pbar-scrub"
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
          <span className="pbar-time">{formatTime(duration)}</span>
        </div>
      </div>

      <div className="pbar-right">
        <button
          className={`pbar-btn${s.nowPlayingOpen ? " is-on" : ""}`}
          type="button"
          title="Lyrics"
          onClick={() => engine.setNowPlaying(!s.nowPlayingOpen)}
        >
          <IconLyrics size={16} />
        </button>

        <button
          className={`pbar-btn${s.config.panel ? " is-on" : ""}`}
          type="button"
          title="Queue"
          onClick={() => engine.setConfig({ panel: !s.config.panel })}
        >
          <IconQueue size={16} />
        </button>

        <div className="pbar-volume">
          <button
            className="pbar-btn"
            type="button"
            title={s.config.muted ? "Unmute" : "Mute"}
            onClick={() => engine.toggleMute()}
          >
            {s.config.muted ? <IconMute size={15} /> : <IconVolume size={15} />}
          </button>
          <input
            className="pbar-scrub pbar-volume-slider"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(event) => engine.setVolume(Number(event.target.value))}
            style={cssVars({ "--progress": `${volume * 100}%` })}
            aria-label="Volume"          />
        </div>
      </div>
    </footer>
  );
}
