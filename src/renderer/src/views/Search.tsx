import { useEffect, useMemo, useRef, useState } from "react";
import type { SourceId } from "../../../shared/types";
import { engine } from "../lib/engine";
import { useMirage } from "../lib/useMirage";
import { artistHits } from "../lib/artists";
import { TrackRow } from "../components/Track";
import { IconSearch } from "../components/Icons";

const SUGGESTIONS = [
  "lo-fi",
  "Frank Ocean",
  "Daft Punk",
  "radiohead",
  "city pop",
  "Aphex Twin",
  "Sade",
  "Beyoncé",
];

/** Shown before the registry answers, so the filter never pops in late. */
const FALLBACK: { id: SourceId; label: string }[] = [
  { id: "ytmusic", label: "YouTube Music" },
  { id: "soundcloud", label: "SoundCloud" },
  { id: "local", label: "Local files" },
];

/** Long enough to swallow a burst of keys, short enough to feel like typing. */
const DEBOUNCE_MS = 170;

export function Search(): JSX.Element {
  const s = useMirage();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const timer = useRef<number | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [portrait, setPortrait] = useState<string | null>(null);
  const [portraitBroken, setPortraitBroken] = useState(false);

  const sources = s.sources.length
    ? s.sources
    : FALLBACK.map((row) => ({ ...row, ready: true, note: "" }));
  const current = sources.find((row) => row.id === s.source);
  const needsFolder = s.source === "local" && s.local.tracks === 0;

  const hits = useMemo(() => artistHits(s.query, s.results), [s.query, s.results]);
  const lead = hits[0];

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  /* the portrait for the lead artist only: one request, cached for six hours
     in the main process, so paging through results does not fan out */
  useEffect(() => {
    if (!lead) {
      setPortrait(null);
      return;
    }
    let cancelled = false;
    setPortrait(null);
    setPortraitBroken(false);
    void window.mirage
      .artist(lead.name)
      .then((profile) => {
        if (!cancelled) setPortrait(profile.photo);
      })
      .catch(() => {
        if (!cancelled) setPortrait(null);
      });
    return () => {
      cancelled = true;
    };
  }, [lead?.name]);

  const run = (value: string): void => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    void engine.search(value);
  };

  const onChange = (value: string): void => {
    engine.setQuery(value);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => run(value), DEBOUNCE_MS);
  };

  const submit = (): void => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    run(s.query);
  };

  return (
    <div className="view search">
      <header className="view-head">
        <h1 className="view-title">Search</h1>
        <p className="view-sub">One queue. Every source drops into it.</p>
      </header>

      <div className="search-bar">
        <div className="search-field">
          <IconSearch size={19} />
          <input
            ref={inputRef}
            value={s.query}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submit();
              if (event.key === "Escape") {
                engine.setQuery("");
                run("");
              }
            }}
            placeholder="Songs, artists, albums…"
            spellCheck={false}
            autoComplete="off"
          />
          {s.searching && <span className="spinner" />}
        </div>

        <div className="search-filter">
          <button
            className={`filter-button${filterOpen ? " is-open" : ""}`}
            type="button"
            aria-haspopup="menu"
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen((open) => !open)}
          >
            {current?.label ?? "Source"}
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
              <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>

          {filterOpen && (
            <>
              <button
                className="filter-scrim"
                type="button"
                aria-label="Close"
                onClick={() => setFilterOpen(false)}
              />
              <div className="filter-menu" role="menu">
                {sources.map((source) => (
                  <button
                    key={source.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={s.source === source.id}
                    className={`filter-item${s.source === source.id ? " is-active" : ""}`}
                    onClick={() => {
                      engine.setSource(source.id);
                      setFilterOpen(false);
                    }}
                  >
                    <span className="filter-item-label">{source.label}</span>
                    {s.source === source.id && <span className="filter-dot" aria-hidden />}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* The bar stays above this notice, because picking Local with no folder
          indexed used to replace the whole view - including the only control
          that could switch the source back. */}
      {needsFolder && (
        <div className="notice notice-empty">
          <strong>No folder indexed yet.</strong> Pick one and Mirage reads the
          tags, extracts the covers and keeps the library on this machine.
          <button
            className="pill pill-solid notice-action"
            type="button"
            onClick={() => void engine.pickLocalFolder()}
          >
            {s.local.scanning ? "Scanning…" : "Choose a folder"}
          </button>
        </div>
      )}

      {!s.query && !needsFolder && (
        <div className="chips">
          {SUGGESTIONS.map((word) => (
            <button
              key={word}
              className="chip"
              type="button"
              onClick={() => {
                engine.setQuery(word);
                run(word);
              }}
            >
              {word}
            </button>
          ))}
        </div>
      )}

      {s.searchError && (
        <div className="notice notice-error">
          <strong>Search failed.</strong> {s.searchError}
        </div>
      )}

      {!s.searching && s.query && s.results.length === 0 && !s.searchError && (
        <div className="notice">
          Nothing came back for “{s.query}”. Try fewer words.
        </div>
      )}

      {lead && (
        <section className="top-result">
          <h2 className="section-title">Top result</h2>
          <button
            className={`top-artist${portrait && !portraitBroken ? "" : " is-compact"}`}
            type="button"
            onClick={() => void engine.openArtist(lead.name)}
          >
            <span className="top-artist-art">
              {portrait && !portraitBroken ? (
                <img
                  src={portrait}
                  alt=""
                  draggable={false}
                  onError={() => setPortraitBroken(true)}
                />
              ) : (
                <span className="top-artist-initial">{lead.name.slice(0, 1)}</span>
              )}
            </span>
            <span className="top-artist-text">
              <span className="top-artist-name">{lead.name}</span>
              <span className="top-artist-kind">
                Artist · {lead.count} {lead.count === 1 ? "song" : "songs"}
              </span>
            </span>
          </button>
        </section>
      )}

      {s.results.length > 0 && (
        <section className="results">
          {hits.length > 1 && <h2 className="section-title">Songs</h2>}
          <div className="list">
            {s.results.map((item, index) => (
              <TrackRow
                key={`${item.source}:${item.id}`}
                track={item}
                index={index}
                active={s.track?.source === item.source && s.track?.id === item.id}
                playing={s.playing}
                liked={engine.isLiked(item)}
                onPlay={() => void engine.play(item, s.results)}
                onLike={() => engine.toggleLike(item)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
