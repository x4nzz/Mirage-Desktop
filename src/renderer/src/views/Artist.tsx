import { useEffect, useState } from "react";
import type { Track } from "../../../shared/types";
import { engine } from "../lib/engine";
import { useMirage } from "../lib/useMirage";
import { TrackRow } from "../components/Track";
import { ScrollRow } from "../components/ScrollRow";
import { StickyHead, useHeroCollapse } from "../components/StickyHead";

/**
 * An artist page, built the way Apple Music builds one: the person first.
 *
 * A portrait, the name at display scale over a scrim, one action, then the
 * work. No card, no border, no chip row - the photograph is the entire
 * elevation, and everything below it is text on the ground.
 *
 * The portrait comes from a catalogue that indexes people rather than
 * recordings, because every track search returns covers and a square cover
 * blown up to a hero is what makes an artist page look like a playlist.
 */

function fans(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M monthly listeners`;
  if (count >= 1_000) return `${Math.round(count / 1_000)}K monthly listeners`;
  return count > 0 ? `${count} listeners` : "";
}

export function Artist(): JSX.Element {
  const s = useMirage();
  const [photoFailed, setPhotoFailed] = useState(false);
  const { sentinel, collapsed } = useHeroCollapse();

  useEffect(() => {
    setPhotoFailed(false);
  }, [s.artistProfile?.photo]);

  const profile = s.artistProfile;
  const tracks = s.artistTracks;
  const albums = profile?.albums ?? [];
  const name = profile?.name || s.artistName;

  const playAll = (): void => {
    const first = tracks.find((track) => !engine.isUnavailable(track));
    if (first) void engine.play(first, tracks);
  };

  const shuffleAll = (): void => {
    const playable = tracks.filter((track) => !engine.isUnavailable(track));
    if (!playable.length) return;
    if (!s.shuffle) engine.toggleShuffle();
    const pick = playable[Math.floor(Math.random() * playable.length)];
    void engine.play(pick, playable);
  };

  const openAlbum = (title: string, artist: string): void => {
    engine.setView("search");
    engine.setQuery(`${artist} ${title}`);
    void engine.search(`${artist} ${title}`);
  };

  return (
    <div className="view artist">
      <button className="back-link" type="button" onClick={() => engine.setView("search")}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M14.5 5 8 12l6.5 7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Back
      </button>

      <header className="artist-hero">
        <div className="artist-portrait">
          {profile?.photo && !photoFailed ? (
            <img
              src={profile.photo}
              alt=""
              draggable={false}
              onError={() => setPhotoFailed(true)}
            />
          ) : (
            <span className="artist-portrait-initial">{name.slice(0, 1).toUpperCase()}</span>
          )}
          <span className="artist-portrait-scrim" aria-hidden />
        </div>

        <div className="artist-head">
          <p className="artist-kicker">Artist</p>
          <h1 className="artist-name">{name || "Unknown artist"}</h1>
          {profile && profile.fans > 0 && (
            <p className="artist-meta">{fans(profile.fans)}</p>
          )}
        </div>
      </header>

      <div className="hero-sentinel" ref={sentinel} aria-hidden />

      <StickyHead on={collapsed} title={name || "Unknown artist"}>
        <button
          className="pill pill-solid"
          type="button"
          onClick={playAll}
          disabled={!tracks.length}
          tabIndex={collapsed ? 0 : -1}
        >
          Play
        </button>
        <button
          className="pill"
          type="button"
          onClick={shuffleAll}
          disabled={!tracks.length}
          tabIndex={collapsed ? 0 : -1}
        >
          Shuffle
        </button>
      </StickyHead>

      <div className="artist-actions">
        <button
          className="pill pill-solid"
          type="button"
          onClick={playAll}
          disabled={!tracks.length}
        >
          Play
        </button>
        <button className="pill" type="button" onClick={shuffleAll} disabled={!tracks.length}>
          Shuffle
        </button>
      </div>

      {albums.length > 0 && (
        <section className="artist-section">
          <h2 className="section-title">Albums</h2>
          <ScrollRow label="Albums" className="album-row">
            {albums.map((album) => (
              <button
                key={`${album.title}:${album.year ?? 0}`}
                className="album-card"
                type="button"
                onClick={() => openAlbum(album.title, name)}
              >
                <span className="album-art">
                  <img src={album.art} alt="" loading="lazy" draggable={false} />
                </span>
                <span className="album-title">{album.title}</span>
                <span className="album-meta">
                  {[album.year, album.kind !== "album" ? album.kind : ""]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            ))}
          </ScrollRow>
        </section>
      )}

      <section className="artist-section">
        <h2 className="section-title">Songs</h2>

        {s.artistLoading ? (
          <div className="list-skeleton" aria-hidden>
            {Array.from({ length: 6 }, (_, index) => (
              <span className="skeleton-row" key={index} />
            ))}
          </div>
        ) : tracks.length === 0 ? (
          <p className="field-hint">Nothing playable for this artist on the selected source.</p>
        ) : (
          <div className="list">
            {tracks.map((track: Track, index: number) => (
              <TrackRow
                key={`${track.source}:${track.id}`}
                track={track}
                index={index}
                active={s.track?.source === track.source && s.track?.id === track.id}
                playing={s.playing}
                liked={engine.isLiked(track)}
                onPlay={() => void engine.play(track, tracks)}
                onLike={() => engine.toggleLike(track)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
