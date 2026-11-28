import { useEffect, useState } from "react";
import type { FollowedArtist, SpotifyPlaylist, Track, YtPlaylist } from "../../../shared/types";
import { engine } from "../lib/engine";
import { useMirage } from "../lib/useMirage";
import { TrackRow } from "../components/Track";
import { VirtualList } from "../components/VirtualList";

type Tab = "saved" | "history" | "playlists" | "following";
type Account = "spotify" | "youtube";

/** A pinned row so the account's liked songs sit where YouTube Music puts them. */
const LIKED_ROW: YtPlaylist = { id: "__liked__", title: "Liked Music", count: "", art: "" };

/**
 * Saved and history are the only lists with no upper bound, so they are the
 * only ones windowed. The tab strip and the count stay outside the scroller:
 * a header that scrolls away on a long library is a header you have to hunt
 * for on every visit.
 *
 * Playlists and Following are the account's own library, and there are two
 * accounts. They load when their tab opens rather than at mount, because a
 * signed-out user should never pay for two failed requests every time they
 * visit this page - and the source switch remembers which one you were on, so
 * a Spotify listener never sees a YouTube empty state.
 */
export function Library(): JSX.Element {
  const { liked, recent, track, playing } = useMirage();
  const [tab, setTab] = useState<Tab>("saved");
  const [account, setAccount] = useState<Account>("spotify");

  const [spotifyLists, setSpotifyLists] = useState<SpotifyPlaylist[]>([]);
  const [spotifyArtists, setSpotifyArtists] = useState<string[]>([]);
  const [ytLists, setYtLists] = useState<YtPlaylist[]>([]);
  const [ytArtists, setYtArtists] = useState<FollowedArtist[]>([]);
  const [ytSignedIn, setYtSignedIn] = useState(false);

  const [loading, setLoading] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => {
    if (tab !== "playlists" && tab !== "following") return;
    let cancelled = false;
    setLoading(true);

    const load = async (): Promise<void> => {
      try {
        if (account === "youtube") {
          const state = await window.mirage.ytStatus();
          if (cancelled) return;
          setYtSignedIn(state.signedIn);
          if (!state.signedIn) return;

          if (tab === "playlists") {
            const lists = await window.mirage.ytPlaylists();
            if (!cancelled) setYtLists(lists);
          } else {
            const names = await window.mirage.ytArtists();
            if (!cancelled) setYtArtists(names);
          }
          return;
        }

        if (tab === "playlists") {
          const library = await window.mirage.spotifyLibrary();
          if (!cancelled) setSpotifyLists(library.playlists);
        } else {
          const names = await window.mirage.spotifyArtists();
          if (!cancelled) setSpotifyArtists(names);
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
  }, [tab, account]);

  const rows = tab === "saved" ? liked : recent;

  const openSpotify = async (playlist: SpotifyPlaylist): Promise<void> => {
    setOpening(playlist.id);
    try {
      const tracks: Track[] = await window.mirage.spotifyPlaylist(playlist.id);
      if (tracks.length) await engine.play(tracks[0], tracks);
    } finally {
      setOpening(null);
    }
  };

  const openYt = async (playlist: YtPlaylist): Promise<void> => {
    setOpening(playlist.id);
    try {
      const tracks: Track[] =
        playlist.id === LIKED_ROW.id
          ? await window.mirage.ytLiked()
          : await window.mirage.ytPlaylist(playlist.id);
      if (tracks.length) await engine.play(tracks[0], tracks);
    } finally {
      setOpening(null);
    }
  };

  const showsAccount = tab === "playlists" || tab === "following";
  const listCount = account === "youtube" ? ytLists.length : spotifyLists.length;
  const followCount = account === "youtube" ? ytArtists.length : spotifyArtists.length;

  const head = !showsAccount
    ? `${liked.length} saved · ${recent.length} played`
    : tab === "playlists"
      ? `${listCount} playlists`
      : `${followCount} artists`;

  const emptyAccount =
    account === "youtube"
      ? ytSignedIn
        ? tab === "playlists"
          ? "No playlists on this account yet."
          : "Nothing followed yet."
        : "Sign in to YouTube in Settings and your library lands here."
      : tab === "playlists"
        ? "No playlists. Connect Spotify in Settings and they land here."
        : "Nothing followed yet. Connect Spotify in Settings to bring that list in.";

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

        {showsAccount ? (
          <div className="source-switch" role="tablist" aria-label="Account">
            {(
              [
                ["spotify", "Spotify"],
                ["youtube", "YouTube"],
              ] as [Account, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                className={`source-option${account === id ? " is-active" : ""}`}
                type="button"
                role="tab"
                aria-selected={account === id}
                onClick={() => setAccount(id)}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {tab === "playlists" ? (
        loading ? (
          <div className="notice">Reading your library…</div>
        ) : account === "youtube" ? (
          !ytSignedIn ? (
            <div className="notice">{emptyAccount}</div>
          ) : ytLists.length === 0 ? (
            <div className="playlist-list">
              <PlaylistButton
                playlist={LIKED_ROW}
                pinned
                opening={opening}
                onOpen={openYt}
              />
              <div className="notice">{emptyAccount}</div>
            </div>
          ) : (
            <div className="playlist-list">
              <PlaylistButton playlist={LIKED_ROW} pinned opening={opening} onOpen={openYt} />
              {ytLists.map((playlist) => (
                <PlaylistButton
                  key={playlist.id}
                  playlist={playlist}
                  opening={opening}
                  onOpen={openYt}
                />
              ))}
            </div>
          )
        ) : spotifyLists.length === 0 ? (
          <div className="notice">{emptyAccount}</div>
        ) : (
          <div className="playlist-list">
            {spotifyLists.map((playlist) => (
              <button
                key={playlist.id}
                type="button"
                className="playlist-row"
                disabled={opening === playlist.id}
                onClick={() => void openSpotify(playlist)}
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
        ) : account === "youtube" ? (
          ytArtists.length === 0 ? (
            <div className="notice">{emptyAccount}</div>
          ) : (
            <div className="follow-grid">
              {ytArtists.map((artist) => (
                <button
                  key={artist.name}
                  type="button"
                  className="follow-chip"
                  onClick={() => void engine.openArtist(artist.name)}
                >
                  {artist.name}
                </button>
              ))}
            </div>
          )
        ) : spotifyArtists.length === 0 ? (
          <div className="notice">{emptyAccount}</div>
        ) : (
          <div className="follow-grid">
            {spotifyArtists.map((name) => (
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

function PlaylistButton({
  playlist,
  pinned,
  opening,
  onOpen,
}: {
  playlist: YtPlaylist;
  pinned?: boolean;
  opening: string | null;
  onOpen: (playlist: YtPlaylist) => Promise<void>;
}): JSX.Element {
  return (
    <button
      type="button"
      className={`playlist-row${pinned ? " is-pinned" : ""}`}
      disabled={opening === playlist.id}
      onClick={() => void onOpen(playlist)}
    >
      <span className="playlist-art">
        {playlist.art ? <img src={playlist.art} alt="" loading="lazy" /> : <span className="playlist-art-blank" />}
      </span>
      <span className="playlist-text">
        <span className="playlist-name">{playlist.title}</span>
        <span className="playlist-meta">
          {opening === playlist.id
            ? "Loading…"
            : playlist.count || (pinned ? "Liked songs" : "Playlist")}
        </span>
      </span>
    </button>
  );
}
