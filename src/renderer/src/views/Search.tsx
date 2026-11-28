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

const SOURCES: { id: SourceId; label: string }[] = [
  { id: "ytmusic", label: "YouTube Music" },
  { id: "soundcloud", label: "SoundCloud" },
];

export function Search(): JSX.Element {
  const s = useMirage();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const timer = useRef<number | null>(null);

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
        <p className="view-sub">Two sources, one queue.</p>
      </header>

      <div className="segmented source-tabs">
        {SOURCES.map((source) => (
          <button
            key={source.id}
            type="button"
            className={`segment${s.source === source.id ? " is-active" : ""}`}
            onClick={() => engine.setSource(source.id)}
          >
            {source.label}
          </button>
        ))}
        <span className="source-tabs-note">both go through yt-dlp</span>
      </div>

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

      {!s.query && (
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
