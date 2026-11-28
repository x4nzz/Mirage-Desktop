import { useEffect, useMemo, useRef, useState } from "react";
import { engine } from "../lib/engine";
import { useMirage } from "../lib/useMirage";

interface Command {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

export function Palette(): JSX.Element | null {
  const s = useMirage();
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const commands = useMemo<Command[]>(
    () => [
      {
        id: "toggle",
        label: s.playing ? "Pause" : "Play",
        hint: "Space",
        run: () => void engine.toggle(),
      },
      {
        id: "next",
        label: "Next track",
        hint: "Ctrl+→",
        run: () => void engine.next(),
      },
      {
        id: "prev",
        label: "Previous track",
        hint: "Ctrl+←",
        run: () => void engine.prev(),
      },
      {
        id: "shuffle",
        label: `Shuffle: ${s.shuffle ? "on" : "off"}`,
        run: () => engine.toggleShuffle(),
      },
      {
        id: "repeat",
        label: `Repeat: ${s.repeat}`,
        run: () => engine.cycleRepeat(),
      },
      {
        id: "now",
        label: "Open now playing",
        run: () => engine.setNowPlaying(true),
      },
      {
        id: "home",
        label: "Go to Home",
        run: () => engine.setView("home"),
      },
      {
        id: "search",
        label: "Go to Search",
        run: () => engine.setView("search"),
      },
      {
        id: "library",
        label: "Go to Library",
        run: () => engine.setView("library"),
      },
      {
        id: "settings",
        label: "Go to Settings",
        run: () => engine.setView("settings"),
      },
      {
        id: "queue",
        label: s.config.panel ? "Hide queue" : "Show queue",
        run: () => engine.setConfig({ panel: !s.config.panel }),
      },
      {
        id: "backdrop",
        label: `Backdrop: ${s.config.backdrop}`,
        hint: "cycles",
        run: () => {
          const order = ["art", "dim", "solid", "glass"] as const;
          const next = order[(order.indexOf(s.config.backdrop) + 1) % order.length];
          engine.setConfig({ backdrop: next });
        },
      },
      {
        id: "lyrics-backdrop",
        label: `Lyrics backdrop: ${s.config.lyricsBackdrop}`,
        hint: "cycles",
        run: () => {
          const order = ["art", "dim", "solid", "glass"] as const;
          const next =
            order[(order.indexOf(s.config.lyricsBackdrop) + 1) % order.length];
          engine.setConfig({ lyricsBackdrop: next });
        },
      },
      {
        id: "accent",
        label: `Accent from cover: ${s.config.accentFromArt ? "on" : "off"}`,
        run: () => engine.setConfig({ accentFromArt: !s.config.accentFromArt }),
      },
    ],
    [s.playing, s.shuffle, s.repeat, s.config]
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return commands;
    return commands.filter((command) => command.label.toLowerCase().includes(needle));
  }, [commands, query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  useEffect(() => {
    const node = listRef.current?.children[cursor] as HTMLElement | undefined;
    node?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  const run = (command: Command | undefined): void => {
    if (!command) return;
    engine.setPalette(false);
    command.run();
  };

  if (!s.paletteOpen) return null;

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) engine.setPalette(false);
      }}
    >
      <div className="palette" role="dialog" aria-label="Command palette">
        <input
          ref={inputRef}
          className="palette-input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              engine.setPalette(false);
            }
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setCursor((c) => Math.min(filtered.length - 1, c + 1));
            }
            if (event.key === "ArrowUp") {
              event.preventDefault();
              setCursor((c) => Math.max(0, c - 1));
            }
            if (event.key === "Enter") {
              event.preventDefault();
              run(filtered[cursor]);
            }
          }}
          placeholder="Type a command…"
          spellCheck={false}
        />

        <ul className="palette-list" ref={listRef}>
          {filtered.length === 0 && (
            <li className="palette-empty">No command matches that.</li>
          )}
          {filtered.map((command, index) => (
            <li
              key={command.id}
              className={`palette-item${index === cursor ? " is-active" : ""}`}
              onMouseEnter={() => setCursor(index)}
              onMouseDown={(event) => {
                event.preventDefault();
                run(command);
              }}
            >
              <span>{command.label}</span>
              {command.hint && <span className="palette-hint">{command.hint}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
