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

const KEY_TO_DIRECTION: Record<string, Direction> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  w: "up",
  W: "up",
  s: "down",
  S: "down",
  a: "left",
  A: "left",
  d: "right",
  D: "right",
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

const OVERLAY_COPY: Record<Exclude<GameStatus, "running">, OverlayCopy> = {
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

const scoreEl = requireElement<HTMLElement>("score-value");
const highScoreEl = requireElement<HTMLElement>("high-score-value");
const levelEl = requireElement<HTMLElement>("level-value");
const wallModeBtn = requireElement<HTMLButtonElement>("wall-mode-btn");
const overlayEl = requireElement<HTMLElement>("overlay");
const overlayTitleEl = requireElement<HTMLElement>("overlay-title");
const overlaySubtitleEl = requireElement<HTMLElement>("overlay-subtitle");
const overlayActionBtn = requireElement<HTMLButtonElement>("overlay-action-btn");
const touchPauseBtn = requireElement<HTMLButtonElement>("touch-pause-btn");

const LOGICAL_BOARD_PX = 480;
let config: GameConfig = { ...DEFAULT_CONFIG };
let state: GameState = createInitialState(config);
let highScore = loadHighScore();
let accumulatorMs = 0;
let lastFrameMs = performance.now();

function configureCanvasScale(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = LOGICAL_BOARD_PX * dpr;
  canvas.height = LOGICAL_BOARD_PX * dpr;
  ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function getLevel(score: number): number {
  return 1 + Math.floor(score / (config.pointsPerFood * 3));
}

function syncHighScore(): void {
  if (state.score > highScore) {
    highScore = state.score;
    saveHighScore(highScore);
  }
}

function syncUi(): void {
  scoreEl.textContent = String(state.score);
  highScoreEl.textContent = String(highScore);
  levelEl.textContent = String(getLevel(state.score));

  if (state.status === "running") {
    overlayEl.classList.add("hidden");
    return;
  }

  const copy = OVERLAY_COPY[state.status];
  overlayTitleEl.textContent = copy.title;
  overlayTitleEl.className = copy.titleClass
    ? `overlay-title ${copy.titleClass}`
    : "overlay-title";
  overlaySubtitleEl.textContent = copy.subtitle(state.score);
  overlayActionBtn.textContent = copy.button;
  overlayEl.classList.remove("hidden");
}

function startGame(): void {
  if (state.status === "gameover" || state.status === "won") {
    state = createInitialState(config);
  }
  state = { ...state, status: "running" };
  accumulatorMs = 0;
  syncUi();
}

function restartGame(): void {
  state = { ...createInitialState(config), status: "running" };
  accumulatorMs = 0;
  syncUi();
}

function togglePause(): void {
  if (state.status === "running") {
    state = { ...state, status: "paused" };
  } else if (state.status === "paused" || state.status === "idle") {
    state = { ...state, status: "running" };
    accumulatorMs = 0;
  }
  syncUi();
}

function handleDirection(dir: Direction): void {
  if (state.status === "idle") {
    state = queueDirection({ ...state, status: "running" }, dir);
    accumulatorMs = 0;
    syncUi();
    return;
  }
  if (state.status === "running") {
    state = queueDirection(state, dir);
  }
}

function toggleWallMode(): void {
  config = { ...config, wrapWalls: !config.wrapWalls };
  wallModeBtn.textContent = config.wrapWalls ? "Walls: Wrap" : "Walls: Solid";
  wallModeBtn.setAttribute("aria-pressed", String(config.wrapWalls));
  state = createInitialState(config);
  accumulatorMs = 0;
  syncUi();
}

function drawGrid(cellSize: number): void {
  ctx!.fillStyle = "#0b1325";
  ctx!.fillRect(0, 0, LOGICAL_BOARD_PX, LOGICAL_BOARD_PX);

  ctx!.strokeStyle = "rgba(148, 163, 184, 0.07)";
  ctx!.lineWidth = 1;
  ctx!.beginPath();
  for (let i = 1; i < config.gridSize; i++) {
    const pos = i * cellSize;
    ctx!.moveTo(pos, 0);
    ctx!.lineTo(pos, LOGICAL_BOARD_PX);
    ctx!.moveTo(0, pos);
    ctx!.lineTo(LOGICAL_BOARD_PX, pos);
  }
  ctx!.stroke();
}

function drawFood(food: Point, cellSize: number): void {
  const cx = (food.x + 0.5) * cellSize;
  const cy = (food.y + 0.5) * cellSize;
  const radius = cellSize * 0.36;

  ctx!.save();
  ctx!.shadowColor = "rgba(244, 63, 94, 0.55)";
  ctx!.shadowBlur = 12;
  ctx!.fillStyle = "#f43f5e";
  ctx!.beginPath();
  ctx!.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx!.fill();

  ctx!.shadowBlur = 0;
  ctx!.fillStyle = "rgba(255, 255, 255, 0.35)";
  ctx!.beginPath();
  ctx!.arc(cx - radius * 0.28, cy - radius * 0.28, radius * 0.25, 0, Math.PI * 2);
  ctx!.fill();
  ctx!.restore();
}

function drawSnake(cellSize: number): void {
  const total = state.snake.length;

  for (let i = total - 1; i >= 0; i--) {
    const seg = state.snake[i];
    const isHead = i === 0;
    const pad = isHead ? 1.5 : 2.2;
    const x = seg.x * cellSize + pad;
    const y = seg.y * cellSize + pad;
    const size = cellSize - pad * 2;
    const radius = isHead ? 7 : 5;

    const ratio = total > 1 ? i / (total - 1) : 0;
    const lightness = Math.round(52 - ratio * 18);
    ctx!.fillStyle = isHead ? "#4ade80" : `hsl(142, 70%, ${lightness}%)`;

    ctx!.beginPath();
    ctx!.roundRect(x, y, size, size, radius);
    ctx!.fill();

    if (isHead) {
      drawHeadEyes(seg, cellSize);
    }
  }
}

function drawHeadEyes(head: Point, cellSize: number): void {
  const [leftEye, rightEye] = EYE_OFFSETS[state.direction];
  const eyeRadius = Math.max(2, cellSize * 0.1);
  ctx!.fillStyle = "#052e16";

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

function render(): void {
  const cellSize = LOGICAL_BOARD_PX / config.gridSize;
  drawGrid(cellSize);
  if (state.food) {
    drawFood(state.food, cellSize);
  }
  drawSnake(cellSize);
}

function tickLoop(now: number): void {
  const dt = Math.min(now - lastFrameMs, 250);
  lastFrameMs = now;

  if (state.status === "running") {
    accumulatorMs += dt;
    let tickMs = getTickIntervalMs(state.score, config);

    while (accumulatorMs >= tickMs && state.status === "running") {
      accumulatorMs -= tickMs;
      state = stepGame(state);
      syncHighScore();
      tickMs = getTickIntervalMs(state.score, config);
    }
    syncUi();
  }

  render();
  requestAnimationFrame(tickLoop);
}

window.addEventListener("keydown", (event: KeyboardEvent) => {
  const dir = KEY_TO_DIRECTION[event.key];
  if (dir) {
    event.preventDefault();
    handleDirection(dir);
    return;
  }

  if (event.key === " " || event.key === "p" || event.key === "P") {
    event.preventDefault();
    if (state.status === "gameover" || state.status === "won") {
      restartGame();
    } else {
      togglePause();
    }
    return;
  }

  if (event.key === "r" || event.key === "R") {
    event.preventDefault();
    restartGame();
    return;
  }

  if (
    event.key === "Enter" &&
    (state.status === "idle" || state.status === "gameover" || state.status === "won")
  ) {
    event.preventDefault();
    startGame();
  }
});

overlayActionBtn.addEventListener("click", () => {
  if (state.status === "paused") {
    togglePause();
  } else {
    startGame();
  }
});

wallModeBtn.addEventListener("click", toggleWallMode);
touchPauseBtn.addEventListener("click", togglePause);

for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-dir]")) {
  btn.addEventListener("click", () => {
    const dir = btn.dataset.dir as Direction | undefined;
    if (dir) {
      handleDirection(dir);
    }
  });
}

window.addEventListener("resize", configureCanvasScale);

configureCanvasScale();
syncUi();
render();
requestAnimationFrame(tickLoop);
