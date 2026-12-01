import {
  DIRECTION_VECTORS,
  OPPOSITE_DIRECTION,
  type Direction,
  type Point,
} from "./game";

/** Distinct color palette assigned to each snake in a multiplayer arena. */
export interface SnakePalette {
  readonly label: string;
  readonly headHex: string;
  readonly bodyHue: number;
  readonly eyeHex: string;
  readonly glowRgba: string;
}

/** Curated 8-color high-contrast palette so every snake is visually distinct. */
export const SNAKE_PALETTES: readonly SnakePalette[] = [
  {
    label: "Emerald",
    headHex: "#4ade80",
    bodyHue: 142,
    eyeHex: "#052e16",
    glowRgba: "rgba(74, 222, 128, 0.45)",
  },
  {
    label: "Cyan",
    headHex: "#22d3ee",
    bodyHue: 188,
    eyeHex: "#083344",
    glowRgba: "rgba(34, 211, 238, 0.45)",
  },
  {
    label: "Amber",
    headHex: "#fbbf24",
    bodyHue: 38,
    eyeHex: "#451a03",
    glowRgba: "rgba(251, 191, 36, 0.45)",
  },
  {
    label: "Violet",
    headHex: "#a78bfa",
    bodyHue: 258,
    eyeHex: "#2e1065",
    glowRgba: "rgba(167, 139, 250, 0.45)",
  },
  {
    label: "Coral",
    headHex: "#fb7185",
    bodyHue: 348,
    eyeHex: "#4c0519",
    glowRgba: "rgba(251, 113, 133, 0.45)",
  },
  {
    label: "Orange",
    headHex: "#fb923c",
    bodyHue: 24,
    eyeHex: "#431407",
    glowRgba: "rgba(251, 146, 60, 0.45)",
  },
  {
    label: "Pink",
    headHex: "#f472b6",
    bodyHue: 330,
    eyeHex: "#500724",
    glowRgba: "rgba(244, 114, 182, 0.45)",
  },
  {
    label: "Lime",
    headHex: "#a3e635",
    bodyHue: 84,
    eyeHex: "#1a2e05",
    glowRgba: "rgba(163, 230, 53, 0.45)",
  },
];

/** Food pellet on the multiplayer arena board. */
export interface FoodPellet {
  readonly x: number;
  readonly y: number;
  readonly kind: "standard" | "dropped";
  readonly color?: string;
}

/** State of a single snake participating in the arena. */
export interface SnakePlayer {
  readonly id: string;
  readonly name: string;
  readonly colorIndex: number;
  readonly segments: readonly Point[];
  readonly direction: Direction;
  readonly pendingDirections: readonly Direction[];
  readonly score: number;
  readonly kills: number;
  readonly alive: boolean;
  readonly eliminatedBy?: string;
}

/** Emitted whenever a snake eats a food pellet (used for fire-bomb flash & audio). */
export interface EatEvent {
  readonly x: number;
  readonly y: number;
  readonly color: string;
  readonly snakeId: string;
}

/** Emitted whenever a snake is eliminated on a tick. */
export interface DeathEvent {
  readonly snakeId: string;
  readonly name: string;
  readonly reason: "wall" | "self" | "snake" | "head-on";
  readonly killerId?: string;
  readonly killerName?: string;
  readonly droppedCount: number;
}

/** Configuration for a multiplayer arena session. */
export interface ArenaConfig {
  readonly gridSize: number;
  readonly tickMs: number;
  readonly pointsPerFood: number;
  readonly wrapWalls: boolean;
  readonly baselineFoodCount: number;
}

export type ArenaStatus = "lobby" | "running" | "paused";

/** Complete authoritative snapshot of the multiplayer arena. */
export interface ArenaState {
  readonly config: ArenaConfig;
  readonly snakes: readonly SnakePlayer[];
  readonly foods: readonly FoodPellet[];
  readonly status: ArenaStatus;
  readonly tick: number;
  readonly lastEatEvents: readonly EatEvent[];
  readonly lastDeathEvents: readonly DeathEvent[];
}

export const DEFAULT_ARENA_CONFIG: ArenaConfig = {
  gridSize: 30,
  tickMs: 125,
  pointsPerFood: 10,
  wrapWalls: false,
  baselineFoodCount: 3,
};

