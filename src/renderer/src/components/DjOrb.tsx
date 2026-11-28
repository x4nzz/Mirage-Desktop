import { useEffect, useRef, useState } from "react";
import { dj } from "../lib/dj";
import { useDj } from "../lib/useDj";
import { useMirage } from "../lib/useMirage";

/**
 * The DJ console.
 *
 * The orb is the whole affordance: closed it is a small ring in the corner
 * that breathes when it is thinking and spins when it is talking; open it
 * is a glass sheet with a transcript and a field. Nothing else in the app
 * floats, so it never competes with the player.
 */
export function DjOrb(): JSX.Element {
  const d = useDj();
  const s = useMirage();
  const [draft, setDraft] = useState("");
  const scroller = useRef<HTMLDivElement | null>(null);
  const field = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
  }, [d.messages, d.busy]);

  useEffect(() => {
    if (d.open) field.current?.focus();
  }, [d.open]);

  const submit = (): void => {
    const text = draft.trim();
    if (!text || d.busy) return;
    setDraft("");
    void dj.send(text);
  };

  const configured = Boolean(
    d.config.model.trim() && d.config.baseUrl.trim() && d.keys.ai
  );
  const state = d.speaking ? "speaking" : d.busy ? "thinking" : "ready";

  return (
    <>
      {!d.open && (
        <button
          className={`dj-orb${d.busy ? " is-busy" : ""}${d.speaking ? " is-speaking" : ""}`}
          type="button"
          title="Mirage DJ — Ctrl+J"
          aria-label="Open Mirage DJ"
          onClick={() => dj.toggleOpen()}
        >
          <svg
            className="dj-orb-mark"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            aria-hidden
          >
            <path d="M4 14v-4M8.5 18V6M13 15.5v-7M17.5 19V5M22 13v-2" />
          </svg>
        </button>
      )}

      {d.open && (
        <aside className="dj-panel" aria-label="Mirage DJ">
          <header className="dj-head">
            <div className={`dj-avatar is-${state}`} aria-hidden>
              <span className="dj-avatar-ring" />
              <span className="dj-avatar-core" />
            </div>
            <div className="dj-identity">
              <span className="dj-name">Mirage</span>
              <span className="dj-status">
                {!configured
                  ? "not configured"
                  : d.speaking
                    ? "speaking"
                    : d.busy
                      ? d.status
                      : s.track
                        ? `${s.track.title} — ${s.track.artists[0] || ""}`
                        : "waiting for a track"}
              </span>
            </div>
            <button
              className="dj-close"
              type="button"
              title="Close"
              onClick={() => dj.setOpen(false)}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>

          <div className="dj-log" ref={scroller}>
            {d.messages.length === 0 && (
              <div className="dj-intro">
                <p className="dj-intro-lead">
                  {configured
                    ? "Say what you want to hear."
                    : "Add a provider key in Settings, then ask for anything."}
                </p>
                <div className="dj-suggestions">
                  {[
                    "play something that sounds like rain",
                    "queue four slow songs",
                    "turn it down and skip",
                    "switch to Ember",
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="dj-suggestion"
                      onClick={() => void dj.send(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {d.messages.map((message) => {
              if (message.role === "system") {
                return (
                  <div className="dj-tools" key={message.id}>
                    {(message.tools || []).map((trace, index) => (
                      <span
                        key={`${message.id}-${index}`}
                        className={`dj-tool${trace.ok ? "" : " is-failed"}`}
                        title={trace.detail.slice(0, 400)}
                      >
                        {trace.name}
                      </span>
                    ))}
                  </div>
                );
              }

              return (
                <div
                  key={message.id}
                  className={`dj-line dj-line-${message.role}`}
                >
                  {message.text}
                </div>
              );
            })}

            {d.busy && (
              <div className="dj-thinking" aria-label="Thinking">
                <span />
                <span />
                <span />
              </div>
            )}
          </div>

          {d.error && (
            <div className="dj-error">
              <span>{d.error}</span>
              <button type="button" onClick={() => void dj.clearKey("ai")}>
                clear key
              </button>
            </div>
          )}

          <div className="dj-input">
            <textarea
              ref={field}
              rows={1}
              value={draft}
              placeholder={configured ? "Ask for anything" : "Configure the DJ first"}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  submit();
                }
              }}
            />
            <button
              className="dj-send"
              type="button"
              onClick={submit}
              disabled={d.busy || !draft.trim()}
              title="Send"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 19V5M6 11l6-6 6 6" />
              </svg>
            </button>
          </div>

          {d.speaking && (
            <button className="dj-stop" type="button" onClick={() => dj.stopVoice()}>
              stop voice
            </button>
          )}
        </aside>
      )}
    </>
  );
}
