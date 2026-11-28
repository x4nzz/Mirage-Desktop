import { useEffect } from "react";
import { engine } from "./lib/engine";
import { useMirage } from "./lib/useMirage";
import { TitleBar } from "./components/TitleBar";
import { Sidebar } from "./components/Sidebar";
import { PlayerBar } from "./components/PlayerBar";
import { QueuePanel } from "./components/QueuePanel";
import { NowPlaying } from "./components/NowPlaying";
import { Palette } from "./components/Palette";
import { Home } from "./views/Home";
import { Search } from "./views/Search";
import { Library } from "./views/Library";
import { Settings } from "./views/Settings";

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

export function App(): JSX.Element {
  const s = useMirage();

  /* accent + config -> css custom properties on :root */
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--accent", s.accent.primary);
    root.style.setProperty("--accent-rgb", s.accent.primaryRgb);
    root.style.setProperty("--accent-2", s.accent.secondary);
    root.style.setProperty("--accent2-rgb", s.accent.secondaryRgb);
    root.style.setProperty("--blur", `${s.config.blur}px`);
    root.style.setProperty("--radius", `${s.config.radius}px`);

    root.classList.toggle("no-motion", !s.config.motion);
    root.dataset.backdrop = s.config.backdrop;
    root.dataset.lyricsBackdrop = s.config.lyricsBackdrop;
  }, [s.accent, s.config]);

  /* the art bed behind everything */
  useEffect(() => {
    document.documentElement.style.setProperty(
      "--art",
      s.track ? `url("${s.track.artUrl}")` : "none"
    );
  }, [s.track]);

  /* global keys */
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.ctrlKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        engine.setPalette(!engine.getSnapshot().paletteOpen);
        return;
      }

      if (event.key === "Escape") {
        const state = engine.getSnapshot();
        if (state.paletteOpen) engine.setPalette(false);
        else if (state.nowPlayingOpen) engine.setNowPlaying(false);
        return;
      }

      if (isTyping(event.target)) return;

      if (event.code === "Space") {
        event.preventDefault();
        void engine.toggle();
        return;
      }

      if (event.ctrlKey && event.key === "ArrowRight") {
        event.preventDefault();
        void engine.next();
        return;
      }

      if (event.ctrlKey && event.key === "ArrowLeft") {
        event.preventDefault();
        void engine.prev();
        return;
      }

      if (event.key === "ArrowRight") {
        engine.nudge(5);
        return;
      }

      if (event.key === "ArrowLeft") {
        engine.nudge(-5);
        return;
      }

      if (event.key.toLowerCase() === "m") engine.toggleMute();
      if (event.key.toLowerCase() === "s") engine.toggleShuffle();
      if (event.key.toLowerCase() === "r") engine.cycleRepeat();
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const view =
    s.view === "home" ? (
      <Home />
    ) : s.view === "search" ? (
      <Search />
    ) : s.view === "library" ? (
      <Library />
    ) : (
      <Settings />
    );

  return (
    <div className={`app backdrop-${s.config.backdrop}${s.track ? "" : " no-art"}`}>
      <div className="art-bed" aria-hidden />
      <div className="art-veil" aria-hidden />

      <TitleBar />

      <div className={`shell${s.config.panel ? " has-panel" : ""}`}>
        <Sidebar />
        <main className="content">{view}</main>
        <QueuePanel />
      </div>

      <PlayerBar />

      <NowPlaying />
      <Palette />

      {s.error && (
        <div className="toast" role="status">
          <span>{s.error}</span>
          <button
            className="toast-close"
            type="button"
            onClick={() => engine.clearError()}
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