const MAX_BUFFERED_DIRECTIONS = 2;
const ALL_DIRECTIONS: readonly Direction[] = ["right", "left", "up", "down"];

function pointKey(p: Point): string {
  return `${p.x},${p.y}`;
}

function inBounds(p: Point, gridSize: number): boolean {
  return p.x >= 0 && p.x < gridSize && p.y >= 0 && p.y < gridSize;
}

/** Look up the palette entry for a given color index (wrapping safely). */
export function getSnakePalette(colorIndex: number): SnakePalette {
  const safeIndex =
    ((colorIndex % SNAKE_PALETTES.length) + SNAKE_PALETTES.length) %
    SNAKE_PALETTES.length;
  return SNAKE_PALETTES[safeIndex];
}

/** Select the lowest color index not currently used by any snake in the arena. */
export function pickAvailableColorIndex(snakes: readonly SnakePlayer[]): number {
  const used = new Set(snakes.map((s) => s.colorIndex));
  for (let i = 0; i < SNAKE_PALETTES.length; i++) {
    if (!used.has(i)) {
      return i;
    }
  }
  return snakes.length % SNAKE_PALETTES.length;
}

function collectOccupiedCells(
  snakes: readonly SnakePlayer[],
  foods: readonly FoodPellet[],
  aliveOnly = true,
): Set<string> {
  const occupied = new Set<string>();
  for (const snake of snakes) {
    if (aliveOnly && !snake.alive) {
      continue;
    }
    for (const seg of snake.segments) {
      occupied.add(pointKey(seg));
    }
  }
  for (const food of foods) {
    occupied.add(pointKey(food));
  }
  return occupied;
}

/**
 * Find a safe 3-segment spawn location and initial direction with clear runway cells ahead.
 */
export function findSafeSpawn(
  gridSize: number,
  snakes: readonly SnakePlayer[],
  foods: readonly FoodPellet[],
  rng: () => number = Math.random,
): { segments: Point[]; direction: Direction } {
  const occupied = collectOccupiedCells(snakes, foods, true);
  const candidates: Array<{ segments: Point[]; direction: Direction }> = [];
  const margin = Math.min(3, Math.floor(gridSize / 4));

  for (let y = margin; y < gridSize - margin; y++) {
    for (let x = margin; x < gridSize - margin; x++) {
      for (const direction of ALL_DIRECTIONS) {
        const vec = DIRECTION_VECTORS[direction];
        const segs: Point[] = [
          { x, y },
          { x: x - vec.x, y: y - vec.y },
          { x: x - vec.x * 2, y: y - vec.y * 2 },
        ];
        const ahead1 = { x: x + vec.x, y: y + vec.y };
        const ahead2 = { x: x + vec.x * 2, y: y + vec.y * 2 };

        const allValid = [...segs, ahead1, ahead2].every(
          (p) => inBounds(p, gridSize) && !occupied.has(pointKey(p)),
        );
        if (allValid) {
          candidates.push({ segments: segs, direction });
        }
      }
    }
  }

  if (candidates.length > 0) {
    const idx = Math.min(
      candidates.length - 1,
      Math.floor(rng() * candidates.length),
    );
    return candidates[idx];
  }

  // Fallback: any 3 contiguous unoccupied cells on the board.
  const mid = Math.floor(gridSize / 2);
  return {
    segments: [
      { x: mid, y: mid },
      { x: Math.max(0, mid - 1), y: mid },
      { x: Math.max(0, mid - 2), y: mid },
    ],
    direction: "right",
  };
}

/**
 * Replenish standard food pellets until `baselineFoodCount` is reached or the board is full.
 */
export function replenishStandardFoods(
  gridSize: number,
  snakes: readonly SnakePlayer[],
  foods: readonly FoodPellet[],
  baselineFoodCount: number,
  rng: () => number = Math.random,
): FoodPellet[] {
  const nextFoods = [...foods];
  let standardCount = nextFoods.filter((f) => f.kind === "standard").length;
  if (standardCount >= baselineFoodCount) {
    return nextFoods;
  }

  const occupied = collectOccupiedCells(snakes, nextFoods, true);
  const freeCells: Point[] = [];
  for (let y = 0; y < gridSize; y++) {
    for (let x = 0; x < gridSize; x++) {
      if (!occupied.has(`${x},${y}`)) {
        freeCells.push({ x, y });
      }
    }
  }

  while (standardCount < baselineFoodCount && freeCells.length > 0) {
    const idx = Math.min(freeCells.length - 1, Math.floor(rng() * freeCells.length));
    const [chosen] = freeCells.splice(idx, 1);
    nextFoods.push({ x: chosen.x, y: chosen.y, kind: "standard" });
    standardCount++;
  }

  return nextFoods;
}

