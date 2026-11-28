import { useEffect, useMemo, useState } from "react";
import type { Track } from "../../../shared/types";
import { artistLine, formatTime } from "../lib/format";
import { engine } from "../lib/engine";
import { useArtSrc } from "../lib/art";
import { openTrackMenu } from "../lib/menu";

interface CoverProps {
  track: Track | null;
  size?: number;
  className?: string;
  rounded?: number;
  /** stretch to the parent box instead of a fixed square */
  fill?: boolean;
}

/**
 * Cover art with two fallbacks underneath it.
 *
 * 1. the square catalogue cover from the artwork resolver
 * 2. the adapter thumbnail (a 16:9 video still, but real)
 * 3. a gradient derived from the title, so a missing image is still the
 *    track's colour rather than a grey hole
 */
export function Cover({
  track,
  size = 44,
  className = "",
  rounded,
  fill = false,
}: CoverProps): JSX.Element {
  const [step, setStep] = useState(0);

  const sources = useMemo(
    () =>
      [track?.artFull, track?.artHi, track?.artUrl].filter(
        (url): url is string => !!url
      ),
    [track?.artFull, track?.artHi, track?.artUrl]
  );

  useEffect(() => {
    setStep(0);
  }, [track?.id, track?.source]);

  const hue = useMemo(() => {
    const seed = track ? `${track.title}${track.artists[0] || ""}` : "mirage";
    let hash = 0;
    for (let i = 0; i < seed.length; i += 1) {
      hash = (hash * 31 + seed.charCodeAt(i)) % 360;
    }
    return hash;
  }, [track]);

  const src = sources[step];
  // local covers and cached art arrive as `mirage://`, which an image element
  // refuses; the hook turns those into object URLs and passes https through
  const paint = useArtSrc(src);

  return (
    <div
      className={`cover ${className}`}
      style={{
        width: fill ? "100%" : size,
        height: fill ? "100%" : size,
        borderRadius: rounded ?? (fill ? 10 : Math.round(size * 0.14)),
        background: `linear-gradient(142deg, hsl(${hue} 54% 30%), hsl(${(hue + 42) % 360} 46% 14%))`,
      }}
      title={track?.title}
    >
      {paint ? (
        <img
          key={paint}
          src={paint}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setStep((current) => current + 1)}
        />
      ) : track?.title ? (
        <span className="cover-initial">{track.title.slice(0, 1).toUpperCase()}</span>
      ) : null}
    </div>
  );
}

interface TrackLinkProps {
  track: Track;
  onPlay: () => void;
  active?: boolean;
  playing?: boolean;
}

/**
 * The three-column list item from a streaming client's home page: 40px art,
 * a title, a subtitle, and nothing else. No card, no fill, no border. It reads
 * as a line of text that happens to have a picture next to it, which is the
 * whole difference between a music app and a marketing page.
 */
export function TrackLink({ track, onPlay, active, playing }: TrackLinkProps): JSX.Element {
  // Same contract as a row: a track the resolver gave up on stays on the shelf,
  // dimmed, with the reason in the subtitle. A link that still looks live and
  // does nothing on click is the worst of the three options.
  const reason = engine.unavailableReason(track);

  return (
    <button
      type="button"
      className={`link-row${active ? " is-active" : ""}${reason ? " is-unavailable" : ""}`}
      aria-disabled={reason ? true : undefined}
      title={reason || undefined}
      onClick={reason ? undefined : onPlay}
      onContextMenu={(event) => {
        event.preventDefault();
        openTrackMenu(track, event);
      }}
      onMouseEnter={reason ? undefined : () => engine.prefetch(track)}
    >
      <span className="link-art">
        <Cover track={track} size={40} rounded={5} />
        {!reason && (
          <span className="link-art-play">
            {active && playing ? (
              <span className="eq" aria-hidden>
                <i />
                <i />
                <i />
              </span>
            ) : (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d="M8 5.2c0-.9 1-1.4 1.7-.9l9 6.8c.6.5.6 1.3 0 1.8l-9 6.8c-.7.5-1.7 0-1.7-.9V5.2Z" />
              </svg>
            )}
          </span>
        )}
      </span>
      <span className="link-text">
        <span className="link-title">{track.title}</span>
        <span className="link-sub">{reason || artistLine(track.artists)}</span>
      </span>
    </button>
  );
}

