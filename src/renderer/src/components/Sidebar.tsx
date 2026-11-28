import { useMirage } from "../lib/useMirage";
import { engine, type ViewId } from "../lib/engine";
import { Cover } from "./Track";
import {
  IconHome,
  IconLibrary,
  IconSearch,
  IconSettings,
  IconSpark,
} from "./Icons";

const NAV: { id: ViewId; label: string; Icon: typeof IconHome }[] = [
  { id: "home", label: "Home", Icon: IconHome },
  { id: "search", label: "Search", Icon: IconSearch },
  { id: "library", label: "Library", Icon: IconLibrary },
];

export function Sidebar(): JSX.Element {
  const { view, recent, track, engine: engineVersion } = useMirage();

  return (
    <aside className="sidebar">
      <nav className="nav">
        {NAV.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            className={`nav-item${view === id ? " is-active" : ""}`}
            onClick={() => engine.setView(id)}
          >
            <Icon size={18} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <div className="sidebar-section">
        <div className="sidebar-heading">Recent</div>
        {recent.length === 0 ? (
          <p className="sidebar-empty">Nothing played yet. Search something.</p>
        ) : (
          <div className="sidebar-list">
            {recent.slice(0, 7).map((item) => {
              const active = track?.id === item.id && track?.source === item.source;
              return (
                <button
                  key={`${item.source}:${item.id}`}
                  type="button"
                  className={`sidebar-track${active ? " is-active" : ""}`}
                  onClick={() => void engine.play(item, recent)}
                  title={`${item.title} - ${item.artists.join(", ")}`}
                >
                  <Cover track={item} size={30} />
                  <span className="sidebar-track-text">
                    <span className="sidebar-track-title">{item.title}</span>
                    <span className="sidebar-track-artist">
                      {item.artists[0] || "Unknown"}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="sidebar-foot">
        <button
          type="button"
          className={`nav-item nav-item-quiet${view === "settings" ? " is-active" : ""}`}
          onClick={() => engine.setView("settings")}
        >
          <IconSettings size={18} />
          <span>Settings</span>
        </button>

        <button
          type="button"
          className="engine-pill"
          title="Open the command palette (Ctrl+K)"
          onClick={() => engine.setPalette(true)}
        >
          <IconSpark size={12} />
          <span>yt-dlp {engineVersion}</span>
        </button>
      </div>
    </aside>
  );
}
