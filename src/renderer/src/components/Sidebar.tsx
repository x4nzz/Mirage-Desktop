import { useMirage } from "../lib/useMirage";
import { engine, type ViewId } from "../lib/engine";
import { Cover } from "./Track";
import {
  IconHome,
  IconLibrary,
  IconSearch,
  IconSettings,
} from "./Icons";

const NAV: { id: ViewId; label: string; Icon: typeof IconHome }[] = [
  { id: "home", label: "Home", Icon: IconHome },
  { id: "search", label: "Search", Icon: IconSearch },
  { id: "library", label: "Library", Icon: IconLibrary },
];

export function Sidebar(): JSX.Element {
  const { view, recent, liked, track } = useMirage();

  // Saved, not Recent. Home opens with "Recently played" and the sidebar
  // opened with the same six tracks underneath it - two lists of one list.
  // Liked is a different set, it is the one the user built deliberately, and
  // it is the only shelf in the sidebar worth a permanent home. Recent is the
  // fallback, for a library nobody has hearted yet.
  const pinned = liked.length ? liked : recent;
  const heading = liked.length ? "Saved" : "Recent";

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
        <div className="sidebar-heading">{heading}</div>
        {pinned.length === 0 ? (
          <p className="sidebar-empty">Nothing played yet. Search something.</p>
        ) : (
          <div className="sidebar-list">
            {pinned.slice(0, 6).map((item) => {
              const active = track?.id === item.id && track?.source === item.source;
              return (
                <button
                  key={`${item.source}:${item.id}`}
                  type="button"
                  className={`sidebar-track${active ? " is-active" : ""}`}
                  onClick={() => void engine.play(item, pinned)}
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
      </div>
    </aside>
  );
}
