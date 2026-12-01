import {
  addSnakeToArena,
  createArenaState,
  DEFAULT_ARENA_CONFIG,
  getSnakePalette,
  queueArenaDirection,
  removeSnakeFromArena,
  respawnSnake,
  stepArena,
  type ArenaConfig,
  type ArenaState,
  type FoodPellet,
  type SnakePalette,
  type SnakePlayer,
} from "./arena";
import { FireBombEffectSystem } from "./effects";
import {
  createInitialState,
  DEFAULT_CONFIG,
  getTickIntervalMs,
  loadHighScore,
  queueDirection,
  saveHighScore,
  stepGame,
  type Direction,
  type GameConfig,
  type GameState,
  type GameStatus,
  type Point,
} from "./game";
import {
  buildInviteUrl,
  GuestRoomController,
  HostRoomController,
  normalizeRoomCode,
  type NetworkStatus,
} from "./network";
import { SoundManager } from "./sound";

type AppMode = "solo" | "local2p" | "online";

const WASD_TO_DIRECTION: Record<string, Direction> = {
  w: "up",
  W: "up",
  s: "down",
  S: "down",
  a: "left",
  A: "left",
  d: "right",
  D: "right",
};

const ARROWS_TO_DIRECTION: Record<string, Direction> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

const EYE_OFFSETS: Record<Direction, readonly [Point, Point]> = {
  up: [
    { x: 0.28, y: 0.28 },
    { x: 0.72, y: 0.28 },
  ],
  down: [
    { x: 0.28, y: 0.72 },
    { x: 0.72, y: 0.72 },
  ],
  left: [
    { x: 0.28, y: 0.28 },
    { x: 0.28, y: 0.72 },
  ],
  right: [
    { x: 0.72, y: 0.28 },
    { x: 0.72, y: 0.72 },
  ],
};

interface OverlayCopy {
  readonly title: string;
  readonly subtitle: (score: number) => string;
  readonly button: string;
  readonly titleClass: string;
}

const SOLO_OVERLAY_COPY: Record<Exclude<GameStatus, "running">, OverlayCopy> = {
  idle: {
    title: "Ready to Play",
    subtitle: () => "Use Arrow keys or WASD to move. Press Space or P to pause.",
    button: "Start Game",
    titleClass: "",
  },
  paused: {
    title: "Paused",
    subtitle: (score) => `Current score: ${score}. Press Space or P to resume.`,
    button: "Resume",
    titleClass: "",
  },
  gameover: {
    title: "Game Over",
    subtitle: (score) => `Final score: ${score}. Press R or Enter to play again.`,
    button: "Play Again",
    titleClass: "gameover",
  },
  won: {
    title: "Board Cleared!",
    subtitle: (score) => `Perfect run! Final score: ${score}.`,
    button: "Play Again",
    titleClass: "won",
  },
};

function requireElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required element #${id}`);
  }
  return el as T;
}

const canvas = requireElement<HTMLCanvasElement>("game-canvas");
const ctx = canvas.getContext("2d");
if (!ctx) {
  throw new Error("2D canvas context is unavailable");
}

const soundBtn = requireElement<HTMLButtonElement>("sound-btn");
const wallModeBtn = requireElement<HTMLButtonElement>("wall-mode-btn");
const soloHudEl = requireElement<HTMLElement>("solo-hud");
const scoreEl = requireElement<HTMLElement>("score-value");
const highScoreEl = requireElement<HTMLElement>("high-score-value");
const levelEl = requireElement<HTMLElement>("level-value");
const onlinePanelEl = requireElement<HTMLElement>("online-panel");
const playerNameInput = requireElement<HTMLInputElement>("player-name-input");
const hostRoomBtn = requireElement<HTMLButtonElement>("host-room-btn");
const joinControlsEl = requireElement<HTMLElement>("join-controls");
const roomCodeInput = requireElement<HTMLInputElement>("room-code-input");
const joinRoomBtn = requireElement<HTMLButtonElement>("join-room-btn");
const roomActiveBarEl = requireElement<HTMLElement>("room-active-bar");
const activeRoomCodeEl = requireElement<HTMLElement>("active-room-code");
const copyInviteBtn = requireElement<HTMLButtonElement>("copy-invite-btn");
const leaveRoomBtn = requireElement<HTMLButtonElement>("leave-room-btn");
const networkStatusEl = requireElement<HTMLElement>("network-status-text");
const arenaScoreboardEl = requireElement<HTMLElement>("arena-scoreboard");
const playersListEl = requireElement<HTMLElement>("players-list");
const respawnBtn = requireElement<HTMLButtonElement>("respawn-btn");
const arenaResetBtn = requireElement<HTMLButtonElement>("arena-reset-btn");
const overlayEl = requireElement<HTMLElement>("overlay");
const overlayTitleEl = requireElement<HTMLElement>("overlay-title");
const overlaySubtitleEl = requireElement<HTMLElement>("overlay-subtitle");
const overlayActionBtn = requireElement<HTMLButtonElement>("overlay-action-btn");
const touchPauseBtn = requireElement<HTMLButtonElement>("touch-pause-btn");
const controlsHintEl = requireElement<HTMLElement>("controls-hint");
const modeTabs = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-mode]"),
);

