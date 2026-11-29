import { useCallback, useEffect, useRef, useState } from "react";

interface ScrollRowProps {
  className?: string;
  children: React.ReactNode;
  /** aria label for the two chevrons */
  label?: string;
}

/**
 * A horizontal shelf that behaves like a shelf.
 *
 * Three things were wrong with the bare `overflow-x: auto` div it replaces:
 *
 *   - Chromium paints a full-width white scrollbar under it, because a
 *     horizontal scroller on Windows gets the system bar and `scrollbar-width`
 *     does not reach it. The bar is hidden and the affordance moves into the
 *     edges instead.
 *   - A wheel over the row scrolled the page, not the row, so a mouse user
 *     could not reach the seventh album at all. Shift+Wheel scrolls it, which
 *     is the gesture the rest of the OS uses for a horizontal list.
 *   - Nothing said "there is more to the right". The right edge fades and a
 *     chevron appears on hover while there is room left to travel; both
 *     disappear at the end of the row.
 *
 * The state is two booleans recomputed from `scrollLeft`, so the mask is
 * always telling the truth about the row underneath it.
 */
export function ScrollRow({ className = "", children, label = "Scroll" }: ScrollRowProps): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setEdges({
      left: el.scrollLeft > 4,
      right: max > 4 && el.scrollLeft < max - 4,
    });
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    el.addEventListener("scroll", measure, { passive: true });

    // the row's width changes when the window does, and when a card's title
    // wraps; both change whether there is anything left to scroll to
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);

    return () => {
      el.removeEventListener("scroll", measure);
      observer.disconnect();
    };
    // `children` is deliberately not a dependency: it is a fresh array on every
    // render, and re-subscribing the observer on every render is a teardown the
    // row does not need. A child that changes size is already covered by the
    // ResizeObserver.
  }, [measure]);

  const nudge = (direction: -1 | 1): void => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: direction * Math.round(el.clientWidth * 0.8), behavior: "smooth" });
  };

  return (
    <div className={`scroll-row${edges.left ? " can-left" : ""}${edges.right ? " can-right" : ""}`}>
      <div
        ref={ref}
        className={`scroll-row-track ${className}`}
        onWheel={(event) => {
          // shift is the horizontal gesture; without it the page keeps the
          // wheel, because hijacking a vertical scroll inside a page is worse
          // than a row that needs a modifier
          if (!event.shiftKey) return;
          const el = ref.current;
          if (!el) return;
          const delta = event.deltaY || event.deltaX;
          if (!delta) return;
          event.preventDefault();
          el.scrollLeft += delta;
        }}
      >
        {children}
      </div>

      <button
        type="button"
        className="scroll-row-arrow is-left"
        aria-label={`${label} left`}
        tabIndex={-1}
        onClick={() => nudge(-1)}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M14.5 5 8 12l6.5 7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button
        type="button"
        className="scroll-row-arrow is-right"
        aria-label={`${label} right`}
        tabIndex={-1}
        onClick={() => nudge(1)}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M9.5 5 16 12l-6.5 7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );
}
