import { engine } from "../lib/engine";
import { useMirage } from "../lib/useMirage";
import { Cover } from "./Track";
import { IconClose } from "./Icons";

export function QueuePanel(): JSX.Element | null {
  const { config, queue, index, track } = useMirage();
  if (!config.panel) return null;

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
            return (
              <button
                key={`${item.source}:${item.id}:${position}`}
                type="button"
                className={`queue-item${active ? " is-active" : ""}${position < index ? " is-past" : ""}`}
                onClick={() => void engine.play(item, queue)}
              >
                <Cover track={item} size={40} rounded={8} />
                <span className="queue-text">
                  <span className="queue-title">{item.title}</span>
                  <span className="queue-artist">{item.artists[0] || "Unknown"}</span>
                </span>
                {active && <span className="queue-live" aria-hidden />}
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}
