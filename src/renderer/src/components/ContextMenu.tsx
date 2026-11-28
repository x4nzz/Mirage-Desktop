import { useEffect, useRef, useSyncExternalStore } from "react";
import { menu, type MenuState } from "../lib/menu";

/**
 * The one overlay every right-click in the app opens.
 *
 * It closes on Escape, on a click anywhere else, on scroll and on resize -
 * the four ways a menu goes stale. Focus moves into the menu so arrow keys
 * work without a tab stop, and the scrim eats the click that dismisses it.
 */

function MenuBody({ state }: { state: MenuState }): JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.focus();

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        menu.close();
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const items = [...node.querySelectorAll<HTMLButtonElement>(".menu-item:not(:disabled)")];
      if (!items.length) return;
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    };

    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <div className="menu-layer" onContextMenu={(event) => event.preventDefault()}>
      <button
        className="menu-scrim"
        type="button"
        aria-label="Close menu"
        onClick={() => menu.close()}
        onContextMenu={(event) => {
          event.preventDefault();
          menu.close();
        }}
      />
      <div
        ref={ref}
        className="menu"
        role="menu"
        tabIndex={-1}
        style={{ left: state.x, top: state.y }}
      >
        {state.sections.map((section, index) => (
          <div className="menu-section" key={index} role="group">
            {section.items.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                className={`menu-item${item.danger ? " is-danger" : ""}`}
                disabled={item.disabled}
                onClick={() => menu.run(item)}
              >
                <span className="menu-label">{item.label}</span>
                {item.hint && <span className="menu-hint">{item.hint}</span>}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ContextMenu(): JSX.Element | null {
  const state = useSyncExternalStore(menu.subscribe, menu.getSnapshot);
  if (!state.open) return null;
  return <MenuBody state={state} />;
}
