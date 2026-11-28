import { useState } from "react";
import { engine } from "../lib/engine";
import { useMirage } from "../lib/useMirage";
import { TrackRow } from "../components/Track";

type Tab = "saved" | "history";

export function Library(): JSX.Element {
  const { liked, recent, track, playing } = useMirage();
  const [tab, setTab] = useState<Tab>("saved");

  const rows = tab === "saved" ? liked : recent;

  return (
    <div className="view library">
      <header className="view-head">
        <h1 className="view-title">Library</h1>
        <p className="view-sub">
          {liked.length} saved · {recent.length} played
        </p>
      </header>

      <div className="tabs">
        <button
          className={`tab${tab === "saved" ? " is-active" : ""}`}
          type="button"
          onClick={() => setTab("saved")}
        >
          Saved
        </button>
        <button
          className={`tab${tab === "history" ? " is-active" : ""}`}
          type="button"
          onClick={() => setTab("history")}
        >
          History
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="notice">
          {tab === "saved"
            ? "Nothing saved yet. Hit the heart on any track."
            : "Nothing played yet. Search and press play."}
        </div>
      ) : (
        <div className="list">
          {rows.map((item, index) => (
            <TrackRow
              key={`${item.source}:${item.id}:${index}`}
              track={item}
              index={index}
              active={track?.id === item.id}
              playing={playing}
              liked={engine.isLiked(item)}
              onPlay={() => void engine.play(item, rows)}
              onLike={() => engine.toggleLike(item)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
