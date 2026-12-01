import { describe, expect, it } from "vitest";
import {
  createInitialState,
  DEFAULT_CONFIG,
  getTickIntervalMs,
  HIGH_SCORE_STORAGE_KEY,
  loadHighScore,
  queueDirection,
  saveHighScore,
  spawnFood,
  stepGame,
  type GameState,
} from "./game";

describe("createInitialState", () => {
  it("creates a centered 3-segment snake facing right with score 0 and idle status", () => {
    const state = createInitialState(DEFAULT_CONFIG, () => 0);

    expect(state.snake).toEqual([
      { x: 10, y: 10 },
      { x: 9, y: 10 },
      { x: 8, y: 10 },
    ]);
    expect(state.direction).toBe("right");
    expect(state.pendingDirections).toEqual([]);
    expect(state.score).toBe(0);
    expect(state.status).toBe("idle");
  });

  it("places initial food on an unoccupied cell within grid bounds", () => {
    const state = createInitialState(DEFAULT_CONFIG, () => 0.5);

    expect(state.food).not.toBeNull();
    const food = state.food!;
    expect(food.x).toBeGreaterThanOrEqual(0);
    expect(food.x).toBeLessThan(DEFAULT_CONFIG.gridSize);
    expect(food.y).toBeGreaterThanOrEqual(0);
    expect(food.y).toBeLessThan(DEFAULT_CONFIG.gridSize);

    const overlapsSnake = state.snake.some(
      (segment) => segment.x === food.x && segment.y === food.y,
    );
    expect(overlapsSnake).toBe(false);
  });
});

describe("queueDirection", () => {
  it("rejects 180-degree opposite and duplicate directions", () => {
    const initial = createInitialState(DEFAULT_CONFIG, () => 0);

    expect(queueDirection(initial, "left").pendingDirections).toEqual([]);
    expect(queueDirection(initial, "right").pendingDirections).toEqual([]);
  });

  it("buffers rapid corner turns up to 2 steps and validates against effective direction", () => {
    const initial = createInitialState(DEFAULT_CONFIG, () => 0);
    const turnUp = queueDirection(initial, "up");
    const turnLeft = queueDirection(turnUp, "left");
    const extraDown = queueDirection(turnLeft, "down");

    expect(turnUp.pendingDirections).toEqual(["up"]);
    expect(turnLeft.pendingDirections).toEqual(["up", "left"]);
    expect(extraDown.pendingDirections).toEqual(["up", "left"]);
  });

  it("ignores queued inputs when paused or game over", () => {
    const base = createInitialState(DEFAULT_CONFIG, () => 0);
    const paused = { ...base, status: "paused" as const };
    const over = { ...base, status: "gameover" as const };

    expect(queueDirection(paused, "up").pendingDirections).toEqual([]);
    expect(queueDirection(over, "up").pendingDirections).toEqual([]);
  });
});

describe("spawnFood", () => {
  it("picks only from unoccupied cells", () => {
    const snake = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ];
    expect(spawnFood(2, snake, () => 0)).toEqual({ x: 1, y: 1 });
    expect(spawnFood(2, snake, () => 0.99)).toEqual({ x: 1, y: 1 });
  });

  it("returns null when the grid is completely full", () => {
    const fullSnake = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
    ];
    expect(spawnFood(2, fullSnake, () => 0)).toBeNull();
  });
});