/** Create an empty multiplayer arena state with baseline standard food placed. */
export function createArenaState(
  config: ArenaConfig = DEFAULT_ARENA_CONFIG,
  rng: () => number = Math.random,
): ArenaState {
  const foods = replenishStandardFoods(
    config.gridSize,
    [],
    [],
    config.baselineFoodCount,
    rng,
  );
  return {
    config,
    snakes: [],
    foods,
    status: "lobby",
    tick: 0,
    lastEatEvents: [],
    lastDeathEvents: [],
  };
}

/** Add a new player snake with a unique color and safe spawn position. */
export function addSnakeToArena(
  state: ArenaState,
  id: string,
  name: string,
  rng: () => number = Math.random,
  preferredColorIndex?: number,
): ArenaState {
  if (state.snakes.some((s) => s.id === id)) {
    return state;
  }
  const colorIndex =
    preferredColorIndex !== undefined
      ? preferredColorIndex
      : pickAvailableColorIndex(state.snakes);
  const spawn = findSafeSpawn(
    state.config.gridSize,
    state.snakes,
    state.foods,
    rng,
  );
  const cleanName = name.trim().slice(0, 16) || `Player ${state.snakes.length + 1}`;
  const newSnake: SnakePlayer = {
    id,
    name: cleanName,
    colorIndex,
    segments: spawn.segments,
    direction: spawn.direction,
    pendingDirections: [],
    score: 0,
    kills: 0,
    alive: true,
  };

  return {
    ...state,
    snakes: [...state.snakes, newSnake],
  };
}

/** Remove a snake completely from the arena (e.g., on disconnect). */
export function removeSnakeFromArena(state: ArenaState, id: string): ArenaState {
  return {
    ...state,
    snakes: state.snakes.filter((s) => s.id !== id),
  };
}

/** Respawn an eliminated snake at a fresh safe position, keeping its unique color. */
export function respawnSnake(
  state: ArenaState,
  id: string,
  rng: () => number = Math.random,
): ArenaState {
  const target = state.snakes.find((s) => s.id === id);
  if (!target || target.alive) {
    return state;
  }

  const spawn = findSafeSpawn(
    state.config.gridSize,
    state.snakes,
    state.foods,
    rng,
  );

  return {
    ...state,
    snakes: state.snakes.map((s) =>
      s.id === id
        ? {
            ...s,
            segments: spawn.segments,
            direction: spawn.direction,
            pendingDirections: [],
            alive: true,
            eliminatedBy: undefined,
          }
        : s,
    ),
  };
}

/** Queue a direction input for a specific snake using a 2-step turn buffer. */
export function queueArenaDirection(
  state: ArenaState,
  snakeId: string,
  nextDir: Direction,
): ArenaState {
  if (state.status !== "running" && state.status !== "lobby") {
    return state;
  }

  let changed = false;
  const snakes = state.snakes.map((snake) => {
    if (snake.id !== snakeId || !snake.alive) {
      return snake;
    }
    if (snake.pendingDirections.length >= MAX_BUFFERED_DIRECTIONS) {
      return snake;
    }

    const effectiveDir =
      snake.pendingDirections.length > 0
        ? snake.pendingDirections[snake.pendingDirections.length - 1]
        : snake.direction;

    if (nextDir === effectiveDir || nextDir === OPPOSITE_DIRECTION[effectiveDir]) {
      return snake;
    }

    changed = true;
    return {
      ...snake,
      pendingDirections: [...snake.pendingDirections, nextDir],
    };
  });

  return changed ? { ...state, snakes } : state;
}

interface PendingMove {
  readonly snake: SnakePlayer;
  readonly activeDir: Direction;
  readonly restPending: readonly Direction[];
  readonly nextHead: Point | null;
  readonly eatenFoodIdx: number;
}

