import { useEffect, useRef } from "react";
import type { SourceId } from "../../../shared/types";
import { engine } from "../lib/engine";
import { useMirage } from "../lib/useMirage";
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

/** Shown before the registry answers, so the tabs never pop in late. */
const FALLBACK: { id: SourceId; label: string }[] = [
  { id: "ytmusic", label: "YouTube Music" },
  { id: "soundcloud", label: "SoundCloud" },
  { id: "local", label: "Local files" },
];

export function Search(): JSX.Element {
  const s = useMirage();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const timer = useRef<number | null>(null);

  const sources = s.sources.length ? s.sources : FALLBACK.map((row) => ({ ...row, ready: true, note: "" }));
  const current = sources.find((row) => row.id === s.source);
  const needsFolder = s.source === "local" && s.local.tracks === 0;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  const onChange = (value: string): void => {
    engine.setQuery(value);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void engine.search(value);
    }, 420);
  };

  const submit = (): void => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    void engine.search(s.query);
  };

  return (
    <div className="view search">
      <header className="view-head">
        <h1 className="view-title">Search</h1>
        <p className="view-sub">One queue. Every source drops into it.</p>
      </header>

      <div className="source-tabs" role="tablist" aria-label="Source">
        {sources.map((source) => (
          <button
            key={source.id}
            type="button"
            role="tab"
            aria-selected={s.source === source.id}
            className={`source-tab${s.source === source.id ? " is-active" : ""}`}
            onClick={() => engine.setSource(source.id)}
          >
            {source.label}
          </button>
        ))}
        {current?.note ? <span className="source-tabs-note">{current.note}</span> : null}
      </div>

      {needsFolder ? (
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
      ) : (
        <div className="search-field">
          <IconSearch size={19} />
          <input
            ref={inputRef}
            value={s.query}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submit();
            }}
            placeholder="Songs, artists, albums…"
            spellCheck={false}
            autoComplete="off"
          />
          {s.searching && <span className="spinner" />}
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
                void engine.search(word);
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

      {s.results.length > 0 && (
        <div className="list">
          {s.results.map((item, index) => (
            <TrackRow
              key={`${item.source}:${item.id}`}
              track={item}
              index={index}
              active={s.track?.id === item.id}
              playing={s.playing}
              liked={engine.isLiked(item)}
              onPlay={() => void engine.play(item, s.results)}
              onLike={() => engine.toggleLike(item)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