interface TrackRowProps {
  track: Track;
  index?: number;
  active?: boolean;
  playing?: boolean;
  onPlay: () => void;
  onLike?: () => void;
  liked?: boolean;
  compact?: boolean;
  /**
   * Hide the heart until the row is hovered or focused.
   *
   * The saved list is every row already saved, so a column of filled hearts
   * is a column that says the same thing ten times. It stays in the DOM and
   * stays reachable by keyboard - it just stops being decoration.
   */
  quietLike?: boolean;
}

export function TrackRow({
  track,
  index,
  active = false,
  playing = false,
  onPlay,
  onLike,
  liked = false,
  compact = false,
  quietLike = false,
}: TrackRowProps): JSX.Element {
  // a track the resolver has given up on stays visible and honest rather than
  // silently vanishing from a playlist the user built
  const reason = engine.unavailableReason(track);

  return (
    <div
      className={`track-row${active ? " is-active" : ""}${compact ? " is-compact" : ""}${
        reason ? " is-unavailable" : ""
      }${quietLike ? " is-quiet-like" : ""}`}
      // one click plays, the way every streaming client does it. The art button
      // below stops propagation so a click on the sleeve is still one play.
      onClick={reason ? undefined : onPlay}
      onContextMenu={(event) => {
        event.preventDefault();
        openTrackMenu(track, event);
      }}
      onMouseEnter={reason ? undefined : () => engine.prefetch(track)}
      role="button"
      tabIndex={reason ? -1 : 0}
      aria-disabled={reason ? true : undefined}
      title={reason || undefined}
      onKeyDown={(event) => {
        if (reason) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onPlay();
        }
      }}
    >
      {index !== undefined && <span className="track-index">{index + 1}</span>}

      <button
        className="track-art-button"
        type="button"
        onClick={
          reason
            ? undefined
            : (event) => {
                event.stopPropagation();
                onPlay();
              }
        }
        title={reason ? "Unavailable" : "Play"}
        disabled={Boolean(reason)}
      >
        <Cover track={track} size={compact ? 38 : 44} />
        {!reason && (
          <span className="track-art-overlay">
            {active && playing ? (
              <span className="eq" aria-hidden>
                <i />
                <i />
                <i />
              </span>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d="M8 5.2c0-.9 1-1.4 1.7-.9l9 6.8c.6.5.6 1.3 0 1.8l-9 6.8c-.7.5-1.7 0-1.7-.9V5.2Z" />
              </svg>
            )}
          </span>
        )}
      </button>

      <div className="track-meta">
        <span className="track-title">{track.title}</span>
        <span className="track-artist">
          {reason ? `Unavailable · ${reason}` : artistLine(track.artists)}
          {!reason && track.album ? ` · ${track.album}` : ""}
        </span>
      </div>

      {track.durationMs > 0 && (
        <span className="track-duration">{formatTime(track.durationMs)}</span>
      )}

      {onLike && (
        <button
          className={`track-like${liked ? " is-liked" : ""}`}
          type="button"
          title={liked ? "Remove from library" : "Save to library"}
          onClick={onLike}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill={liked ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth={1.9}
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M12 19.2s-7.4-4.4-7.4-9.1a4 4 0 0 1 7.4-2.3 4 4 0 0 1 7.4 2.3c0 4.7-7.4 9.1-7.4 9.1Z" />
          </svg>
        </button>
      )}
    </div>
  );
}
