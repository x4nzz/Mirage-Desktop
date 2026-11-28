import { engine } from "../lib/engine";
import { cssVars } from "../lib/css";
import { useMirage } from "../lib/useMirage";
import { artistLine } from "../lib/format";
import { Cover, TrackRow } from "../components/Track";
import { IconPlay, IconSearch, IconSpark } from "../components/Icons";

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return "Still up";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function Home(): JSX.Element {
  const s = useMirage();
  const { recent, liked, track, playing, results, query } = s;
  const hero = track || recent[0] || null;
  const art = hero ? hero.artHi || hero.artUrl : "";

  return (
    <div className="view home">
      <header className="view-head">
        <h1 className="view-title">{greeting()}</h1>
        <p className="view-sub">
          {recent.length
            ? `${recent.length} track${recent.length === 1 ? "" : "s"} in the rotation`
            : "Nothing played yet. The engine is warm."}
        </p>
      </header>

      {hero ? (
        <section className="hero" style={cssVars({ "--hero-art": art ? `url("${art}")` : "none" })}>
          <div className="hero-glow" aria-hidden />
          <Cover track={hero} size={176} rounded={10} className="hero-art" />

          <div className="hero-meta">
            <span className="hero-kicker">
              {track ? (playing ? "Playing now" : "Paused") : "Pick up where you left off"}
            </span>
            <h2 className="hero-title">{hero.title}</h2>
            <p className="hero-artist">{artistLine(hero.artists)}</p>

            <div className="hero-actions">
              <button
                className="pill pill-solid"
                type="button"
                onClick={() => void engine.play(hero, recent.length ? recent : [hero])}
              >
                <IconPlay size={14} />
                {playing && track?.id === hero.id ? "Playing" : "Play"}
              </button>
              <button className="pill" type="button" onClick={() => engine.setView("search")}>
                <IconSearch size={14} />
                Search
              </button>
              <button className="pill" type="button" onClick={() => engine.setPalette(true)}>
                <IconSpark size={14} />
                Commands
              </button>
            </div>
          </div>
        </section>
      ) : (
        <section className="hero hero-empty">
          <div className="hero-glow" aria-hidden />
          <div className="hero-meta">
            <span className="hero-kicker">Mirage</span>
            <h2 className="hero-title">Search anything. Play everything.</h2>
            <p className="hero-artist">
              YouTube Music and SoundCloud are wired in. Point Mirage at a folder
              and your own files join the same queue.
            </p>
            <div className="hero-actions">
              <button
                className="pill pill-solid"
                type="button"
                onClick={() => engine.setView("search")}
              >
                <IconSearch size={14} />
                Start searching
              </button>
            </div>
          </div>
        </section>
      )}

      <section className="shelf">
        <div className="shelf-head">
          <h2 className="shelf-title">Sources</h2>
          <button
            className="shelf-more"
            type="button"
            onClick={() => engine.setView("settings")}
          >
            Manage
          </button>
        </div>
        <div className="source-rail">
          {(s.sources.length
            ? s.sources
            : [
                { id: "ytmusic", label: "YouTube Music", ready: true, note: "Ready" },
                { id: "soundcloud", label: "SoundCloud", ready: true, note: "Ready" },
                { id: "local", label: "Local files", ready: false, note: "No folder" },
              ]
          ).map((source) => (
            <button
              key={source.id}
              type="button"
              className="source-line"
              onClick={() => {
                engine.setSource(source.id as typeof s.source);
                engine.setView("search");
              }}
            >
              <span className={`source-dot${source.ready ? " is-live" : ""}`} aria-hidden />
              <span className="source-line-name">{source.label}</span>
              <span className="source-line-note">{source.ready ? source.note : "Not set up"}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="shelf">
        <div className="shelf-head">
          <h2 className="shelf-title">Quick picks</h2>
        </div>
        <div className="chips">
          {["lo-fi", "city pop", "jazz", "ambient", "afrobeats", "90s R&B"].map((word) => (
            <button
              key={word}
              className="chip"
              type="button"
              onClick={() => {
                engine.setView("search");
                void engine.search(word);
              }}
            >
              {word}
            </button>
          ))}
        </div>
      </section>

      {results.length > 0 && query ? (
        <section className="shelf">
          <div className="shelf-head">
            <h2 className="shelf-title">Results for “{query}”</h2>
            <button className="shelf-more" type="button" onClick={() => engine.setView("search")}>
              Open search
            </button>
          </div>
          <div className="shelf-grid">
            {results.slice(0, 6).map((item) => (
              <button
                key={`${item.source}:${item.id}`}
                type="button"
                className="card"
                onClick={() => void engine.play(item, results)}
              >
                <Cover track={item} size={156} rounded={10} className="card-art" />
                <span className="card-title">{item.title}</span>
                <span className="card-sub">{artistLine(item.artists)}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {recent.length > 0 && (
        <section className="shelf">
          <div className="shelf-head">
            <h2 className="shelf-title">Recently played</h2>
            <button className="shelf-more" type="button" onClick={() => engine.setView("library")}>
              See all
            </button>
          </div>
          <div className="shelf-grid">
            {recent.slice(0, 6).map((item) => (
              <button
                key={`${item.source}:${item.id}`}
                type="button"
                className="card"
                onClick={() => void engine.play(item, recent)}
              >
                <Cover track={item} size={156} rounded={10} className="card-art" />
                <span className="card-title">{item.title}</span>
                <span className="card-sub">{artistLine(item.artists)}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {liked.length > 0 && (
        <section className="shelf">
          <div className="shelf-head">
            <h2 className="shelf-title">Saved</h2>
            <span className="shelf-count">{liked.length}</span>
          </div>
          <div className="list">
            {liked.slice(0, 8).map((item, index) => (
              <TrackRow
                key={`${item.source}:${item.id}`}
                track={item}
                index={index}
                active={track?.id === item.id}
                playing={playing}
                liked
                onPlay={() => void engine.play(item, liked)}
                onLike={() => engine.toggleLike(item)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
