import { useEffect, useRef, useState } from "react";
import { engine } from "../lib/engine";

/**
 * Files dropped on the window.
 *
 * The listener is on `window` because a drop anywhere should land - aiming
 * for a 60px strip at the bottom is not something anyone should have to do.
 * The overlay only appears when the payload actually carries files, so
 * dragging a queue row or a selection of text does not flash a target at the
 * user, and the drag counter is what stops the overlay blinking as the
 * pointer crosses a child element.
 */
export function DropZone(): JSX.Element | null {
  const depth = useRef(0);
  const [active, setActive] = useState(false);

  useEffect(() => {
    const carriesFiles = (event: DragEvent): boolean =>
      Array.from(event.dataTransfer?.types ?? []).includes("Files");

    const onEnter = (event: DragEvent): void => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      depth.current += 1;
      setActive(true);
    };

    const onOver = (event: DragEvent): void => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };

    const onLeave = (event: DragEvent): void => {
      if (!carriesFiles(event)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setActive(false);
    };

    const onDrop = (event: DragEvent): void => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      depth.current = 0;
      setActive(false);
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length) void engine.importDropped(files);
    };

    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  if (!active) return null;

  return (
    <div className="dropzone" aria-hidden>
      <div className="dropzone-card">
        <span className="dropzone-title">Drop to add to the library</span>
        <span className="dropzone-hint">MP3, FLAC, M4A, OGG, WAV · folders work too</span>
      </div>
    </div>
  );
}