/**
 * Advance the multiplayer arena by one simultaneous tick:
 * - Move all alive snakes together.
 * - Snakes die if they hit walls (when wrapWalls is false), themselves,
 *   another snake's body, or collide head-on with another snake.
 * - Dead snakes drop food pellets along their entire body.
 * - Eating food emits EatEvents to trigger fire-bomb flashes.
 */
export function stepArena(
  state: ArenaState,
  rng: () => number = Math.random,
): ArenaState {
  if (state.status !== "running") {
    return state;
  }

  const { gridSize, wrapWalls, pointsPerFood, baselineFoodCount } = state.config;
  const foodByKey = new Map<string, number>();
  state.foods.forEach((f, idx) => {
    foodByKey.set(pointKey(f), idx);
  });

  const aliveSnakes = state.snakes.filter((s) => s.alive);
  if (aliveSnakes.length === 0) {
    return {
      ...state,
      tick: state.tick + 1,
      lastEatEvents: [],
      lastDeathEvents: [],
    };
  }

  const moves = new Map<string, PendingMove>();
  const deaths = new Map<
    string,
    { reason: DeathEvent["reason"]; killerId?: string; killerName?: string }
  >();

  // Step 1: Compute intended head moves and detect wall collisions.
  for (const snake of aliveSnakes) {
    const [queuedDir, ...restPending] = snake.pendingDirections;
    const activeDir = queuedDir ?? snake.direction;
    const delta = DIRECTION_VECTORS[activeDir];
    const rawX = snake.segments[0].x + delta.x;
    const rawY = snake.segments[0].y + delta.y;

    if (!wrapWalls && (rawX < 0 || rawX >= gridSize || rawY < 0 || rawY >= gridSize)) {
      moves.set(snake.id, {
        snake,
        activeDir,
        restPending,
        nextHead: null,
        eatenFoodIdx: -1,
      });
      deaths.set(snake.id, { reason: "wall" });
      continue;
    }

    const nextHead: Point = {
      x: (rawX + gridSize) % gridSize,
      y: (rawY + gridSize) % gridSize,
    };
    const eatenFoodIdx = foodByKey.get(pointKey(nextHead)) ?? -1;

    moves.set(snake.id, {
      snake,
      activeDir,
      restPending,
      nextHead,
      eatenFoodIdx,
    });
  }

  // Step 2: Detect head-on collisions (same target cell or head swap).
  const headTargets = new Map<string, string[]>();
  for (const move of moves.values()) {
    if (!move.nextHead) {
      continue;
    }
    const key = pointKey(move.nextHead);
    const list = headTargets.get(key) ?? [];
    list.push(move.snake.id);
    headTargets.set(key, list);
  }

  for (const ids of headTargets.values()) {
    if (ids.length > 1) {
      for (const id of ids) {
        deaths.set(id, { reason: "head-on" });
      }
    }
  }

  for (let i = 0; i < aliveSnakes.length; i++) {
    const a = moves.get(aliveSnakes[i].id)!;
    if (!a.nextHead) {
      continue;
    }
    for (let j = i + 1; j < aliveSnakes.length; j++) {
      const b = moves.get(aliveSnakes[j].id)!;
      if (!b.nextHead) {
        continue;
      }
      const aHead = a.snake.segments[0];
      const bHead = b.snake.segments[0];
      if (
        a.nextHead.x === bHead.x &&
        a.nextHead.y === bHead.y &&
        b.nextHead.x === aHead.x &&
        b.nextHead.y === aHead.y
      ) {
        deaths.set(a.snake.id, { reason: "head-on" });
        deaths.set(b.snake.id, { reason: "head-on" });
      }
    }
  }

  // Step 3: Detect self-collisions and collisions into another snake's body.
  const occupiedBySnake = new Map<string, Set<string>>();
  for (const move of moves.values()) {
    const isAlreadyDead = deaths.has(move.snake.id);
    const willEat = !isAlreadyDead && move.eatenFoodIdx !== -1;
    // A surviving snake that is not eating vacates its tail cell this tick.
    const body =
      isAlreadyDead || willEat
        ? move.snake.segments
        : move.snake.segments.slice(0, -1);
    occupiedBySnake.set(move.snake.id, new Set(body.map(pointKey)));
  }

  for (const move of moves.values()) {
    if (deaths.has(move.snake.id) || !move.nextHead) {
      continue;
    }
    const headKey = pointKey(move.nextHead);

    // Check own body first.
    if (occupiedBySnake.get(move.snake.id)!.has(headKey)) {
      deaths.set(move.snake.id, { reason: "self" });
      continue;
    }

    // Check every other alive snake's body.
    for (const other of aliveSnakes) {
      if (other.id === move.snake.id) {
        continue;
      }
      if (occupiedBySnake.get(other.id)!.has(headKey)) {
        deaths.set(move.snake.id, {
          reason: "snake",
          killerId: other.id,
          killerName: other.name,
        });
        break;
      }
    }
  }

  // Step 4: Advance survivors, collect EatEvents, and award kills.
  const eatenIndices = new Set<number>();
  const eatEvents: EatEvent[] = [];
  const killIncrements = new Map<string, number>();

  for (const death of deaths.values()) {
    if (death.reason === "snake" && death.killerId && !deaths.has(death.killerId)) {
      killIncrements.set(
        death.killerId,
        (killIncrements.get(death.killerId) ?? 0) + 1,
      );
    }
  }

  const nextSnakesIntermediate: SnakePlayer[] = state.snakes.map((snake) => {
    if (!snake.alive) {
      return snake;
    }

    const move = moves.get(snake.id)!;
    const death = deaths.get(snake.id);
    if (death) {
      const eliminatedBy =
        death.reason === "snake" && death.killerName
          ? death.killerName
          : death.reason;
      return {
        ...snake,
        direction: move.activeDir,
        pendingDirections: move.restPending,
        alive: false,
        eliminatedBy,
      };
    }

    const willEat = move.eatenFoodIdx !== -1;
    if (willEat && move.nextHead) {
      eatenIndices.add(move.eatenFoodIdx);
      const eatenPellet = state.foods[move.eatenFoodIdx];
      eatEvents.push({
        x: move.nextHead.x,
        y: move.nextHead.y,
        color:
          eatenPellet.kind === "dropped" && eatenPellet.color
            ? eatenPellet.color
            : "#f43f5e",
        snakeId: snake.id,
      });
    }

    const nextSegments = [
      move.nextHead!,
      ...(willEat ? snake.segments : snake.segments.slice(0, -1)),
    ];

    return {
      ...snake,
      segments: nextSegments,
      direction: move.activeDir,
      pendingDirections: move.restPending,
      score: snake.score + (willEat ? pointsPerFood : 0),
      kills: snake.kills + (killIncrements.get(snake.id) ?? 0),
    };
  });

  // Step 5: Remove eaten foods and drop food pellets along dead snakes' bodies.
  const nextFoods: FoodPellet[] = state.foods.filter(
    (_food, idx) => !eatenIndices.has(idx),
  );
  const survivorCells = new Set<string>();
  for (const snake of nextSnakesIntermediate) {
    if (!snake.alive) {
      continue;
    }
    for (const seg of snake.segments) {
      survivorCells.add(pointKey(seg));
    }
  }

  const foodCellSet = new Set<string>(nextFoods.map(pointKey));
  const deathEvents: DeathEvent[] = [];

  for (const snake of aliveSnakes) {
    const death = deaths.get(snake.id);
    if (!death) {
      continue;
    }

    const palette = getSnakePalette(snake.colorIndex);
    let droppedCount = 0;

    for (const seg of snake.segments) {
      const key = pointKey(seg);
      if (
        !inBounds(seg, gridSize) ||
        survivorCells.has(key) ||
        foodCellSet.has(key)
      ) {
        continue;
      }
      nextFoods.push({
        x: seg.x,
        y: seg.y,
        kind: "dropped",
        color: palette.headHex,
      });
      foodCellSet.add(key);
      droppedCount++;
    }

    deathEvents.push({
      snakeId: snake.id,
      name: snake.name,
      reason: death.reason,
      killerId: death.killerId,
      killerName: death.killerName,
      droppedCount,
    });
  }

  // Step 6: Replenish baseline standard food pellets.
  const replenishedFoods = replenishStandardFoods(
    gridSize,
    nextSnakesIntermediate,
    nextFoods,
    baselineFoodCount,
    rng,
  );

  return {
    ...state,
    snakes: nextSnakesIntermediate,
    foods: replenishedFoods,
    tick: state.tick + 1,
    lastEatEvents: eatEvents,
    lastDeathEvents: deathEvents,
  };
}