const LOGICAL_BOARD_PX = 480;
const fireBombs = new FireBombEffectSystem();
const sound = new SoundManager();

let appMode: AppMode = "solo";
let wrapWalls = false;

// Solo state
let soloConfig: GameConfig = { ...DEFAULT_CONFIG, wrapWalls };
let soloState: GameState = createInitialState(soloConfig);
let highScore = loadHighScore();

// Arena state (used for Local 2P and Online Host/Guest)
let arenaConfig: ArenaConfig = { ...DEFAULT_ARENA_CONFIG, wrapWalls };
let arenaState: ArenaState = createArenaState(arenaConfig);
let localPlayerId = "p1";
let lastProcessedArenaTick = -1;

// Networking state
let hostController: HostRoomController | null = null;
let guestController: GuestRoomController | null = null;
let networkStatus: NetworkStatus = "disconnected";
let currentRoomCode = "";

let accumulatorMs = 0;
let lastFrameMs = performance.now();

function configureCanvasScale(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = LOGICAL_BOARD_PX * dpr;
  canvas.height = LOGICAL_BOARD_PX * dpr;
  ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function getLevel(score: number): number {
  return 1 + Math.floor(score / (soloConfig.pointsPerFood * 3));
}

function syncSoundUi(): void {
  const muted = sound.isMuted();
  soundBtn.textContent = muted ? "Sound: Muted" : "Sound: On";
  soundBtn.setAttribute("aria-pressed", String(muted));
}

function syncWallModeUi(): void {
  wallModeBtn.textContent = wrapWalls ? "Walls: Wrap" : "Walls: Solid";
  wallModeBtn.setAttribute("aria-pressed", String(wrapWalls));
  wallModeBtn.disabled = appMode === "online" && guestController !== null;
}

function setNetworkStatus(status: NetworkStatus, message?: string): void {
  networkStatus = status;
  networkStatusEl.className = "network-status";
  if (status === "error") {
    networkStatusEl.classList.add("error");
  } else if (status === "hosting" || status === "connected") {
    networkStatusEl.classList.add("ok");
  }
  networkStatusEl.textContent =
    message ?? "Host a room or enter a room code to play online.";

  const inRoom = hostController !== null || guestController !== null;
  joinControlsEl.classList.toggle("hidden", inRoom);
  roomActiveBarEl.classList.toggle("hidden", !inRoom);
  hostRoomBtn.disabled = inRoom;
  playerNameInput.disabled = inRoom;
  if (inRoom && currentRoomCode) {
    activeRoomCodeEl.textContent = currentRoomCode;
  }
  syncWallModeUi();
}

function syncHighScore(): void {
  if (soloState.score > highScore) {
    highScore = soloState.score;
    saveHighScore(highScore);
  }
}

function buildLocal2PArena(): ArenaState {
  let next = createArenaState({ ...arenaConfig, wrapWalls });
  next = addSnakeToArena(next, "p1", "Player 1 (WASD)", Math.random, 0);
  next = addSnakeToArena(next, "p2", "Player 2 (Arrows)", Math.random, 1);
  return next;
}

function buildOnlineHostArena(): ArenaState {
  let next = createArenaState({ ...arenaConfig, wrapWalls });
  const hostName = playerNameInput.value.trim() || "Host";
  next = addSnakeToArena(next, "host", hostName, Math.random, 0);
  return next;
}

function disconnectOnline(): void {
  hostController?.destroy();
  hostController = null;
  guestController?.destroy();
  guestController = null;
  currentRoomCode = "";
  setNetworkStatus("disconnected");
}

function processArenaEvents(state: ArenaState): void {
  if (state.tick <= lastProcessedArenaTick) {
    return;
  }
  lastProcessedArenaTick = state.tick;
  const cellSize = LOGICAL_BOARD_PX / state.config.gridSize;

  if (state.lastEatEvents.length > 0) {
    for (const ev of state.lastEatEvents) {
      fireBombs.trigger(ev.x, ev.y, cellSize, ev.color);
    }
    sound.playFireBombEat();
  }

  if (state.lastDeathEvents.length > 0) {
    sound.playDeath();
  }
}

function renderScoreboard(): void {
  playersListEl.replaceChildren();
  const sorted = [...arenaState.snakes].sort((a, b) => b.score - a.score);

  for (const snake of sorted) {
    const palette = getSnakePalette(snake.colorIndex);
    const li = document.createElement("li");
    li.className = snake.alive ? "player-row" : "player-row dead";

    const identity = document.createElement("div");
    identity.className = "player-identity";

    const swatch = document.createElement("span");
    swatch.className = "color-swatch";
    swatch.style.background = palette.headHex;
    swatch.style.boxShadow = `0 0 8px ${palette.glowRgba}`;

    const nameSpan = document.createElement("span");
    nameSpan.className = "player-name";
    nameSpan.textContent =
      snake.id === localPlayerId && appMode === "online"
        ? `${snake.name} (You)`
        : snake.name;

    identity.append(swatch, nameSpan);

    const stats = document.createElement("div");
    stats.className = "player-stats";

    const scoreSpan = document.createElement("span");
    scoreSpan.className = "player-score";
    scoreSpan.textContent = String(snake.score);

    const statusTag = document.createElement("span");
    statusTag.className = snake.alive ? "status-tag" : "status-tag dead";
    statusTag.textContent = snake.alive ? "Alive" : "Out";

    stats.append(scoreSpan, statusTag);
    li.append(identity, stats);
    playersListEl.append(li);
  }

  const showRespawn =
    arenaState.status === "running" &&
    ((appMode === "local2p" && arenaState.snakes.some((s) => !s.alive)) ||
      (appMode === "online" &&
        arenaState.snakes.some((s) => s.id === localPlayerId && !s.alive)));

  respawnBtn.classList.toggle("hidden", !showRespawn);
  arenaResetBtn.classList.toggle(
    "hidden",
    appMode === "online" && guestController !== null,
  );
}

function syncUi(): void {
  for (const tab of modeTabs) {
    tab.classList.toggle("active", tab.dataset.mode === appMode);
  }

  const isSolo = appMode === "solo";
  soloHudEl.classList.toggle("hidden", !isSolo);
  arenaScoreboardEl.classList.toggle("hidden", isSolo);
  onlinePanelEl.classList.toggle("hidden", appMode !== "online");
  syncWallModeUi();

  if (appMode === "solo") {
    controlsHintEl.innerHTML =
      "<kbd>&uarr;&darr;&larr;&rarr;</kbd> or <kbd>WASD</kbd> Move &middot; <kbd>Space</kbd>/<kbd>P</kbd> Pause &middot; <kbd>R</kbd> Restart";
    scoreEl.textContent = String(soloState.score);
    highScoreEl.textContent = String(highScore);
    levelEl.textContent = String(getLevel(soloState.score));

    if (soloState.status === "running") {
      overlayEl.classList.add("hidden");
      return;
    }

    const copy = SOLO_OVERLAY_COPY[soloState.status];
    overlayTitleEl.textContent = copy.title;
    overlayTitleEl.className = copy.titleClass
      ? `overlay-title ${copy.titleClass}`
      : "overlay-title";
    overlaySubtitleEl.textContent = copy.subtitle(soloState.score);
    overlayActionBtn.textContent = copy.button;
    overlayEl.classList.remove("hidden");
    return;
  }

  if (appMode === "local2p") {
    controlsHintEl.innerHTML =
      "P1: <kbd>WASD</kbd> &middot; P2: <kbd>&uarr;&darr;&larr;&rarr;</kbd> &middot; <kbd>Space</kbd> Pause &middot; <kbd>R</kbd> New Match";
  } else {
    controlsHintEl.innerHTML =
      "<kbd>&uarr;&darr;&larr;&rarr;</kbd> or <kbd>WASD</kbd> Steer &middot; Hit bodies drop food loot!";
  }

  renderScoreboard();

  if (appMode === "online" && !hostController && !guestController) {
    overlayTitleEl.textContent = "Online Arena";
    overlayTitleEl.className = "overlay-title";
    overlaySubtitleEl.textContent =
      "Host a room to invite friends, or join an existing room code above.";
    overlayActionBtn.textContent = "Host Room";
    overlayEl.classList.remove("hidden");
    return;
  }

  if (appMode === "online" && guestController) {
    if (networkStatus !== "connected") {
      overlayTitleEl.textContent =
        networkStatus === "error" ? "Connection Failed" : "Connecting...";
      overlayTitleEl.className =
        networkStatus === "error" ? "overlay-title gameover" : "overlay-title";
      overlaySubtitleEl.textContent = networkStatusEl.textContent ?? "";
      overlayActionBtn.textContent = "Leave Room";
      overlayEl.classList.remove("hidden");
      return;
    }
    if (arenaState.status === "lobby") {
      overlayTitleEl.textContent = "Waiting for Host";
      overlayTitleEl.className = "overlay-title";
      overlaySubtitleEl.textContent =
        "Connected! Waiting for the host to start the arena.";
      overlayActionBtn.textContent = "Ready";
      overlayEl.classList.remove("hidden");
      return;
    }
    overlayEl.classList.add("hidden");
    return;
  }

  if (arenaState.status === "running") {
    overlayEl.classList.add("hidden");
    return;
  }

  overlayTitleEl.textContent =
    arenaState.status === "paused" ? "Arena Paused" : "Arena Ready";
  overlayTitleEl.className = "overlay-title";
  overlaySubtitleEl.textContent =
    appMode === "local2p"
      ? "P1 uses WASD, P2 uses Arrow keys. Hit another snake's body to drop food!"
      : `Room ${currentRoomCode}: ${arenaState.snakes.length} player(s) joined. Start when ready!`;
  overlayActionBtn.textContent =
    arenaState.status === "paused" ? "Resume Arena" : "Start Arena";
  overlayEl.classList.remove("hidden");
}

function switchMode(nextMode: AppMode): void {
  if (appMode === nextMode) {
    return;
  }
  if (appMode === "online") {
    disconnectOnline();
  }
  appMode = nextMode;
  fireBombs.clear();
  accumulatorMs = 0;
  lastProcessedArenaTick = -1;

  if (nextMode === "solo") {
    soloConfig = { ...DEFAULT_CONFIG, wrapWalls };
    soloState = createInitialState(soloConfig);
  } else if (nextMode === "local2p") {
    arenaConfig = { ...DEFAULT_ARENA_CONFIG, wrapWalls };
    arenaState = buildLocal2PArena();
  } else {
    arenaConfig = { ...DEFAULT_ARENA_CONFIG, wrapWalls };
    arenaState = createArenaState(arenaConfig);
  }
  syncUi();
}

function startSoloGame(): void {
  if (soloState.status === "gameover" || soloState.status === "won") {
    soloState = createInitialState(soloConfig);
    fireBombs.clear();
  }
  soloState = { ...soloState, status: "running" };
  accumulatorMs = 0;
  sound.playStart();
  syncUi();
}

function restartSoloGame(): void {
  soloState = { ...createInitialState(soloConfig), status: "running" };
  fireBombs.clear();
  accumulatorMs = 0;
  sound.playStart();
  syncUi();
}

function startOrResumeArena(): void {
  if (appMode === "online" && guestController) {
    return;
  }
  arenaState = { ...arenaState, status: "running" };
  accumulatorMs = 0;
  sound.playStart();
  hostController?.broadcastState(arenaState);
  syncUi();
}

function resetArenaMatch(): void {
  if (appMode === "online" && guestController) {
    return;
  }
  fireBombs.clear();
  lastProcessedArenaTick = -1;
  accumulatorMs = 0;

  if (appMode === "local2p") {
    arenaState = { ...buildLocal2PArena(), status: "running" };
  } else if (appMode === "online" && hostController) {
    const existingPlayers = arenaState.snakes;
    let next = createArenaState({ ...arenaConfig, wrapWalls });
    for (const p of existingPlayers) {
      next = addSnakeToArena(next, p.id, p.name, Math.random, p.colorIndex);
    }
    arenaState = { ...next, status: "running" };
    hostController.broadcastState(arenaState);
  }
  sound.playStart();
  syncUi();
}

function togglePause(): void {
  if (appMode === "solo") {
    if (soloState.status === "running") {
      soloState = { ...soloState, status: "paused" };
    } else if (soloState.status === "paused" || soloState.status === "idle") {
      soloState = { ...soloState, status: "running" };
      accumulatorMs = 0;
    }
    syncUi();
    return;
  }

  if (appMode === "local2p" || (appMode === "online" && hostController)) {
    if (arenaState.status === "running") {
      arenaState = { ...arenaState, status: "paused" };
    } else {
      arenaState = { ...arenaState, status: "running" };
      accumulatorMs = 0;
    }
    hostController?.broadcastState(arenaState);
    syncUi();
  }
}

function triggerRespawn(): void {
  if (appMode === "local2p") {
    let next = arenaState;
    for (const s of next.snakes) {
      if (!s.alive) {
        next = respawnSnake(next, s.id);
      }
    }
    arenaState = next;
    sound.playStart();
    syncUi();
    return;
  }

  if (appMode === "online" && hostController) {
    arenaState = respawnSnake(arenaState, "host");
    hostController.broadcastState(arenaState);
    sound.playStart();
    syncUi();
  } else if (appMode === "online" && guestController) {
    guestController.sendRespawn();
    sound.playStart();
  }
}

function hostOnlineRoom(): void {
  disconnectOnline();
  localPlayerId = "host";
  lastProcessedArenaTick = -1;
  arenaConfig = { ...DEFAULT_ARENA_CONFIG, wrapWalls };
  arenaState = buildOnlineHostArena();

  const host = new HostRoomController({
    onReady: (code) => {
      currentRoomCode = code;
      setNetworkStatus("hosting", `Room ${code} ready — share invite link!`);
      syncUi();
    },
    onStatusChange: (status, detail) => {
      setNetworkStatus(status, detail);
    },
    onGuestJoin: (guestId, name) => {
      arenaState = addSnakeToArena(arenaState, guestId, name);
      host.broadcastState(arenaState);
      syncUi();
    },
    onGuestLeave: (guestId) => {
      arenaState = removeSnakeFromArena(arenaState, guestId);
      host.broadcastState(arenaState);
      syncUi();
    },
    onGuestInput: (guestId, dir) => {
      arenaState = queueArenaDirection(arenaState, guestId, dir);
    },
    onGuestRespawn: (guestId) => {
      arenaState = respawnSnake(arenaState, guestId);
      host.broadcastState(arenaState);
      syncUi();
    },
  });

  currentRoomCode = host.roomCode;
  hostController = host;
  host.start();
  syncUi();
}

function joinOnlineRoom(rawCode: string): void {
  const code = normalizeRoomCode(rawCode);
  if (!code) {
    setNetworkStatus("error", "Enter a 4-letter room code.");
    return;
  }

  disconnectOnline();
  currentRoomCode = code;
  lastProcessedArenaTick = -1;
  const playerName = playerNameInput.value.trim() || "Player";

  const guest = new GuestRoomController(code, playerName, {
    onStatusChange: (status, detail) => {
      setNetworkStatus(status, detail);
      syncUi();
    },
    onWelcome: (playerId, confirmedRoom) => {
      localPlayerId = playerId;
      currentRoomCode = confirmedRoom;
      syncUi();
    },
    onSnapshot: (snapshot) => {
      arenaState = snapshot;
      processArenaEvents(snapshot);
      syncUi();
    },
    onHostClosed: () => {
      disconnectOnline();
      setNetworkStatus("error", "Host closed the room.");
      syncUi();
    },
  });

  guestController = guest;
  guest.connect();
  syncUi();
}

function handleTouchOrSingleDirection(dir: Direction): void {
  if (appMode === "solo") {
    if (soloState.status === "idle") {
      soloState = queueDirection({ ...soloState, status: "running" }, dir);
      accumulatorMs = 0;
      sound.playStart();
      syncUi();
      return;
    }
    if (soloState.status === "running") {
      soloState = queueDirection(soloState, dir);
    }
    return;
  }

  if (appMode === "local2p") {
    if (arenaState.status === "lobby") {
      arenaState = { ...arenaState, status: "running" };
      sound.playStart();
      syncUi();
    }
    arenaState = queueArenaDirection(arenaState, "p1", dir);
    return;
  }

  if (appMode === "online") {
    if (hostController) {
      if (arenaState.status === "lobby") {
        startOrResumeArena();
      }
      arenaState = queueArenaDirection(arenaState, "host", dir);
    } else if (guestController) {
      guestController.sendDirection(dir);
    }
  }
}

function toggleWallMode(): void {
  wrapWalls = !wrapWalls;
  if (appMode === "solo") {
    soloConfig = { ...soloConfig, wrapWalls };
    soloState = createInitialState(soloConfig);
  } else if (appMode === "local2p") {
    arenaConfig = { ...arenaConfig, wrapWalls };
    arenaState = buildLocal2PArena();
  } else if (appMode === "online" && hostController) {
    arenaConfig = { ...arenaConfig, wrapWalls };
    arenaState = {
      ...arenaState,
      config: { ...arenaState.config, wrapWalls },
    };
    hostController.broadcastState(arenaState);
  }
  accumulatorMs = 0;
  syncUi();
}

// --- Canvas Rendering ---

function drawGrid(gridSize: number, cellSize: number): void {
  ctx!.fillStyle = "#0b1325";
  ctx!.fillRect(0, 0, LOGICAL_BOARD_PX, LOGICAL_BOARD_PX);

  ctx!.strokeStyle = "rgba(148, 163, 184, 0.07)";
  ctx!.lineWidth = 1;
  ctx!.beginPath();
  for (let i = 1; i < gridSize; i++) {
    const pos = i * cellSize;
    ctx!.moveTo(pos, 0);
    ctx!.lineTo(pos, LOGICAL_BOARD_PX);
    ctx!.moveTo(0, pos);
    ctx!.lineTo(LOGICAL_BOARD_PX, pos);
  }
  ctx!.stroke();
}

function drawFoodPellet(
  food: Point,
  cellSize: number,
  color: string,
  isDropped: boolean,
): void {
  const cx = (food.x + 0.5) * cellSize;
  const cy = (food.y + 0.5) * cellSize;
  const radius = cellSize * (isDropped ? 0.31 : 0.36);

  ctx!.save();
  ctx!.shadowColor = color;
  ctx!.shadowBlur = isDropped ? 9 : 12;
  ctx!.fillStyle = color;
  ctx!.beginPath();
  ctx!.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx!.fill();

  if (isDropped) {
    ctx!.shadowBlur = 0;
    ctx!.strokeStyle = "rgba(255, 255, 255, 0.5)";
    ctx!.lineWidth = 1.2;
    ctx!.stroke();
  }

  ctx!.shadowBlur = 0;
  ctx!.fillStyle = "rgba(255, 255, 255, 0.4)";
  ctx!.beginPath();
  ctx!.arc(cx - radius * 0.28, cy - radius * 0.28, radius * 0.24, 0, Math.PI * 2);
  ctx!.fill();
  ctx!.restore();
}

function drawHeadEyes(
  head: Point,
  direction: Direction,
  eyeColor: string,
  cellSize: number,
): void {
  const [leftEye, rightEye] = EYE_OFFSETS[direction];
  const eyeRadius = Math.max(1.6, cellSize * 0.1);
  ctx!.fillStyle = eyeColor;

  for (const eye of [leftEye, rightEye]) {
    ctx!.beginPath();
    ctx!.arc(
      (head.x + eye.x) * cellSize,
      (head.y + eye.y) * cellSize,
      eyeRadius,
      0,
      Math.PI * 2,
    );
    ctx!.fill();
  }
}

function drawColoredSnake(
  segments: readonly Point[],
  direction: Direction,
  palette: SnakePalette,
  cellSize: number,
  label?: string,
): void {
  const total = segments.length;

  for (let i = total - 1; i >= 0; i--) {
    const seg = segments[i];
    const isHead = i === 0;
    const pad = Math.max(1, cellSize * (isHead ? 0.06 : 0.095));
    const x = seg.x * cellSize + pad;
    const y = seg.y * cellSize + pad;
    const size = cellSize - pad * 2;
    const radius = Math.max(2.5, size * (isHead ? 0.34 : 0.24));

    const ratio = total > 1 ? i / (total - 1) : 0;
    const lightness = Math.round(54 - ratio * 20);
    ctx!.fillStyle = isHead
      ? palette.headHex
      : `hsl(${palette.bodyHue}, 75%, ${lightness}%)`;

    ctx!.beginPath();
    ctx!.roundRect(x, y, size, size, radius);
    ctx!.fill();

    if (isHead) {
      drawHeadEyes(seg, direction, palette.eyeHex, cellSize);
    }
  }

  if (label && segments.length > 0) {
    const head = segments[0];
    ctx!.save();
    ctx!.font = "600 10px Inter, system-ui, sans-serif";
    ctx!.textAlign = "center";
    ctx!.fillStyle = "rgba(248, 250, 252, 0.9)";
    ctx!.shadowColor = "rgba(0, 0, 0, 0.85)";
    ctx!.shadowBlur = 4;
    const tx = Math.min(
      LOGICAL_BOARD_PX - 26,
      Math.max(26, (head.x + 0.5) * cellSize),
    );
    const ty = head.y <= 1 ? (head.y + 1.9) * cellSize : (head.y - 0.25) * cellSize;
    ctx!.fillText(label, tx, ty);
    ctx!.restore();
  }
}

function render(dtMs: number): void {
  if (appMode === "solo") {
    const cellSize = LOGICAL_BOARD_PX / soloConfig.gridSize;
    drawGrid(soloConfig.gridSize, cellSize);
    if (soloState.food) {
      drawFoodPellet(soloState.food, cellSize, "#f43f5e", false);
    }
    drawColoredSnake(
      soloState.snake,
      soloState.direction,
      getSnakePalette(0),
      cellSize,
    );
    fireBombs.updateAndDraw(ctx!, dtMs);
    return;
  }

  const gridSize = arenaState.config.gridSize;
  const cellSize = LOGICAL_BOARD_PX / gridSize;
  drawGrid(gridSize, cellSize);

  for (const food of arenaState.foods as readonly FoodPellet[]) {
    const color =
      food.kind === "dropped" && food.color ? food.color : "#f43f5e";
    drawFoodPellet(food, cellSize, color, food.kind === "dropped");
  }

  for (const snake of arenaState.snakes as readonly SnakePlayer[]) {
    if (!snake.alive) {
      continue;
    }
    drawColoredSnake(
      snake.segments,
      snake.direction,
      getSnakePalette(snake.colorIndex),
      cellSize,
      snake.name,
    );
  }

  fireBombs.updateAndDraw(ctx!, dtMs);
}

// --- Main Loop ---

function tickLoop(now: number): void {
  const dt = Math.min(now - lastFrameMs, 250);
  lastFrameMs = now;

  if (appMode === "solo") {
    if (soloState.status === "running") {
      accumulatorMs += dt;
      let tickMs = getTickIntervalMs(soloState.score, soloConfig);
      const cellSize = LOGICAL_BOARD_PX / soloConfig.gridSize;

      while (accumulatorMs >= tickMs && soloState.status === "running") {
        accumulatorMs -= tickMs;
        const prevScore = soloState.score;
        const eatenCell = soloState.food;
        soloState = stepGame(soloState);

        if (soloState.score > prevScore && eatenCell) {
          fireBombs.trigger(eatenCell.x, eatenCell.y, cellSize, "#fb923c");
          sound.playFireBombEat();
        }
        if (soloState.status === "gameover") {
          sound.playDeath();
        }
        syncHighScore();
        tickMs = getTickIntervalMs(soloState.score, soloConfig);
      }
      syncUi();
    }
  } else if (
    (appMode === "local2p" || (appMode === "online" && hostController)) &&
    arenaState.status === "running"
  ) {
    accumulatorMs += dt;
    const tickMs = arenaState.config.tickMs;
    let stepped = false;

    while (accumulatorMs >= tickMs) {
      accumulatorMs -= tickMs;
      arenaState = stepArena(arenaState);
      processArenaEvents(arenaState);
      stepped = true;
    }

    if (stepped) {
      hostController?.broadcastState(arenaState);
      syncUi();
    }
  }

  render(dt);
  requestAnimationFrame(tickLoop);
}

// --- Input & UI Listeners ---

window.addEventListener("keydown", (event: KeyboardEvent) => {
  const target = event.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === "INPUT" || target.tagName === "TEXTAREA")
  ) {
    return;
  }

  const wasdDir = WASD_TO_DIRECTION[event.key];
  const arrowDir = ARROWS_TO_DIRECTION[event.key];

  if (appMode === "local2p") {
    if (wasdDir) {
      event.preventDefault();
      if (arenaState.status === "lobby") {
        startOrResumeArena();
      }
      arenaState = queueArenaDirection(arenaState, "p1", wasdDir);
      return;
    }
    if (arrowDir) {
      event.preventDefault();
      if (arenaState.status === "lobby") {
        startOrResumeArena();
      }
      arenaState = queueArenaDirection(arenaState, "p2", arrowDir);
      return;
    }
  } else if (wasdDir || arrowDir) {
    event.preventDefault();
    handleTouchOrSingleDirection((wasdDir ?? arrowDir)!);
    return;
  }

  if (event.key === " " || event.key === "p" || event.key === "P") {
    event.preventDefault();
    if (
      appMode === "solo" &&
      (soloState.status === "gameover" || soloState.status === "won")
    ) {
      restartSoloGame();
    } else {
      togglePause();
    }
    return;
  }

  if (event.key === "r" || event.key === "R") {
    event.preventDefault();
    if (appMode === "solo") {
      restartSoloGame();
    } else {
      resetArenaMatch();
    }
    return;
  }

  if (event.key === "Enter") {
    if (
      appMode === "solo" &&
      (soloState.status === "idle" ||
        soloState.status === "gameover" ||
        soloState.status === "won")
    ) {
      event.preventDefault();
      startSoloGame();
    } else if (
      (appMode === "local2p" || (appMode === "online" && hostController)) &&
      arenaState.status !== "running"
    ) {
      event.preventDefault();
      startOrResumeArena();
    }
  }
});

