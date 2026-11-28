import { useState } from "react";
import { engine } from "../lib/engine";
import { useMirage } from "../lib/useMirage";
import { TrackRow } from "../components/Track";
import { VirtualList } from "../components/VirtualList";

type Tab = "saved" | "history";

/**
 * Saved and history are the only lists with no upper bound, so they are the
 * only ones windowed. The tab strip and the count stay outside the scroller:
 * a header that scrolls away on a long library is a header you have to hunt
 * for on every visit.
 */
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
