import Peer, { type DataConnection } from "peerjs";
import type { ArenaState } from "./arena";
import type { Direction } from "./game";

const PEER_PREFIX = "snake-nikhil-arena-";
const ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

export type NetworkRole = "host" | "guest";

export type NetworkStatus =
  | "disconnected"
  | "connecting"
  | "hosting"
  | "connected"
  | "error";

export type ClientToHostMessage =
  | { readonly type: "join"; readonly name: string }
  | { readonly type: "dir"; readonly dir: Direction }
  | { readonly type: "respawn" };

export type HostToClientMessage =
  | { readonly type: "welcome"; readonly playerId: string; readonly roomCode: string }
  | { readonly type: "state"; readonly state: ArenaState }
  | { readonly type: "host-closed" }
  | { readonly type: "error"; readonly message: string };

/** Generate a short readable 4-character room code. */
export function generateRoomCode(rng: () => number = Math.random): string {
  let code = "";
  for (let i = 0; i < 4; i++) {
    const idx = Math.min(
      ROOM_CHARS.length - 1,
      Math.floor(rng() * ROOM_CHARS.length),
    );
    code += ROOM_CHARS[idx];
  }
  return code;
}

/** Normalize user-entered room codes (strip spaces/prefix, uppercase). */
export function normalizeRoomCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

/** Build a shareable invite URL containing `?room=XXXX`. */
export function buildInviteUrl(roomCode: string): string {
  const url = new URL(window.location.href);
  url.searchParams.set("room", roomCode);
  return url.toString();
}

export interface HostCallbacks {
  readonly onReady: (roomCode: string) => void;
  readonly onStatusChange: (status: NetworkStatus, detail?: string) => void;
  readonly onGuestJoin: (guestId: string, name: string) => void;
  readonly onGuestLeave: (guestId: string) => void;
  readonly onGuestInput: (guestId: string, dir: Direction) => void;
  readonly onGuestRespawn: (guestId: string) => void;
}

export interface GuestCallbacks {
  readonly onStatusChange: (status: NetworkStatus, detail?: string) => void;
  readonly onWelcome: (playerId: string, roomCode: string) => void;
  readonly onSnapshot: (state: ArenaState) => void;
  readonly onHostClosed: () => void;
}

function createPeerInstance(peerId?: string): Peer {
  const options = {
    debug: 0,
    config: { iceServers: ICE_SERVERS },
  };
  return peerId ? new Peer(peerId, options) : new Peer(options);
}

/** Host controller managing incoming WebRTC guest connections and state broadcasts. */
export class HostRoomController {
  private peer: Peer | null = null;
  private readonly connections = new Map<string, DataConnection>();
  readonly roomCode: string;
  private readonly callbacks: HostCallbacks;
  private closed = false;

  constructor(callbacks: HostCallbacks, roomCode = generateRoomCode()) {
    this.callbacks = callbacks;
    this.roomCode = roomCode;
  }

  start(): void {
    this.callbacks.onStatusChange("connecting", `Creating room ${this.roomCode}...`);
    const peer = createPeerInstance(`${PEER_PREFIX}${this.roomCode}`);
    this.peer = peer;

    peer.on("open", () => {
      if (this.closed) {
        return;
      }
      this.callbacks.onStatusChange("hosting", `Room ${this.roomCode} live`);
      this.callbacks.onReady(this.roomCode);
    });

    peer.on("connection", (conn) => {
      if (this.closed) {
        conn.close();
        return;
      }
      const guestId = conn.peer;

      conn.on("open", () => {
        this.connections.set(guestId, conn);
        this.sendTo(conn, {
          type: "welcome",
          playerId: guestId,
          roomCode: this.roomCode,
        });
      });

      conn.on("data", (raw) => {
        const msg = raw as ClientToHostMessage | undefined;
        if (!msg || typeof msg !== "object") {
          return;
        }
        if (msg.type === "join") {
          this.callbacks.onGuestJoin(guestId, msg.name);
        } else if (msg.type === "dir") {
          this.callbacks.onGuestInput(guestId, msg.dir);
        } else if (msg.type === "respawn") {
          this.callbacks.onGuestRespawn(guestId);
        }
      });

      const handleDisconnect = () => {
        if (this.connections.delete(guestId)) {
          this.callbacks.onGuestLeave(guestId);
        }
      };

      conn.on("close", handleDisconnect);
      conn.on("error", handleDisconnect);
    });

    peer.on("error", (err) => {
      if (this.closed) {
        return;
      }
      this.callbacks.onStatusChange("error", err.message || "Room connection error");
    });
  }

