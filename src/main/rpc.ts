import { createConnection, type Socket } from "node:net";
import { join } from "node:path";

/**
 * Discord Rich Presence, spoken directly.
 *
 * Discord listens on a local named pipe and speaks a four-byte-header JSON
 * frame protocol. There is no HTTP, no OAuth round trip, no dependency worth
 * installing - a `net.Socket` and a length prefix are the entire transport.
 * The libraries that wrap this exist because people do not want to read the
 * spec; the spec is forty lines.
 *
 * Frame layout, little-endian:
 *
 *   [ op : uint32 ][ length : uint32 ][ utf-8 json : length bytes ]
 *
 * ops: 0 handshake, 1 frame, 2 close, 3 ping, 4 pong.
 *
 * Discord only speaks to a client that is running, and it re-creates the pipe
 * on every restart, so the connection is disposable: when it drops we back
 * off and try again rather than treating it as an error.
 */

const OPS = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 } as const;

/** How many pipes to probe. Discord exposes one per running client. */
const PIPE_COUNT = 10;

export interface Activity {
  details?: string;
  state?: string;
  /** epoch ms; Discord renders the elapsed timer from it */
  startTimestamp?: number;
  endTimestamp?: number;
  largeImage?: string;
  largeText?: string;
  smallImage?: string;
  smallText?: string;
  buttons?: { label: string; url: string }[];
}

export interface RpcStatus {
  connected: boolean;
  /** what Discord said, or why we could not reach it */
  detail: string;
}

type Listener = (status: RpcStatus) => void;

function pipePath(index: number): string {
  // Windows named pipes live in the kernel object namespace, not on disk.
  // The `\\?\pipe\` prefix is how you address one without a drive letter.
  return process.platform === "win32"
    ? `\\\\?\\pipe\\discord-ipc-${index}`
    : join(process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || "/tmp", `discord-ipc-${index}`);
}

