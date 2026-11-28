import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A windowed list.
 *
 * A saved library is the one place in a music app where the row count is
 * unbounded, and a five-thousand-row DOM is the difference between a list that
 * scrolls and a list that stutters. Only the visible slice plus a small
 * overscan is mounted; two spacers stand in for everything above and below so
 * the scrollbar keeps telling the truth about length.
 *
 * Rows are a fixed height by contract - every row in this app is - which is
 * what makes the arithmetic exact instead of a guess.
 */
interface VirtualListProps<T> {
  items: T[];
  rowHeight: number;
  /** rows rendered beyond the viewport on each side */
  overscan?: number;
  /** rows drawn when the box has not been measured yet */
  initial?: number;
  className?: string;
  keyOf: (item: T, index: number) => string;
  renderRow: (item: T, index: number) => ReactNode;
}

export function VirtualList<T>({
  items,
  rowHeight,
  overscan = 6,
  initial = 24,
  className,
  keyOf,
  renderRow,
}: VirtualListProps<T>): JSX.Element {
  const box = useRef<HTMLDivElement | null>(null);
  const frame = useRef(0);
  const [height, setHeight] = useState(0);
  const [top, setTop] = useState(0);

  useEffect(() => {
    const node = box.current;
    if (!node) return;

    const measure = (): void => setHeight(node.clientHeight);
    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // scroll events fire far faster than a frame; the position is only ever
  // consumed by a render, so it is coalesced into one write per frame
  const onScroll = (): void => {
    const node = box.current;
    if (!node || frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      setTop(node.scrollTop);
    });
  };

  const visible = height > 0 ? Math.ceil(height / rowHeight) : initial;
  const first = Math.max(0, Math.floor(top / rowHeight) - overscan);
  const last = Math.min(items.length, first + visible + overscan * 2);
  const slice = items.slice(first, last);

  return (
    <div ref={box} className={`vlist${className ? ` ${className}` : ""}`} onScroll={onScroll}>
      <div className="vlist-pad" style={{ height: first * rowHeight }} aria-hidden />
      {slice.map((item, offset) => (
        <div className="vlist-row" style={{ height: rowHeight }} key={keyOf(item, first + offset)}>
          {renderRow(item, first + offset)}
        </div>
      ))}
      <div
        className="vlist-pad"
        style={{ height: Math.max(0, (items.length - last) * rowHeight) }}
        aria-hidden
      />
    </div>
  );
}