overlayActionBtn.addEventListener("click", () => {
  if (appMode === "solo") {
    if (soloState.status === "paused") {
      togglePause();
    } else {
      startSoloGame();
    }
    return;
  }

  if (appMode === "online" && !hostController && !guestController) {
    hostOnlineRoom();
    return;
  }

  if (appMode === "online" && guestController) {
    if (networkStatus === "error") {
      disconnectOnline();
      syncUi();
    }
    return;
  }

  startOrResumeArena();
});

for (const tab of modeTabs) {
  tab.addEventListener("click", () => {
    const mode = tab.dataset.mode as AppMode | undefined;
    if (mode) {
      switchMode(mode);
    }
  });
}

soundBtn.addEventListener("click", () => {
  sound.toggleMute();
  syncSoundUi();
});

wallModeBtn.addEventListener("click", toggleWallMode);
touchPauseBtn.addEventListener("click", togglePause);
hostRoomBtn.addEventListener("click", hostOnlineRoom);
joinRoomBtn.addEventListener("click", () => joinOnlineRoom(roomCodeInput.value));
leaveRoomBtn.addEventListener("click", () => {
  disconnectOnline();
  arenaState = createArenaState(arenaConfig);
  syncUi();
});
copyInviteBtn.addEventListener("click", async () => {
  if (!currentRoomCode) {
    return;
  }
  const url = buildInviteUrl(currentRoomCode);
  try {
    await navigator.clipboard.writeText(url);
    setNetworkStatus(networkStatus, `Copied invite link for ${currentRoomCode}!`);
  } catch {
    setNetworkStatus(networkStatus, `Share URL: ${url}`);
  }
});
respawnBtn.addEventListener("click", triggerRespawn);
arenaResetBtn.addEventListener("click", resetArenaMatch);

for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-dir]")) {
  btn.addEventListener("click", () => {
    const dir = btn.dataset.dir as Direction | undefined;
    if (dir) {
      handleTouchOrSingleDirection(dir);
    }
  });
}

window.addEventListener("resize", configureCanvasScale);

// Auto-switch to Online Room if opened via an invite link (`?room=XXXX`).
const initialParams = new URLSearchParams(window.location.search);
const invitedRoom = normalizeRoomCode(initialParams.get("room") ?? "");
if (invitedRoom) {
  appMode = "online";
  arenaState = createArenaState(arenaConfig);
  roomCodeInput.value = invitedRoom;
  setNetworkStatus("disconnected", `Invite ready for room ${invitedRoom}. Click Join Room!`);
}

configureCanvasScale();
syncSoundUi();
syncUi();
render(0);
requestAnimationFrame(tickLoop);
