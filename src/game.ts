/** A 2D grid coordinate on the Snake board. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Cardinal movement directions. */
export type Direction = "up" | "down" | "left" | "right";

/** Lifecycle states for a game session. */
export type GameStatus = "idle" | "running" | "paused" | "gameover" | "won";

/** Configuration parameters controlling board size, speed, and rules. */
export interface GameConfig {
  readonly gridSize: number;
  readonly initialTickMs: number;
  readonly minTickMs: number;
  readonly tickStepMs: number;
  readonly pointsPerFood: number;
  readonly wrapWalls: boolean;
}

/** Immutable snapshot of the Snake game state. */
export interface GameState {
  readonly config: GameConfig;
  readonly snake: readonly Point[];
  readonly direction: Direction;
  readonly pendingDirections: readonly Direction[];
  readonly food: Point | null;
  readonly score: number;
  readonly status: GameStatus;
}

/** Default 20x20 classic Snake configuration. */
export const DEFAULT_CONFIG: GameConfig = {
  gridSize: 20,
  initialTickMs: 135,
  minTickMs: 65,
  tickStepMs: 3,
  pointsPerFood: 10,
  wrapWalls: false,
};

export const DIRECTION_VECTORS: Record<Direction, Point> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

export const OPPOSITE_DIRECTION: Record<Direction, Direction> = {
  up: "down",
  down: "up",
  left: "right",
  right: "left",
};

const MAX_BUFFERED_DIRECTIONS = 2;

/**
 * Select a random unoccupied cell on the grid, or return `null` when the board is full.
 */
export function spawnFood(
  gridSize: number,
  snake: readonly Point[],
  rng: () => number = Math.random,
): Point | null {
  const occupied = new Set(snake.map((p) => `${p.x},${p.y}`));
  const freeCells: Point[] = [];
  for (let y = 0; y < gridSize; y++) {
    for (let x = 0; x < gridSize; x++) {
      if (!occupied.has(`${x},${y}`)) {
        freeCells.push({ x, y });
      }
    }
  }
  if (freeCells.length === 0) {
    return null;
  }
  const index = Math.min(freeCells.length - 1, Math.floor(rng() * freeCells.length));
  return freeCells[index];
}

/**
 * Create the initial Snake game state with a centered 3-segment snake
 * facing right and a food cell placed away from the snake.
 */
export function createInitialState(
  config: GameConfig = DEFAULT_CONFIG,
  rng: () => number = Math.random,
): GameState {
  const mid = Math.floor(config.gridSize / 2);
  const snake: Point[] = [
    { x: mid, y: mid },
    { x: mid - 1, y: mid },
    { x: mid - 2, y: mid },
  ];

  return {
    config,
    snake,
    direction: "right",
    pendingDirections: [],
    food: spawnFood(config.gridSize, snake, rng),
    score: 0,
    status: "idle",
  };
}

/**
 * Queue a turn direction into a 2-step input buffer, rejecting duplicates,
 * 180-degree self-reversals against the effective direction, and inputs when inactive.
 */
export function queueDirection(state: GameState, nextDir: Direction): GameState {
  if (state.status !== "idle" && state.status !== "running") {
    return state;
  }
  if (state.pendingDirections.length >= MAX_BUFFERED_DIRECTIONS) {
    return state;
  }

  const effectiveDir =
    state.pendingDirections.length > 0
      ? state.pendingDirections[state.pendingDirections.length - 1]
      : state.direction;

  if (nextDir === effectiveDir || nextDir === OPPOSITE_DIRECTION[effectiveDir]) {
    return state;
  }

  return {
    ...state,
    pendingDirections: [...state.pendingDirections, nextDir],
  };
}

/**
 * Advance the game by one tick: consume a buffered turn, move the snake,
 * detect wall/self collisions, handle food growth, and detect a full-board win.
 */
export function stepGame(
  state: GameState,
  rng: () => number = Math.random,
): GameState {
  if (state.status !== "running") {
    return state;
  }

  const [queuedDir, ...restPending] = state.pendingDirections;
  const activeDir = queuedDir ?? state.direction;
  const delta = DIRECTION_VECTORS[activeDir];
  const { gridSize, wrapWalls, pointsPerFood } = state.config;

  const rawX = state.snake[0].x + delta.x;
  const rawY = state.snake[0].y + delta.y;

  if (!wrapWalls && (rawX < 0 || rawX >= gridSize || rawY < 0 || rawY >= gridSize)) {
    return {
      ...state,
      direction: activeDir,
      pendingDirections: restPending,
      status: "gameover",
    };
  }

  const nextHead: Point = {
    x: (rawX + gridSize) % gridSize,
    y: (rawY + gridSize) % gridSize,
  };

  const willEat =
    state.food !== null &&
    nextHead.x === state.food.x &&
    nextHead.y === state.food.y;

  const bodyToCheck = willEat ? state.snake : state.snake.slice(0, -1);
  const hitSelf = bodyToCheck.some(
    (segment) => segment.x === nextHead.x && segment.y === nextHead.y,
  );
  if (hitSelf) {
    return {
      ...state,
      direction: activeDir,
      pendingDirections: restPending,
      status: "gameover",
    };
  }

  const nextSnake = [
    nextHead,
    ...(willEat ? state.snake : state.snake.slice(0, -1)),
  ];

  if (!willEat) {
    return {
      ...state,
      snake: nextSnake,
      direction: activeDir,
      pendingDirections: restPending,
    };
  }

  const nextFood = spawnFood(gridSize, nextSnake, rng);
  return {
    ...state,
    snake: nextSnake,
    direction: activeDir,
    pendingDirections: restPending,
    food: nextFood,
    score: state.score + pointsPerFood,
    status: nextFood === null ? "won" : "running",
  };
}

/**
 * Compute the tick interval in milliseconds for the current score,
 * accelerating linearly until reaching `config.minTickMs`.
 */
export function getTickIntervalMs(
  score: number,
  config: GameConfig = DEFAULT_CONFIG,
): number {
  const foodsEaten = Math.max(0, Math.floor(score / config.pointsPerFood));
  return Math.max(config.minTickMs, config.initialTickMs - foodsEaten * config.tickStepMs);
}

/** Storage key for persisting the player's high score in localStorage. */
export const HIGH_SCORE_STORAGE_KEY = "snake-nikhil:high-score";

function resolveStorage(
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): Pick<Storage, "getItem" | "setItem"> | null {
  if (storage !== undefined) {
    return storage;
  }
  try {
    return typeof globalThis.localStorage !== "undefined"
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

/**
 * Load the persisted high score, returning 0 when missing, malformed, or inaccessible.
 */
export function loadHighScore(
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): number {
  try {
    const store = resolveStorage(storage);
    const raw = store?.getItem(HIGH_SCORE_STORAGE_KEY);
    if (!raw) {
      return 0;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return 0;
    }
    return Math.floor(parsed);
  } catch {
    return 0;
  }
}

/**
 * Persist a non-negative integer high score to storage, returning false on failure.
 */
export function saveHighScore(
  score: number,
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): boolean {
  try {
    const store = resolveStorage(storage);
    if (!store) {
      return false;
    }
    const safeScore =
      Number.isFinite(score) && score > 0 ? Math.floor(score) : 0;
    store.setItem(HIGH_SCORE_STORAGE_KEY, String(safeScore));
    return true;
  } catch {
    return false;
  }
}