function frame(op: number, payload: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const header = Buffer.alloc(8);
  header.writeUInt32LE(op, 0);
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

export class DiscordRpc {
  private socket: Socket | null = null;
  private clientId = "";
  private connected = false;
  private detail = "Not connected";
  private listeners = new Set<Listener>();
  private retryTimer: NodeJS.Timeout | null = null;
  private retryDelay = 5_000;
  private wanted = false;
  private pending: Activity | null = null;
  private nonce = 0;
  private buffer: Buffer = Buffer.alloc(0);

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.status());
    return () => this.listeners.delete(listener);
  }

  status(): RpcStatus {
    return { connected: this.connected, detail: this.detail };
  }

  private emit(): void {
    const status = this.status();
    for (const listener of this.listeners) listener(status);
  }

  /**
   * Turn presence on for a given Discord application. The client id is the
   * app's snowflake - the same one whose name and art assets show in the
   * card - so it belongs in settings, not in a constant here.
   */
  start(clientId: string): void {
    const trimmed = clientId.trim();
    if (!/^\d{15,25}$/.test(trimmed)) {
      this.detail = "Application ID must be a Discord snowflake";
      this.connected = false;
      this.emit();
      return;
    }

    this.wanted = true;
    if (this.clientId !== trimmed) {
      this.clientId = trimmed;
      this.disconnect();
    }
    if (!this.socket) this.connect(0);
  }

  stop(): void {
    this.wanted = false;
    this.disconnect();
    this.detail = "Off";
    this.emit();
  }

  /** Push the current activity. Safe to call before a socket exists. */
  setActivity(activity: Activity | null): void {
    this.pending = activity;
    if (this.connected && activity) this.sendActivity(activity);
    if (this.connected && !activity) this.clearActivity();
  }

  private connect(index: number): void {
    if (!this.wanted) return;
    if (index >= PIPE_COUNT) {
      this.detail = "Discord is not running";
      this.connected = false;
      this.emit();
      this.scheduleRetry();
      return;
    }

    const socket = createConnection(pipePath(index));
    let settled = false;

    socket.once("connect", () => {
      settled = true;
      this.socket = socket;
      this.buffer = Buffer.alloc(0);
      socket.write(frame(OPS.HANDSHAKE, { v: 1, client_id: this.clientId }));
    });

    socket.on("data", (chunk) => this.onData(chunk));

    socket.on("error", () => {
      // a missing pipe is the normal case for index 0..9 - keep probing
      if (!settled) {
        socket.destroy();
        this.connect(index + 1);
      }
    });

    socket.on("close", () => {
      if (this.socket === socket) {
        this.socket = null;
        this.connected = false;
        this.detail = "Disconnected";
        this.emit();
        this.scheduleRetry();
      }
    });
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);

    while (this.buffer.length >= 8) {
      const op = this.buffer.readUInt32LE(0);
      const length = this.buffer.readUInt32LE(4);
      // a corrupted length would otherwise buffer forever
      if (length > 8 * 1024 * 1024) {
        this.disconnect();
        return;
      }
      if (this.buffer.length < 8 + length) return;

      const body = this.buffer.subarray(8, 8 + length).toString("utf8");
      this.buffer = this.buffer.subarray(8 + length);

      let payload: { cmd?: string; evt?: string; data?: { message?: string } } = {};
      try {
        payload = JSON.parse(body);
      } catch {
        continue;
      }

      if (op === OPS.PING) {
        this.socket?.write(frame(OPS.PONG, payload));
        continue;
      }

      if (op === OPS.CLOSE) {
        this.disconnect();
        return;
      }

      // the handshake reply is the first READY, which has no cmd
      if (payload.cmd === "DISPATCH" && payload.evt === "READY") {
        this.connected = true;
        this.detail = "Connected";
        this.retryDelay = 5_000;
        this.emit();
        if (this.pending) this.sendActivity(this.pending);
      }
    }
  }

  private sendActivity(activity: Activity): void {
    const payload: Record<string, unknown> = {};

    if (activity.details) payload.details = activity.details.slice(0, 128);
    if (activity.state) payload.state = activity.state.slice(0, 128);

    if (activity.startTimestamp || activity.endTimestamp) {
      payload.timestamps = {
        ...(activity.startTimestamp ? { start: activity.startTimestamp } : {}),
        ...(activity.endTimestamp ? { end: activity.endTimestamp } : {}),
      };
    }

    if (activity.largeImage) {
      // Discord accepts an https URL in large_image for RPC; it proxies the
      // image itself, so album art works without uploading an asset.
      payload.assets = {
        large_image: activity.largeImage,
        large_text: (activity.largeText || "").slice(0, 128),
        ...(activity.smallImage ? { small_image: activity.smallImage } : {}),
        ...(activity.smallText ? { small_text: activity.smallText.slice(0, 128) } : {}),
      };
    }

    if (activity.buttons?.length) {
      payload.buttons = activity.buttons.slice(0, 2);
    }

    this.nonce += 1;
    this.socket?.write(
      frame(OPS.FRAME, {
        cmd: "SET_ACTIVITY",
        args: { pid: process.pid, activity: payload },
        nonce: `mirage-${this.nonce}`,
      })
    );
  }

  private clearActivity(): void {
    this.nonce += 1;
    this.socket?.write(
      frame(OPS.FRAME, {
        cmd: "SET_ACTIVITY",
        args: { pid: process.pid },
        nonce: `mirage-${this.nonce}`,
      })
    );
  }

  private scheduleRetry(): void {
    if (!this.wanted || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.wanted && !this.socket) this.connect(0);
      // back off to a minute; a Discord that is not installed should not be
      // probed ten times a second for the life of the app
      this.retryDelay = Math.min(this.retryDelay * 2, 60_000);
    }, this.retryDelay);
  }

  private disconnect(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const socket = this.socket;
    this.socket = null;
    this.connected = false;
    if (socket) {
      try {
        socket.end();
        socket.destroy();
      } catch {
        // already gone
      }
    }
  }
}

export const rpc = new DiscordRpc();
