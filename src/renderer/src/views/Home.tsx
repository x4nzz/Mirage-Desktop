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

/**
 * Browse used to be a bordered list of source names - two rows of text with a
 * hairline between them, which is a settings page, not a way into a library.
 * These are the same destinations with something to look at, and a mood row
 * under them that turns a feeling into a query, because "what do I want to
 * hear" is the question the page is actually answering.
 */
const MOODS = [
  "Late night",
  "Focus",
  "Rainy day",
  "Slow burn",
  "Loud",
  "Ambient",
  "Lo-fi",
  "Jazz",
  "R&B",
  "Throwbacks",
];

/** A source glyph. Small, monochrome, drawn once. */
function SourceMark({ id }: { id: string }): JSX.Element {
  if (id === "soundcloud") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden>
        <path d="M3 15v-3M6.5 17V9M10 18V7M13.5 18V9" />
        <path d="M17 18h2.5a2.5 2.5 0 0 0 0-5 4 4 0 0 0-7.6-1.2" strokeLinejoin="round" />
      </svg>
    );
  }
  if (id === "local") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" aria-hidden>
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
      </svg>
    );
  }
  if (id === "spotify") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M8 10.2c2.6-.7 5.6-.4 8 1M8.6 13.2c2-.5 4.3-.3 6.2.8M9.2 16c1.5-.4 3.2-.2 4.6.6" />
      </svg>
    );
  }
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M10 8.8v6.4l5.4-3.2Z" />
    </svg>
  );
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
  const { recent, track, playing, results, query } = s;

  const resume = track || recent[0] || null;

  // Home shows what happened (recent), what it belonged to (albums) and where
  // to go next (browse). Liked lives in the sidebar and in Library - a third
  // copy of it here was the same tracks in three places at once.
  const picks = query ? results : [];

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
        <Shelf title={`Results for “${query}”`} onMore={() => engine.setView("search")} moreLabel="Open search">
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

      <Shelf title="Browse">
        <div className="browse-grid">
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
              className={`browse-card${source.ready ? "" : " is-off"}`}
              onClick={() => {
                engine.setSource(source.id as typeof s.source);
                engine.setView("search");
              }}
            >
              <span className={`browse-mark is-${source.id}`} aria-hidden>
                <SourceMark id={source.id} />
              </span>
              <span className="browse-text">
                <span className="browse-name">{source.label}</span>
                <span className="browse-note">
                  {source.ready ? source.note || "Ready" : "Not connected"}
                </span>
              </span>
            </button>
          ))}
        </div>

        <div className="browse-moods">
          {MOODS.map((mood) => (
            <button
              key={mood}
              type="button"
              className="mood-chip"
              onClick={() => {
                engine.setView("search");
                void engine.search(mood);
              }}
            >
              {mood}
            </button>
          ))}
        </div>
      </Shelf>
    </div>
  );
}
