import { useEffect, useState } from "react";
import { IconClose, IconMaximize, IconMinimize, IconRestore } from "./Icons";

/**
 * The window is frameless, so this is the only place the OS chrome exists.
 * It is a drag region with three buttons cut out of it - everything inside
 * `.no-drag` stays clickable.
 */
export function TitleBar(): JSX.Element {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => window.mirage.onWindowState(setMaximized), []);

  return (
    <header className="titlebar">
      <div
        className="titlebar-drag"
        onDoubleClick={() => window.mirage.maximize()}
      >
        <div className="titlebar-brand">
          <span className="brand-mark" />
          <span className="brand-word">Mirage</span>
        </div>
      </div>

      <div className="titlebar-controls no-drag">
        <button
          className="window-button"
          type="button"
          title="Minimise"
          onClick={() => window.mirage.minimize()}
        >
          <IconMinimize size={14} />
        </button>
        <button
          className="window-button"
          type="button"
          title={maximized ? "Restore" : "Maximise"}
          onClick={() => window.mirage.maximize()}
        >
          {maximized ? <IconRestore size={13} /> : <IconMaximize size={13} />}
        </button>
        <button
          className="window-button window-button-close"
          type="button"
          title="Close"
          onClick={() => window.mirage.close()}
        >
          <IconClose size={14} />
        </button>
      </div>
    </header>
  );
}
