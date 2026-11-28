import { useEffect, useState } from "react";
import type { SpotifyPlaylist, Track } from "../../../shared/types";
import { engine } from "../lib/engine";
import { useMirage } from "../lib/useMirage";
import { TrackRow } from "../components/Track";
import { VirtualList } from "../components/VirtualList";

type Tab = "saved" | "history" | "playlists" | "following";

/**
 * Saved and history are the only lists with no upper bound, so they are the
 * only ones windowed. The tab strip and the count stay outside the scroller:
 * a header that scrolls away on a long library is a header you have to hunt
 * for on every visit.
 *
 * Playlists and Following are the account's own library. They load when their
 * tab opens rather than at mount, because a signed-out user should never pay
 * for two failed requests every time they visit this page.
 */
export function Library(): JSX.Element {
  const { liked, recent, track, playing } = useMirage();
  const [tab, setTab] = useState<Tab>("saved");
  const [playlists, setPlaylists] = useState<SpotifyPlaylist[]>([]);
  const [artists, setArtists] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => {
    if (tab !== "playlists" && tab !== "following") return;
    let cancelled = false;
    setLoading(true);

    const load = async (): Promise<void> => {
      try {
        if (tab === "playlists") {
          const library = await window.mirage.spotifyLibrary();
          if (!cancelled) setPlaylists(library.playlists);
        } else {
          const names = await window.mirage.spotifyArtists();
          if (!cancelled) setArtists(names);
        }
      } catch {
        // a signed-out account simply has nothing to show
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [tab]);

  const rows = tab === "saved" ? liked : recent;

  const openPlaylist = async (playlist: SpotifyPlaylist): Promise<void> => {
    setOpening(playlist.id);
    try {
      const tracks: Track[] = await window.mirage.spotifyPlaylist(playlist.id);
      if (tracks.length) await engine.play(tracks[0], tracks);
    } finally {
      setOpening(null);
    }
  };

  const head =
    tab === "playlists"
      ? `${playlists.length} playlists`
      : tab === "following"
        ? `${artists.length} artists`
        : `${liked.length} saved · ${recent.length} played`;

  return (
    <div className="view library">
      <header className="view-head">
        <h1 className="view-title">Library</h1>
        <p className="view-sub">{head}</p>
      </header>

      <div className="tabs">
        {(
          [
            ["saved", "Saved"],
            ["history", "History"],
            ["playlists", "Playlists"],
            ["following", "Following"],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            className={`tab${tab === id ? " is-active" : ""}`}
            type="button"
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "playlists" ? (
        loading ? (
          <div className="notice">Reading your Spotify library…</div>
        ) : playlists.length === 0 ? (
          <div className="notice">
            No playlists. Connect Spotify in Settings and they land here.
          </div>
        ) : (
          <div className="playlist-list">
            {playlists.map((playlist) => (
              <button
                key={playlist.id}
                type="button"
                className="playlist-row"
                disabled={opening === playlist.id}
                onClick={() => void openPlaylist(playlist)}
              >
                <span className="playlist-art">
                  {playlist.artUrl ? <img src={playlist.artUrl} alt="" loading="lazy" /> : null}
                </span>
                <span className="playlist-text">
                  <span className="playlist-name">{playlist.name}</span>
                  <span className="playlist-meta">
                    {opening === playlist.id
                      ? "Loading…"
                      : `${playlist.trackCount} ${playlist.trackCount === 1 ? "track" : "tracks"}`}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )
      ) : tab === "following" ? (
        loading ? (
          <div className="notice">Reading the artists you follow…</div>
        ) : artists.length === 0 ? (
          <div className="notice">
            Nothing followed yet. Connect Spotify in Settings to bring that list in.
          </div>
        ) : (
          <div className="follow-grid">
            {artists.map((name) => (
              <button
                key={name}
                type="button"
                className="follow-chip"
                onClick={() => void engine.openArtist(name)}
              >
                {name}
              </button>
            ))}
          </div>
        )
      ) : rows.length === 0 ? (
        <div className="notice">
          {tab === "saved"
            ? "Nothing saved yet. Hit the heart on any track."
            : "Nothing played yet. Search and press play."}
        </div>
      ) : (
        <VirtualList
          className="library-list"
          items={rows}
          rowHeight={61}
          keyOf={(item, index) => `${item.source}:${item.id}:${index}`}
          renderRow={(item, index) => (
            <TrackRow
              track={item}
              index={index}
              active={track?.id === item.id && track?.source === item.source}
              playing={playing}
              liked={engine.isLiked(item)}
              onPlay={() => void engine.play(item, rows)}
              onLike={() => engine.toggleLike(item)}
            />
          )}
        />
      )}
    </div>
  );
}
