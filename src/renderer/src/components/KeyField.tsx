import { useEffect, useState } from "react";
import type { SecretId } from "../../../shared/types";

/**
 * A write-only key field.
 *
 * Provider keys live in the OS keychain and are never handed back to the
 * renderer, so there is nothing to prefill: the field starts empty every time
 * and a stored key is shown as presence, not as a value. That is also why the
 * save is explicit - a debounced write would fire a keychain call per
 * keystroke and put a half-typed key on disk.
 */

interface KeyFieldProps {
  slot: SecretId;
  label: string;
  placeholder: string;
  hint?: string;
  stored: boolean;
  encrypted: boolean;
  onSave: (value: string) => void | Promise<void>;
  onClear: () => void | Promise<void>;
}

export function KeyField({
  slot,
  label,
  placeholder,
  hint,
  stored,
  encrypted,
  onSave,
  onClear,
}: KeyFieldProps): JSX.Element {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  // a cleared key elsewhere in settings should empty the field here too
  useEffect(() => {
    if (!stored) setDraft("");
  }, [stored]);

  const commit = async (): Promise<void> => {
    const value = draft.trim();
    if (!value || busy) return;
    setBusy(true);
    try {
      await onSave(value);
      setDraft("");
    } finally {
      setBusy(false);
    }
  };

  const clear = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      await onClear();
      setDraft("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="field">
      <div className="field-head">
        <span className="field-label">{label}</span>
        <span className="field-hint">
          {stored ? (encrypted ? "Stored in the system keychain" : "Stored, unencrypted") : hint}
        </span>
      </div>

      <div className="key-row">
        <input
          className="text-field"
          type="password"
          value={draft}
          placeholder={stored ? "••••••••••••" : placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void commit();
          }}
          spellCheck={false}
          autoComplete="off"
          aria-label={label}
          data-slot={slot}
        />

        {stored ? (
          <>
            <button
              className="pill"
              type="button"
              disabled={!draft.trim() || busy}
              onClick={() => void commit()}
            >
              Replace
            </button>
            <button className="pill" type="button" disabled={busy} onClick={() => void clear()}>
              Remove
            </button>
          </>
        ) : (
          <button
            className="pill pill-solid"
            type="button"
            disabled={!draft.trim() || busy}
            onClick={() => void commit()}
          >
            Save
          </button>
        )}
      </div>
    </div>
  );
}
