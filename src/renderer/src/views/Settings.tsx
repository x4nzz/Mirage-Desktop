import { useEffect, useState, type CSSProperties } from "react";
import type { AccountState, EngineHealth, RpcConfig } from "../../../shared/types";
import { engine, type Backdrop } from "../lib/engine";
import { cssVars } from "../lib/css";
import { dj } from "../lib/dj";
import { EQ_PROFILES, matchProfile } from "../lib/eq";
import type { NormalizeMode } from "../lib/audio";
import { rpc } from "../lib/rpc";
import { THEMES } from "../lib/themes";
import { useDj } from "../lib/useDj";
import { useMirage } from "../lib/useMirage";
import { useRpc } from "../lib/useRpc";
import { IconRefresh } from "../components/Icons";
import { KeyField } from "../components/KeyField";

/** Short labels for the ten bands, so the sliders fit on one line. */
const EQ_LABELS = ["31", "62", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"];

const BACKDROPS: { id: Backdrop; label: string; hint: string }[] = [
  { id: "art", label: "Album art", hint: "Blurred cover behind the shell. Default." },
  { id: "dim", label: "Album art, dimmed", hint: "Same art, dropped back for reading." },
  { id: "solid", label: "Solid", hint: "Near-black. No art at all." },
  { id: "glass", label: "Frosted", hint: "A frosted panel instead of the bed." },
];

const NORMALIZE_CHOICES: { id: NormalizeMode; label: string; note: string }[] = [
  { id: "off", label: "Off", note: "Leave every track at its own level." },
  { id: "gentle", label: "Gentle", note: "±6 dB over a 12 second window." },
  { id: "tight", label: "Tight", note: "±9 dB over a 6 second window." },
];

/**
 * The section index.
 *
 * Ten groups stacked in one scroll is a page you have to hunt through, and a
 * settings page is the one place a reader arrives with a specific question.
 * The rail answers it in one click and keeps the rest of the form off screen,
 * which is also what stops a long panel from being the only thing you ever see.
 */
const SECTIONS: { id: string; label: string }[] = [
  { id: "theme", label: "Theme" },
  { id: "accounts", label: "Accounts" },
  { id: "sources", label: "Sources" },
  { id: "appearance", label: "Appearance" },
  { id: "dj", label: "Mirage DJ" },
  { id: "playback", label: "Playback" },
  { id: "discord", label: "Discord" },
  { id: "behaviour", label: "Behaviour" },
  { id: "data", label: "Data" },
  { id: "about", label: "About" },
];

export function Settings(): JSX.Element {
  const { config, engine: engineVersion, recent, liked, sources, local } = useMirage();
  const d = useDj();
  const { config: rpcCfg, status: rpcStatus } = useRpc();
  const setRpc = (patch: Partial<RpcConfig>) => rpc.setConfig(patch);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [health, setHealth] = useState<EngineHealth | null>(null);
  const [repairing, setRepairing] = useState(false);
  const [accounts, setAccounts] = useState<AccountState[]>([]);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [section, setSection] = useState("theme");
  const [appVersion, setAppVersion] = useState("");
  const [runtime, setRuntime] = useState<{ electron: string; chromium: string; node: string } | null>(
    null
  );
  const provider = dj.provider();

  useEffect(() => {
    void window.mirage.engine.health().then(setHealth).catch(() => setHealth(null));
    void window.mirage.accounts.list().then(setAccounts).catch(() => setAccounts([]));
    void window.mirage
      .appInfo?.()
      .then((info) => {
        if (!info) return;
        setAppVersion(info.version);
        setRuntime({ electron: info.electron, chromium: info.chromium, node: info.node });
      })
      .catch(() => setAppVersion(""));
  }, []);

  const repairEngine = async (): Promise<void> => {
    setRepairing(true);
    try {
      const result = await window.mirage.engine.repair();
      setHealth(await window.mirage.engine.health());
      if (!result.ok) engine.clearError();
    } finally {
      setRepairing(false);
    }
  };

  useEffect(() => {
    let cancelled = false;

    const read = async (): Promise<void> => {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        if (cancelled) return;
        // device labels are blank until the page has been granted media
        // access at least once; ids are still stable, so the select works
        // and the fallback label keeps it readable
        setDevices(list.filter((device) => device.kind === "audiooutput"));
      } catch {
        if (!cancelled) setDevices([]);
      }
    };

    void read();
    navigator.mediaDevices?.addEventListener("devicechange", read);
    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener("devicechange", read);
    };
  }, []);

  return (
    <div className="view settings">
      <header className="view-head">
        <h1 className="view-title">Settings</h1>
        <p className="view-sub">Everything here is live. No apply step.</p>
      </header>

      <div className="settings-shell">
        <nav className="settings-rail" aria-label="Settings sections">
          {SECTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`rail-item${section === item.id ? " is-active" : ""}`}
              aria-current={section === item.id ? "true" : undefined}
              onClick={() => setSection(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="settings-body">
      <section className="panel" hidden={section !== "theme"}>
        <h2 className="panel-title">Theme</h2>
        <p className="field-hint block panel-note">
          A theme sets the room. The cover still sets the light.
        </p>

        <div className="theme-grid">
          {THEMES.map((theme) => {
            const active = config.theme === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                className={`theme-card${active ? " is-active" : ""}`}
                onClick={() => engine.setConfig({ theme: theme.id })}
                aria-pressed={active}
              >
                <span
                  className="theme-preview"
                  aria-hidden
                  style={{
                    background: theme.swatch[0],
                    ["--sw-ground" as string]: theme.swatch[0],
                    ["--sw-pane" as string]: theme.swatch[1],
                    ["--sw-type" as string]: theme.swatch[2],
                  }}
                >
                  <span className="theme-preview-rail" />
                  <span className="theme-preview-title" />
                  <span className="theme-preview-line" />
                  <span className="theme-preview-line is-short" />
                  <span className="theme-preview-pill" />
                </span>
                <span className="theme-name">{theme.name}</span>
                <span className="theme-note">{theme.note}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="panel" hidden={section !== "accounts"}>
        <h2 className="panel-title">Accounts</h2>
        <p className="field-hint block panel-note">
          Signing in is the same thing a browser does: the provider's own login
          page, and the cookies it leaves behind. A signed-in YouTube session is
          also what stops YouTube treating a stream request as a bot, and it is
          what lets Library read your playlists, liked songs and followed
          artists.
        </p>

        {accounts.map((account) => {
          const busy = connecting === account.provider;
          return (
            <div className="row-field" key={account.provider}>
              <div>
                <span className="field-label">{account.label}</span>
                <span className="field-hint block">
                  {busy
                    ? "Waiting for the login window…"
                    : account.connected
                      ? `Signed in${account.since ? ` since ${new Date(account.since).toLocaleDateString()}` : ""}.`
                      : "Not connected. Plays signed out."}
                </span>
              </div>
              <div className="row-actions">
                <button
                  className={`pill${account.connected ? "" : " pill-solid"}`}
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void (account.connected
                      ? window.mirage.accounts
                          .disconnect(account.provider)
                          .then(setAccounts)
                      : (setConnecting(account.provider),
                        window.mirage.accounts
                          .connect(account.provider)
                          .then(setAccounts)
                          .finally(() => setConnecting(null))))
                  }
                >
                  {busy ? "Waiting" : account.connected ? "Sign out" : "Connect"}
                </button>
              </div>
            </div>
          );
        })}
      </section>

      <section className="panel" hidden={section !== "sources"}>
        <h2 className="panel-title">Sources</h2>

        {sources.map((source) => (
          <div className="row-field" key={source.id}>
            <div>
              <span className="field-label">{source.label}</span>
              <span className="field-hint block">{source.note}</span>
            </div>
            <span className={`badge${source.ready ? "" : " badge-quiet"}`}>
              {source.ready ? "ready" : "not set up"}
            </span>
          </div>
        ))}

        <div className="row-field row-stack">
          <div className="row-field">
            <div>
              <span className="field-label">Stream engine</span>
              <span className="field-hint block">
                {repairing
                  ? "Replacing the binary…"
                  : health
                    ? `yt-dlp ${health.version}. Refreshes itself every five days.`
                    : "Checking…"}
              </span>
            </div>
            <button
              className="pill"
              type="button"
              disabled={repairing}
              onClick={() => void repairEngine()}
            >
              {repairing ? "Working" : "Repair"}
            </button>
          </div>

          <dl className="diag">
            <div className="diag-row">
              <dt>Binary</dt>
              <dd className="mono">
                {health
                  ? health.ageDays >= 0
                    ? `${health.ageDays} days old`
                    : "missing"
                  : "—"}
              </dd>
            </div>
            <div className="diag-row">
              <dt>JS runtime</dt>
              <dd className="mono">{health?.jsRuntime || "—"}</dd>
            </div>
            <div className="diag-row">
              <dt>InnerTube</dt>
              <dd className={health && !health.innertube?.ok ? "is-warn" : undefined}>
                {health
                  ? health.innertube?.ok
                    ? "live"
                    : `paused ${Math.ceil((health.innertube?.backoffMs ?? 0) / 60000)} min`
                  : "—"}
              </dd>
            </div>
            <div className="diag-row">
              <dt>Cookies</dt>
              <dd className={health && !health.cookies?.youtube ? "is-warn" : undefined}>
                {health
                  ? health.cookies?.youtube
                    ? `signed in · ${health.cookies.ageDays} days old`
                    : health.cookies?.present
                      ? "jar present, no YouTube session"
                      : "none"
                  : "—"}
              </dd>
            </div>
          </dl>
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Music folder</span>
            <span className="field-hint block">
              {local.scanning
                ? "Scanning. Tags and covers are read once, then indexed."
                : local.folder
                  ? `${local.tracks} tracks in ${local.folder}`
                  : "Nothing indexed. MP3, FLAC and M4A are read directly, no extra tools."}
            </span>
          </div>
          <div className="row-actions">
            <button
              className="pill pill-solid"
              type="button"
              onClick={() => void engine.pickLocalFolder()}
              disabled={local.scanning}
            >
              {local.folder ? "Rescan" : "Choose folder"}
            </button>
            {local.tracks > 0 && (
              <button
                className="pill"
                type="button"
                onClick={() => void engine.clearLocalLibrary()}
              >
                Remove
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="panel" hidden={section !== "appearance"}>
        <h2 className="panel-title">Appearance</h2>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Backdrop</span>
            <span className="field-hint">
              {BACKDROPS.find((b) => b.id === config.backdrop)?.hint}
            </span>
          </div>
          <div className="segmented">
            {BACKDROPS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`segment${config.backdrop === option.id ? " is-active" : ""}`}
                onClick={() => engine.setConfig({ backdrop: option.id })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Lyrics backdrop</span>
            <span className="field-hint">Used by the full-screen view.</span>
          </div>
          <div className="segmented">
            {BACKDROPS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`segment${config.lyricsBackdrop === option.id ? " is-active" : ""}`}
                onClick={() => engine.setConfig({ lyricsBackdrop: option.id })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Blur</span>
            <span className="field-hint">{config.blur}px</span>
          </div>
          <input
            className="scrub wide"
            type="range"
            min={0}
            max={140}
            step={2}
            value={config.blur}
            onChange={(event) => engine.setConfig({ blur: Number(event.target.value) })}
            style={cssVars({ "--progress": `${(config.blur / 140) * 100}%` })}
          />
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Corner radius</span>
            <span className="field-hint">{config.radius}px</span>
          </div>
          <input
            className="scrub wide"
            type="range"
            min={0}
            max={28}
            step={1}
            value={config.radius}
            onChange={(event) => engine.setConfig({ radius: Number(event.target.value) })}
            style={cssVars({ "--progress": `${(config.radius / 28) * 100}%` })}
          />
        </div>
      </section>

      <section className="panel" hidden={section !== "dj"}>
        <h2 className="panel-title">Mirage DJ</h2>
        <p className="field-hint block panel-note">
          Any OpenAI-compatible endpoint works: OpenAI, Groq, OpenRouter, DeepSeek,
          Together, or a local Ollama. The key is stored on this machine and sent
          only to the base URL below.
        </p>

        <KeyField
          slot="ai"
          label="API key"
          placeholder="sk-…"
          hint="Leave empty for a local server."
          stored={d.keys.ai}
          encrypted={d.keys.encrypted}
          onSave={(value) => dj.saveKey("ai", value)}
          onClear={() => dj.clearKey("ai")}
        />

        <div className="provider-strip">
          <span className={`provider-dot${d.config.provider ? " is-live" : ""}`} aria-hidden />
          <span className="provider-name">{provider.label}</span>
          {provider.id === "custom" ? (
            <span className="provider-note">No match - using the URL as typed</span>
          ) : (
            <span className="provider-note">Detected from your endpoint</span>
          )}
          <button
            className="provider-apply"
            type="button"
            disabled={provider.id === "custom"}
            onClick={() => {
              const applied = dj.applyProvider();
              if (applied.id !== "custom") void dj.refreshModels();
            }}
          >
            Use recommended
          </button>
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Base URL</span>
            {provider.id !== "custom" ? (
              <span className="field-hint">{provider.baseUrl}</span>
            ) : null}
          </div>
          <input
            className="text-field"
            value={d.config.baseUrl}
            placeholder="https://api.openai.com/v1"
            onChange={(event) => dj.setConfig({ baseUrl: event.target.value })}
            spellCheck={false}
          />
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Model</span>
            <span className="field-hint">
              {d.modelsLoading
                ? "Reading the catalogue…"
                : `${d.models.length} available`}
            </span>
          </div>
          <div className="model-row">
            <select
              className="text-field model-select"
              value={d.models.includes(d.config.model) ? d.config.model : "__custom"}
              onChange={(event) => {
                const value = event.target.value;
                if (value === "__custom") return;
                dj.setConfig({ model: value });
              }}
            >
              {d.models.map((id) => (
                <option key={id} value={id}>
                  {id}
                  {id === provider.recommended ? "  ·  recommended" : ""}
                </option>
              ))}
              <option value="__custom">Custom…</option>
            </select>
            <button
              className="model-refresh"
              type="button"
              title="Re-read the provider's model list"
              onClick={() => void dj.refreshModels()}
            >
              <IconRefresh size={14} />
            </button>
          </div>
          {d.models.includes(d.config.model) ? null : (
            <input
              className="text-field model-custom"
              value={d.config.model}
              placeholder={provider.recommended || "model id"}
              onChange={(event) => dj.setConfig({ model: event.target.value })}
              spellCheck={false}
            />
          )}
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Speak replies</span>
            <span className="field-hint block">
              Needs an ElevenLabs key below. Off by default.
            </span>
          </div>
          <button
            className={`switch${d.config.autoSpeak ? " is-on" : ""}`}
            type="button"
            role="switch"
            aria-checked={d.config.autoSpeak}
            onClick={() => dj.setConfig({ autoSpeak: !d.config.autoSpeak })}
          >
            <span className="switch-knob" />
          </button>
        </div>

        <KeyField
          slot="eleven"
          label="ElevenLabs key"
          placeholder="xi-…"
          hint="Only used for voice."
          stored={d.keys.eleven}
          encrypted={d.keys.encrypted}
          onSave={(value) => dj.saveKey("eleven", value)}
          onClear={() => dj.clearKey("eleven")}
        />

        <div className="field">
          <div className="field-head">
            <span className="field-label">Voice</span>
            <span className="field-hint">{d.config.voiceName || "default"}</span>
          </div>
          <div className="row-actions">
            <select
              className="select-field"
              value={d.config.voiceId}
              onChange={(event) => {
                const voice = d.voices.find((item) => item.id === event.target.value);
                dj.setConfig({
                  voiceId: event.target.value,
                  voiceName: voice?.name || "custom",
                });
              }}
            >
              <option value={d.config.voiceId}>{d.config.voiceName || "Current"}</option>
              {d.voices
                .filter((voice) => voice.id !== d.config.voiceId)
                .map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.name}
                    {voice.labels ? ` — ${voice.labels}` : ""}
                  </option>
                ))}
            </select>
            <button
              className="pill"
              type="button"
              onClick={() => void dj.refreshVoices()}
            >
              Load voices
            </button>
            <button
              className="pill"
              type="button"
              onClick={() => void dj.speak("Mirage is online. Ask me for anything.")}
            >
              Test
            </button>
          </div>
        </div>
      </section>

      <section className="panel" hidden={section !== "playback"}>
        <h2 className="panel-title">Playback</h2>
        <p className="field-hint block panel-note">
          Two decks share one audio graph, so a transition is a fader move and
          not a reload. Loudness is measured from the signal, because a
          SoundCloud transcode and a local FLAC rarely ship a gain tag.
        </p>

        <div className="row-field">
          <div>
            <span className="field-label">Crossfade</span>
            <span className="field-hint block">
              {config.crossfade
                ? `${config.crossfade}s equal-power, both at the end of a track and on a skip.`
                : "Off. Tracks change hard."}
            </span>
          </div>
          <input
            className="scrub scrub-compact"
            type="range"
            min={0}
            max={12}
            step={1}
            value={config.crossfade}
            onChange={(event) => engine.setCrossfade(Number(event.target.value))}
            style={cssVars({ "--progress": `${(config.crossfade / 12) * 100}%` })}
          />
        </div>

        <div className="row-field row-stack">
          <div>
            <span className="field-label">Loudness matching</span>
            <span className="field-hint block">
              Trim each track toward the same level as it plays. Gentle holds
              the correction to 6 dB over a long window; Tight opens it to
              9 dB and reacts faster for playlists that jump between masters.
            </span>
          </div>
          <div className="eq-profiles" role="group" aria-label="Loudness matching">
            {NORMALIZE_CHOICES.map((choice) => {
              const active = config.normalize === choice.id;
              return (
                <button
                  key={choice.id}
                  type="button"
                  className={`eq-profile${active ? " is-active" : ""}`}
                  aria-pressed={active}
                  title={choice.note}
                  onClick={() => engine.setNormalize(choice.id)}
                >
                  {choice.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Keep playing</span>
            <span className="field-hint block">
              At the end of the queue, pull the provider's own Up Next list and
              keep going. Off for an album, on for a station.
            </span>
          </div>
          <button
            className={`switch${config.autoplay ? " is-on" : ""}`}
            type="button"
            role="switch"
            aria-checked={config.autoplay}
            onClick={() => engine.setAutoplay(!config.autoplay)}
          >
            <span className="switch-knob" />
          </button>
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Equalizer</span>
            <span className="field-hint">
              {matchProfile(config.eq)?.label ?? "Custom"} · 10 bands, ±12 dB
            </span>
          </div>

          <div className="eq-profiles" role="group" aria-label="Equalizer profile">
            {EQ_PROFILES.map((profile) => {
              const active = matchProfile(config.eq)?.id === profile.id;
              return (
                <button
                  key={profile.id}
                  type="button"
                  className={`eq-profile${active ? " is-active" : ""}`}
                  aria-pressed={active}
                  title={profile.note}
                  onClick={() => engine.setEqProfile(profile.id)}
                >
                  {profile.label}
                </button>
              );
            })}
          </div>

          <div className="eq-stage">
            <div className="eq-bank">
              {EQ_LABELS.map((label, index) => {
                const gain = config.eq[index] ?? 0;
                // The fader reads like a mixer strip: the segment between 0 dB
                // and the thumb is filled, so a boost and a cut are different
                // shapes at a glance instead of the same dot in a different
                // place.
                const pos = ((gain + 12) / 24) * 100;
                const lo = Math.min(50, pos);
                const hi = Math.max(50, pos);
                return (
                  <label
                    className={`eq-band${gain === 0 ? "" : " is-lifted"}`}
                    key={label}
                    title={`${label} Hz · ${gain > 0 ? "+" : ""}${gain} dB · double-click to reset`}
                    onDoubleClick={() => engine.setEqBand(index, 0)}
                  >
                    <span className="eq-value" aria-hidden>
                      {gain > 0 ? `+${gain}` : gain}
                    </span>
                    <input
                      className="eq-slider"
                      type="range"
                      min={-12}
                      max={12}
                      step={1}
                      value={gain}
                      style={
                        {
                          "--lo": `${lo}%`,
                          "--hi": `${hi}%`,
                        } as CSSProperties
                      }
                      onChange={(event) =>
                        engine.setEqBand(index, Number(event.target.value))
                      }
                      aria-label={`${label} Hz`}
                      aria-valuetext={`${gain > 0 ? "+" : ""}${gain} dB`}
                    />
                    <span className="eq-label">{label}</span>
                  </label>
                );
              })}
            </div>
          </div>
          <div className="eq-foot">
            <span className="field-hint">
              {matchProfile(config.eq)?.note ?? "Custom curve."}
            </span>
            <button className="link-button" type="button" onClick={() => engine.resetEq()}>
              Reset
            </button>
          </div>
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Output</span>
            <span className="field-hint">Independent of the system default.</span>
          </div>
          <select
            className="text-field"
            value={config.outputDevice}
            onChange={(event) => void engine.setOutputDevice(event.target.value)}
          >
            <option value="">System default</option>
            {devices.map((device, index) => (
              <option key={device.deviceId} value={device.deviceId}>
                {device.label || `Output ${index + 1}`}
              </option>
            ))}
          </select>
        </div>
      </section>

      <section className="panel" hidden={section !== "discord"}>
        <h2 className="panel-title">Discord presence</h2>
        <p className="field-hint block panel-note">
          Mirage speaks the Discord IPC protocol directly. No library, no
          login, no setup.
        </p>

        <div className="row-field">
          <div>
            <span className="field-label">Show what I'm playing</span>
            <span className="field-hint block">
              {rpcCfg.enabled
                ? rpcStatus.connected
                  ? "Connected. The card appears the moment a track starts."
                  : rpcStatus.detail || "Waiting for Discord."
                : "Off."}
            </span>
          </div>
          <button
            className={`switch${rpcCfg.enabled ? " is-on" : ""}`}
            type="button"
            role="switch"
            aria-checked={rpcCfg.enabled}
            onClick={() => setRpc({ enabled: !rpcCfg.enabled })}
          >
            <span className="switch-knob" />
          </button>
        </div>

        <details className="disclosure">
          <summary className="disclosure-summary">Custom application</summary>
          <div className="field">
            <div className="field-head">
              <span className="field-label">Application ID</span>
              <span className="field-hint">blank uses the built-in one</span>
            </div>
            <input
              className="text-field"
              value={rpcCfg.clientId}
              placeholder="built-in"
              onChange={(event) => setRpc({ clientId: event.target.value })}
              spellCheck={false}
            />
          </div>
        </details>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Line 1</span>
            <span className="field-hint">{"{title} {artist} {album}"}</span>
          </div>
          <input
            className="text-field"
            value={rpcCfg.detailsTemplate}
            onChange={(event) => setRpc({ detailsTemplate: event.target.value })}
            spellCheck={false}
          />
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Line 2</span>
            <span className="field-hint">{"{artist} {source}"}</span>
          </div>
          <input
            className="text-field"
            value={rpcCfg.stateTemplate}
            onChange={(event) => setRpc({ stateTemplate: event.target.value })}
            spellCheck={false}
          />
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Elapsed timer</span>
            <span className="field-hint block">Counts up from the playhead.</span>
          </div>
          <button
            className={`switch${rpcCfg.showTimestamps ? " is-on" : ""}`}
            type="button"
            role="switch"
            aria-checked={rpcCfg.showTimestamps}
            onClick={() => setRpc({ showTimestamps: !rpcCfg.showTimestamps })}
          >
            <span className="switch-knob" />
          </button>
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Cover art</span>
            <span className="field-hint block">
              Send the resolved album cover instead of the app mark.
            </span>
          </div>
          <button
            className={`switch${rpcCfg.largeImage === "album" ? " is-on" : ""}`}
            type="button"
            role="switch"
            aria-checked={rpcCfg.largeImage === "album"}
            onClick={() =>
              setRpc({ largeImage: rpcCfg.largeImage === "album" ? "app" : "album" })
            }
          >
            <span className="switch-knob" />
          </button>
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Source button</span>
            <span className="field-hint block">
              A "Listen on …" link under the card. Discord allows two; one is enough.
            </span>
          </div>
          <button
            className={`switch${rpcCfg.showButtons ? " is-on" : ""}`}
            type="button"
            role="switch"
            aria-checked={rpcCfg.showButtons}
            onClick={() => setRpc({ showButtons: !rpcCfg.showButtons })}
          >
            <span className="switch-knob" />
          </button>
        </div>
      </section>

      <section className="panel" hidden={section !== "behaviour"}>
        <h2 className="panel-title">Behaviour</h2>

        <div className="row-field">
          <div>
            <span className="field-label">Accent from cover</span>
            <span className="field-hint block">
              Sample the artwork and tint the shell with it. Off uses a fixed hue.
            </span>
          </div>
          <button
            className={`switch${config.accentFromArt ? " is-on" : ""}`}
            type="button"
            role="switch"
            aria-checked={config.accentFromArt}
            onClick={() => engine.setConfig({ accentFromArt: !config.accentFromArt })}
          >
            <span className="switch-knob" />
          </button>
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Motion</span>
            <span className="field-hint block">
              Hover lift, cover drift, sweeping light on track change.
            </span>
          </div>
          <button
            className={`switch${config.motion ? " is-on" : ""}`}
            type="button"
            role="switch"
            aria-checked={config.motion}
            onClick={() => engine.setConfig({ motion: !config.motion })}
          >
            <span className="switch-knob" />
          </button>
        </div>
      </section>

      <section className="panel" hidden={section !== "data"}>
        <h2 className="panel-title">Data</h2>

        <div className="row-field">
          <div>
            <span className="field-label">History and saved</span>
            <span className="field-hint block">
              {recent.length} played, {liked.length} saved. Stored locally.
            </span>
          </div>
          <button className="pill" type="button" onClick={() => engine.clearHistory()}>
            Clear
          </button>
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Engine</span>
            <span className="field-hint block">yt-dlp {engineVersion}</span>
          </div>
          <span className="badge">ready</span>
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Lyrics</span>
            <span className="field-hint block">
              LRCLIB, NetEase, Kugou and lyrics.ovh are asked together. The synced
              sheet whose last line lands nearest the end of the track wins.
            </span>
          </div>
          <span className="badge">4 providers</span>
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Artwork</span>
            <span className="field-hint block">
              Deezer, iTunes and Cover Art Archive, scored against title, artist
              and duration before a square cover replaces the video thumbnail.
            </span>
          </div>
          <span className="badge">3 providers</span>
        </div>
      </section>

      <section className="panel panel-quiet" hidden={section !== "about"}>
        <h2 className="panel-title">
          Mirage Desktop{appVersion ? ` ${appVersion}` : ""}
        </h2>
        <p className="field-hint block">
          A BitChord-shaped player for the desktop: YouTube Music, SoundCloud and
          local files in one queue, with a DJ that can drive it. MIT licensed.
        </p>

        {runtime && (
          <dl className="diag about-runtime">
            <div className="diag-row">
              <dt>Electron</dt>
              <dd className="mono">{runtime.electron}</dd>
            </div>
            <div className="diag-row">
              <dt>Chromium</dt>
              <dd className="mono">{runtime.chromium}</dd>
            </div>
            <div className="diag-row">
              <dt>Node</dt>
              <dd className="mono">{runtime.node}</dd>
            </div>
          </dl>
        )}

        <div className="about-links">
          <button
            className="about-link"
            type="button"
            onClick={() => void window.mirage.openUrl("https://github.com/x4nzz/Mirage-Desktop")}
          >
            Source
          </button>
          <button
            className="about-link"
            type="button"
            onClick={() =>
              void window.mirage.openUrl("https://github.com/x4nzz/Mirage-Desktop/issues")
            }
          >
            Report a problem
          </button>
          <button
            className="about-link"
            type="button"
            onClick={() =>
              void window.mirage.openUrl(
                "https://github.com/x4nzz/Mirage-Desktop/blob/main/LICENSE"
              )
            }
          >
            License
          </button>
        </div>
      </section>
        </div>
      </div>
    </div>
  );
}
