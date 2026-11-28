import { useState } from "react";
import { engine } from "../lib/engine";
import { useMirage } from "../lib/useMirage";
import { openTrackMenu } from "../lib/menu";
import { Cover } from "./Track";
import { IconClose } from "./Icons";

/**
 * The queue, reorderable by drag.
 *
 * Dragging a row is the only interaction that makes a queue feel owned rather
 * than generated. The drop target is the row itself, not a gap: dropping on a
 * row moves the dragged entry to that row's position, which is the behaviour
 * everyone already knows from a phone.
 *
 * Past rows are dimmed rather than hidden - they are still part of the queue
 * and still draggable, and a queue that silently deletes what you already
 * heard is a queue you cannot reason about.
 */
export function QueuePanel(): JSX.Element | null {
  const { config, queue, index, track } = useMirage();
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  if (!config.panel) return null;

  const drop = (position: number): void => {
    if (dragging !== null && dragging !== position) engine.moveInQueue(dragging, position);
    setDragging(null);
    setOver(null);
  };

  return (
    <aside className="queue-panel">
      <header className="queue-head">
        <div>
          <h2>Queue</h2>
          <p>{queue.length ? `${queue.length} tracks` : "Empty"}</p>
        </div>
        <button
          className="player-icon-button"
          type="button"
          title="Close queue"
          onClick={() => engine.setConfig({ panel: false })}
        >
          <IconClose size={16} />
        </button>
      </header>

      {queue.length === 0 ? (
        <div className="queue-empty">
          <p>Play something and it lands here.</p>
        </div>
      ) : (
        <div className="queue-list">
          {queue.map((item, position) => {
            const active = track?.id === item.id && track?.source === item.source;
            const dead = engine.unavailableReason(item);
            return (
              <div
                key={`${item.source}:${item.id}:${position}`}
                className={`queue-item${active ? " is-active" : ""}${
                  position < index ? " is-past" : ""
                }${dead ? " is-unavailable" : ""}${dragging === position ? " is-dragging" : ""}${
                  over === position && dragging !== position ? " is-drop" : ""
                }`}
                role="button"
                tabIndex={0}
                draggable
                title={dead || undefined}
                onClick={() => void engine.play(item, queue)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    void engine.play(item, queue);
                  }
                  if (event.key === "Delete" || event.key === "Backspace") {
                    event.preventDefault();
                    engine.removeFromQueue(position);
                  }
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  openTrackMenu(item, event);
                }}
                onDragStart={(event) => {
                  setDragging(position);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", String(position));
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  if (over !== position) setOver(position);
                }}
                onDragLeave={() => {
                  if (over === position) setOver(null);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  drop(position);
                }}
                onDragEnd={() => {
                  setDragging(null);
                  setOver(null);
                }}
              >
                <Cover track={item} size={40} rounded={8} />
                <span className="queue-text">
                  <span className="queue-title">{item.title}</span>
                  <span className="queue-artist">{item.artists[0] || "Unknown"}</span>
                </span>
                {active && <span className="queue-live" aria-hidden />}
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}
