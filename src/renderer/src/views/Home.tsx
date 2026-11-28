import { engine } from "../lib/engine";
import { useMirage } from "../lib/useMirage";
import { artistLine } from "../lib/format";
import { Cover, TrackLink } from "../components/Track";
import { IconPlay } from "../components/Icons";
import type { Track } from "../../../shared/types";

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return "Still up";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** A row of three columns, filled left to right, like a playlist page. */
function LinkGrid({
  tracks,
  limit = 9,
  queue,
}: {
  tracks: Track[];
  limit?: number;
  queue: Track[];
}): JSX.Element {
  const s = useMirage();
  const slice = tracks.slice(0, limit);

  return (
    <div className="link-grid">
      {slice.map((track) => (
        <TrackLink
          key={`${track.source}:${track.id}`}
          track={track}
          active={s.track?.id === track.id && s.track?.source === track.source}
          playing={s.playing}
          onPlay={() => void engine.play(track, queue)}
        />
      ))}
    </div>
  );
}

function Shelf({
  title,
  onMore,
  moreLabel = "See all",
  children,
}: {
  title: string;
  onMore?: () => void;
  moreLabel?: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <section className="shelf">
      <div className="shelf-head">
        <h2 className="shelf-title">{title}</h2>
        {onMore ? (
          <button className="shelf-more" type="button" onClick={onMore}>
            {moreLabel}
          </button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function Home(): JSX.Element {
  const s = useMirage();
  const { recent, liked, track, playing, results, query } = s;

  const resume = track || recent[0] || null;

  // "Quick picks" that repeat "Recently played" are noise. While searching it
  // shows the results; otherwise it falls to saved tracks, then to whatever
  // has not been played yet - and hides entirely when there is nothing new.
  const picks = query
    ? results
    : liked.length
      ? liked.filter(
          (item) =>
            !recent.some((r) => r.id === item.id && r.source === item.source)
        )
      : [];

  /* "Listen again" used to redraw the same six tracks as "Recently played",
     one shelf apart, at a different size - the same data twice. It is albums
     now: the records behind what you played, deduplicated, so the two shelves
     are two different things and the cover is doing work the track row cannot.
     A record with no album tag falls back to its own title, which keeps local
     files in the shelf instead of dropping them. */
  const albums = recent.reduce<
    { key: string; name: string; artist: string; art: Track; tracks: Track[] }[]
  >((list, item) => {
    const name = item.album || item.title;
    const key = `${name}:${item.artists[0] || ""}`;
    const found = list.find((entry) => entry.key === key);
    if (found) found.tracks.push(item);
    else
      list.push({
        key,
        name,
        artist: artistLine(item.artists),
        art: item,
        tracks: [item],
      });
    return list;
  }, []);

  return (
    <div className="view home">
      <header className="page-head">
        <h1 className="page-title">{greeting()}</h1>
        <div className="page-actions">
          {resume ? (
            <button
              className="resume-pill"
              type="button"
              title={`${playing ? "Pause" : "Resume"} ${resume.title}`}
              onClick={() => void engine.toggle()}
            >
              <IconPlay size={11} />
              <span className="resume-pill-label">{playing ? "Pause" : "Resume"}</span>
              <span className="resume-pill-track">{resume.title}</span>
            </button>
          ) : null}
        </div>
      </header>

      {recent.length ? (
        <Shelf title="Recently played" onMore={() => engine.setView("library")}>
          <LinkGrid tracks={recent} queue={recent} />
        </Shelf>
      ) : (
        <Shelf title="Start here">
          <div className="empty-line">
            <p>
              Nothing played yet. Search YouTube Music, SoundCloud or your own
              folder - they all land in the same queue.
            </p>
            <button className="pill pill-solid" type="button" onClick={() => engine.setView("search")}>
              Open search
            </button>
          </div>
        </Shelf>
      )}

      {picks.length ? (
        <Shelf
          title={query ? `Results for “${query}”` : "Saved"}
          onMore={query ? () => engine.setView("search") : undefined}
          moreLabel="Open search"
        >
          <LinkGrid tracks={picks} queue={picks} />
        </Shelf>
      ) : null}

      {albums.length ? (
        <Shelf title="Listen again" onMore={() => engine.setView("library")}>
          <div className="art-shelf">
            {albums.slice(0, 6).map((album) => (
              <button
                key={album.key}
                type="button"
                className="art-card"
                onClick={() => void engine.play(album.tracks[0], album.tracks)}
                onMouseEnter={() => engine.prefetch(album.art)}
              >
                <span className="art-card-art">
                  <Cover track={album.art} fill className="art-card-cover" rounded={10} />
                  <span className="art-card-play">
                    <IconPlay size={16} />
                  </span>
                </span>
                <span className="art-card-title">{album.name}</span>
                <span className="art-card-sub">{album.artist}</span>
              </button>
            ))}
          </div>
        </Shelf>
      ) : null}

      {liked.length && !picks.length ? (
        <Shelf title="Saved" onMore={() => engine.setView("library")}>
          <LinkGrid tracks={liked} queue={liked} />
        </Shelf>
      ) : null}

      <Shelf title="Browse">
        <div className="source-grid">
          {(s.sources.length
            ? s.sources
            : [
                { id: "ytmusic", label: "YouTube Music", ready: true, note: "" },
                { id: "soundcloud", label: "SoundCloud", ready: true, note: "" },
                { id: "local", label: "Local files", ready: false, note: "" },
              ]
          ).map((source) => (
            <button
              key={source.id}
              type="button"
              className="source-cell"
              onClick={() => {
                engine.setSource(source.id as typeof s.source);
                engine.setView("search");
              }}
            >
              <span className="source-cell-name">{source.label}</span>
              <span className="source-cell-go" aria-hidden>
                →
              </span>
            </button>
          ))}
        </div>
      </Shelf>
    </div>
  );
}