  broadcastState(state: ArenaState): void {
    const payload: HostToClientMessage = { type: "state", state };
    for (const conn of this.connections.values()) {
      if (conn.open) {
        this.sendTo(conn, payload);
      }
    }
  }

  private sendTo(conn: DataConnection, message: HostToClientMessage): void {
    try {
      conn.send(message);
    } catch {
      // Ignore transient send errors; close handler cleans up disconnected peers.
    }
  }

  destroy(): void {
    this.closed = true;
    for (const conn of this.connections.values()) {
      if (conn.open) {
        this.sendTo(conn, { type: "host-closed" });
      }
      conn.close();
    }
    this.connections.clear();
    this.peer?.destroy();
    this.peer = null;
    this.callbacks.onStatusChange("disconnected");
  }
}

/** Guest controller connecting to a Host's WebRTC room and forwarding local inputs. */
export class GuestRoomController {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private readonly roomCode: string;
  private readonly playerName: string;
  private readonly callbacks: GuestCallbacks;
  private closed = false;

  constructor(roomCode: string, playerName: string, callbacks: GuestCallbacks) {
    this.roomCode = normalizeRoomCode(roomCode);
    this.playerName = playerName;
    this.callbacks = callbacks;
  }

  connect(): void {
    if (!this.roomCode) {
      this.callbacks.onStatusChange("error", "Enter a valid room code");
      return;
    }

    this.callbacks.onStatusChange("connecting", `Joining room ${this.roomCode}...`);
    const peer = createPeerInstance();
    this.peer = peer;

    peer.on("open", () => {
      if (this.closed) {
        return;
      }
      const conn = peer.connect(`${PEER_PREFIX}${this.roomCode}`, {
        reliable: true,
      });
      this.conn = conn;

      conn.on("open", () => {
        if (this.closed) {
          return;
        }
        this.callbacks.onStatusChange("connected", `Joined room ${this.roomCode}`);
        this.send({ type: "join", name: this.playerName });
      });

      conn.on("data", (raw) => {
        const msg = raw as HostToClientMessage | undefined;
        if (!msg || typeof msg !== "object") {
          return;
        }
        if (msg.type === "welcome") {
          this.callbacks.onWelcome(msg.playerId, msg.roomCode);
        } else if (msg.type === "state") {
          this.callbacks.onSnapshot(msg.state);
        } else if (msg.type === "host-closed") {
          this.callbacks.onHostClosed();
        } else if (msg.type === "error") {
          this.callbacks.onStatusChange("error", msg.message);
        }
      });

      conn.on("close", () => {
        if (!this.closed) {
          this.callbacks.onHostClosed();
        }
      });

      conn.on("error", (err) => {
        if (!this.closed) {
          this.callbacks.onStatusChange("error", err.message || "Connection lost");
        }
      });
    });

    peer.on("error", (err) => {
      if (this.closed) {
        return;
      }
      this.callbacks.onStatusChange(
        "error",
        err.type === "peer-unavailable"
          ? `Room ${this.roomCode} not found`
          : err.message || "Failed to connect",
      );
    });
  }

  sendDirection(dir: Direction): void {
    this.send({ type: "dir", dir });
  }

  sendRespawn(): void {
    this.send({ type: "respawn" });
  }

  private send(message: ClientToHostMessage): void {
    if (this.conn?.open) {
      try {
        this.conn.send(message);
      } catch {
        // Ignore transient write errors on closing sockets.
      }
    }
  }

  destroy(): void {
    this.closed = true;
    this.conn?.close();
    this.conn = null;
    this.peer?.destroy();
    this.peer = null;
    this.callbacks.onStatusChange("disconnected");
  }
}
