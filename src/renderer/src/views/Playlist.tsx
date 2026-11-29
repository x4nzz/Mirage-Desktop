import { useState } from "react";
import type { Track } from "../../../shared/types";
import { engine } from "../lib/engine";
import { useMirage } from "../lib/useMirage";
import { TrackRow } from "../components/Track";
import { VirtualList } from "../components/VirtualList";
import { StickyHead, useHeroCollapse } from "../components/StickyHead";
import { formatTotal } from "../lib/format";

/**
 * A playlist page.
 *
 * The row in Library says "playlist", so clicking it has to open one. The
 * cover is the only elevation on the page - no card, no fill, no border -
 * and the track list sits on the ground underneath it the way it does on an
 * artist page.
 *
 * The header draws from what Library already knew before the fetch started,
 * so the page paints on the click instead of after a round trip.
 */

const SOURCE_LABEL: Record<string, string> = {
  youtube: "YouTube Music",
  soundcloud: "SoundCloud",
  spotify: "Spotify",
  local: "Local files",
};

export function Playlist(): JSX.Element {
  const s = useMirage();
  const [artFailed, setArtFailed] = useState(false);
  const { sentinel, collapsed } = useHeroCollapse();

  const header = s.playlist;
  const tracks = s.playlistTracks;
  const art = header?.art ?? null;

  const totalMs = tracks.reduce((sum, track) => sum + (track.durationMs || 0), 0);
  const playable = tracks.filter((track) => !engine.isUnavailable(track));

  const playAll = (): void => {
    const first = playable[0];
    if (first) void engine.play(first, tracks);
  };

  const shuffleAll = (): void => {
    if (!playable.length) return;
    if (!s.shuffle) engine.toggleShuffle();
    void engine.play(playable[Math.floor(Math.random() * playable.length)], tracks);
  };

  const meta = [
    tracks.length ? `${tracks.length} ${tracks.length === 1 ? "track" : "tracks"}` : "",
    totalMs > 0 ? formatTotal(totalMs) : "",
    header ? SOURCE_LABEL[header.source] ?? "" : "",
  ].filter(Boolean);

  return (
    <div className="view playlist">
      <button className="back-link" type="button" onClick={() => engine.setView("library")}>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden
        >
          <path d="M14.5 5 8 12l6.5 7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Library
      </button>

      <header className="pl-hero">
        <div className="pl-cover">
          {art && !artFailed ? (
            <img src={art} alt="" draggable={false} onError={() => setArtFailed(true)} />
          ) : (
            <span className="pl-cover-blank" aria-hidden />
          )}
        </div>

        <div className="pl-head">
          <p className="pl-kicker">Playlist</p>
          <h1 className="pl-title">{header?.title || "Playlist"}</h1>
          {meta.length > 0 && <p className="pl-meta">{meta.join(" · ")}</p>}
        </div>
      </header>

      <div className="hero-sentinel" ref={sentinel} aria-hidden />

      <StickyHead on={collapsed} title={header?.title || "Playlist"}>
        <button
          className="pill pill-solid"
          type="button"
          onClick={playAll}
          disabled={!playable.length}
          tabIndex={collapsed ? 0 : -1}
        >
          Play
        </button>
        <button
          className="pill"
          type="button"
          onClick={shuffleAll}
          disabled={!playable.length}
          tabIndex={collapsed ? 0 : -1}
        >
          Shuffle
        </button>
      </StickyHead>

      <div className="pl-actions">
        <button
          className="pill pill-solid"
          type="button"
          onClick={playAll}
          disabled={!playable.length}
        >
          Play
        </button>
        <button className="pill" type="button" onClick={shuffleAll} disabled={!playable.length}>
          Shuffle
        </button>
      </div>

      {s.playlistLoading ? (
        <div className="list-skeleton" aria-hidden>
          {Array.from({ length: 7 }, (_, index) => (
            <span className="skeleton-row" key={index} />
          ))}
        </div>
      ) : s.playlistError ? (
        <div className="notice notice-error notice-inline">
          <span>{s.playlistError}</span>
          <button
            className="notice-action"
            type="button"
            onClick={() => void engine.refreshPlaylist()}
          >
            Try again
          </button>
        </div>
      ) : tracks.length === 0 ? (
        <p className="field-hint">Nothing in this playlist.</p>
      ) : (
        <VirtualList
          className="pl-list"
          items={tracks}
          rowHeight={61}
          keyOf={(track) => `${track.source}:${track.id}`}
          renderRow={(track, index) => (
            <TrackRow
              track={track}
              index={index}
              active={s.track?.source === track.source && s.track?.id === track.id}
              playing={s.playing}
              liked={engine.isLiked(track)}
              onPlay={() => void engine.play(track, tracks)}
              onLike={() => engine.toggleLike(track)}
            />
          )}
        />
      )}
    </div>
  );
}
