import { useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";

/**
 * The header that takes over when a hero scrolls away.
 *
 * Artist and Playlist both open on a portrait and a name at display scale,
 * and both lose that name the moment the list gets long. This bar rides the
 * top of the scroll port and fades in exactly when the hero's last line
 * crosses it.
 *
 * The switch is an IntersectionObserver against the scroll container, not a
 * scroll listener: the browser does the measuring on its own schedule and a
 * 900-row playlist costs the same as a 3-row one.
 */

const BAR_HEIGHT = 54;

export function useHeroCollapse(): {
  sentinel: RefObject<HTMLDivElement>;
  collapsed: boolean;
} {
  const sentinel = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const node = sentinel.current;
    if (!node) return;

    const root = node.closest(".content");
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        // above the port is "scrolled past"; below it is "not reached yet",
        // and both report `isIntersecting: false` once the margin is applied
        setCollapsed(!entry.isIntersecting && entry.boundingClientRect.top < 0);
      },
      { root, rootMargin: `-${BAR_HEIGHT}px 0px 0px 0px`, threshold: 0 }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return { sentinel, collapsed };
}

export function StickyHead({
  on,
  title,
  children,
}: {
  on: boolean;
  title: string;
  children?: ReactNode;
}): JSX.Element {
  return (
    <div className={`sticky-head${on ? " is-on" : ""}`} aria-hidden={!on}>
      <div className="sticky-head-inner">
        <span className="sticky-head-title">{title}</span>
        <span className="sticky-head-actions">{children}</span>
      </div>
    </div>
  );
}