describe("stepGame", () => {
  it("does nothing unless status is running", () => {
    const idle = createInitialState(DEFAULT_CONFIG, () => 0);
    expect(stepGame(idle)).toBe(idle);
  });

  it("moves forward and executes buffered corner turns across consecutive ticks", () => {
    const start: GameState = {
      ...createInitialState(DEFAULT_CONFIG, () => 0),
      food: { x: 0, y: 0 },
      status: "running",
    };
    const queued = queueDirection(queueDirection(start, "up"), "left");

    const tick1 = stepGame(queued, () => 0);
    expect(tick1.direction).toBe("up");
    expect(tick1.pendingDirections).toEqual(["left"]);
    expect(tick1.snake).toEqual([
      { x: 10, y: 9 },
      { x: 10, y: 10 },
      { x: 9, y: 10 },
    ]);

    const tick2 = stepGame(tick1, () => 0);
    expect(tick2.direction).toBe("left");
    expect(tick2.pendingDirections).toEqual([]);
    expect(tick2.snake).toEqual([
      { x: 9, y: 9 },
      { x: 10, y: 9 },
      { x: 10, y: 10 },
    ]);
  });

  it("grows snake, increments score, and spawns new food when eating", () => {
    const base = createInitialState(DEFAULT_CONFIG, () => 0);
    const state: GameState = {
      ...base,
      food: { x: 11, y: 10 },
      status: "running",
    };

    const next = stepGame(state, () => 0);
    expect(next.snake).toHaveLength(4);
    expect(next.snake[0]).toEqual({ x: 11, y: 10 });
    expect(next.score).toBe(DEFAULT_CONFIG.pointsPerFood);
    expect(next.food).not.toEqual({ x: 11, y: 10 });
    expect(next.status).toBe("running");
  });

  it("ends the game on solid wall collision and wraps when wrapWalls is enabled", () => {
    const atWall: GameState = {
      config: { ...DEFAULT_CONFIG, gridSize: 5, wrapWalls: false },
      snake: [
        { x: 4, y: 2 },
        { x: 3, y: 2 },
        { x: 2, y: 2 },
      ],
      direction: "right",
      pendingDirections: [],
      food: { x: 0, y: 0 },
      score: 0,
      status: "running",
    };
    expect(stepGame(atWall).status).toBe("gameover");

    const wrapping: GameState = {
      ...atWall,
      config: { ...atWall.config, wrapWalls: true },
    };
    const wrapped = stepGame(wrapping);
    expect(wrapped.status).toBe("running");
    expect(wrapped.snake[0]).toEqual({ x: 0, y: 2 });
  });

  it("detects self-collision but allows stepping into the vacated tail cell", () => {
    const selfCrash: GameState = {
      config: { ...DEFAULT_CONFIG, gridSize: 6 },
      snake: [
        { x: 2, y: 2 },
        { x: 2, y: 1 },
        { x: 1, y: 1 },
        { x: 1, y: 2 },
        { x: 1, y: 3 },
      ],
      direction: "left",
      pendingDirections: [],
      food: { x: 5, y: 5 },
      score: 0,
      status: "running",
    };
    expect(stepGame(selfCrash).status).toBe("gameover");

    const tailChase: GameState = {
      config: { ...DEFAULT_CONFIG, gridSize: 4 },
      snake: [
        { x: 1, y: 1 },
        { x: 2, y: 1 },
        { x: 2, y: 2 },
        { x: 1, y: 2 },
      ],
      direction: "down",
      pendingDirections: [],
      food: { x: 0, y: 0 },
      score: 0,
      status: "running",
    };
    const moved = stepGame(tailChase);
    expect(moved.status).toBe("running");
    expect(moved.snake[0]).toEqual({ x: 1, y: 2 });
  });

  it("marks status as won when eating fills the final grid cell", () => {
    const almostFull: GameState = {
      config: { ...DEFAULT_CONFIG, gridSize: 2 },
      snake: [
        { x: 0, y: 0 },
        { x: 0, y: 1 },
        { x: 1, y: 1 },
      ],
      direction: "right",
      pendingDirections: [],
      food: { x: 1, y: 0 },
      score: 20,
      status: "running",
    };

    const won = stepGame(almostFull, () => 0);
    expect(won.status).toBe("won");
    expect(won.food).toBeNull();
    expect(won.score).toBe(30);
  });
});

describe("getTickIntervalMs", () => {
  it("starts at initialTickMs, scales down with score, and clamps at minTickMs", () => {
    expect(getTickIntervalMs(0, DEFAULT_CONFIG)).toBe(DEFAULT_CONFIG.initialTickMs);
    expect(getTickIntervalMs(50, DEFAULT_CONFIG)).toBe(
      DEFAULT_CONFIG.initialTickMs - 5 * DEFAULT_CONFIG.tickStepMs,
    );
    expect(getTickIntervalMs(10000, DEFAULT_CONFIG)).toBe(DEFAULT_CONFIG.minTickMs);
  });
});

describe("loadHighScore and saveHighScore", () => {
  it("persists and reloads valid high scores", () => {
    const map = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };

    expect(loadHighScore(mockStorage)).toBe(0);
    expect(saveHighScore(120, mockStorage)).toBe(true);
    expect(map.get(HIGH_SCORE_STORAGE_KEY)).toBe("120");
    expect(loadHighScore(mockStorage)).toBe(120);
  });

  it("falls back to 0 for invalid or negative stored values", () => {
    expect(
      loadHighScore({ getItem: () => "not-a-number", setItem: () => {} }),
    ).toBe(0);
    expect(
      loadHighScore({ getItem: () => "-50", setItem: () => {} }),
    ).toBe(0);
  });

  it("handles throwing or unavailable storage safely", () => {
    const throwingStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota exceeded");
      },
    };

    expect(loadHighScore(throwingStorage)).toBe(0);
    expect(loadHighScore(null)).toBe(0);
    expect(saveHighScore(50, throwingStorage)).toBe(false);
    expect(saveHighScore(50, null)).toBe(false);
  });
});
