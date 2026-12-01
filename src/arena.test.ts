import { describe, expect, it } from "vitest";
import {
  addSnakeToArena,
  createArenaState,
  DEFAULT_ARENA_CONFIG,
  getSnakePalette,
  pickAvailableColorIndex,
  queueArenaDirection,
  removeSnakeFromArena,
  respawnSnake,
  SNAKE_PALETTES,
  stepArena,
  type ArenaState,
} from "./arena";

describe("distinct snake colors", () => {
  it("assigns distinct color indices to each joining snake", () => {
    let state = createArenaState(DEFAULT_ARENA_CONFIG, () => 0);
    state = addSnakeToArena(state, "p1", "Alice", () => 0);
    state = addSnakeToArena(state, "p2", "Bob", () => 0.3);
    state = addSnakeToArena(state, "p3", "Cara", () => 0.6);

    const colors = state.snakes.map((s) => s.colorIndex);
    expect(new Set(colors).size).toBe(3);
    expect(colors).toEqual([0, 1, 2]);
    expect(getSnakePalette(colors[0]).headHex).not.toBe(
      getSnakePalette(colors[1]).headHex,
    );
  });

  it("reuses freed color index when a player disconnects", () => {
    let state = createArenaState(DEFAULT_ARENA_CONFIG, () => 0);
    state = addSnakeToArena(state, "p1", "Alice", () => 0);
    state = addSnakeToArena(state, "p2", "Bob", () => 0.4);
    state = removeSnakeFromArena(state, "p1");

    expect(pickAvailableColorIndex(state.snakes)).toBe(0);
    expect(SNAKE_PALETTES.length).toBeGreaterThanOrEqual(8);
  });
});

describe("stepArena collisions and food drops", () => {
  it("kills a snake when it hits another snake's body and drops food along its body", () => {
    const state: ArenaState = {
      config: {
        ...DEFAULT_ARENA_CONFIG,
        gridSize: 12,
        baselineFoodCount: 1,
      },
      snakes: [
        {
          id: "p1",
          name: "Collider",
          colorIndex: 2, // Amber (#fbbf24)
          segments: [
            { x: 4, y: 5 },
            { x: 3, y: 5 },
            { x: 2, y: 5 },
          ],
          direction: "right",
          pendingDirections: [],
          score: 0,
          kills: 0,
          alive: true,
        },
        {
          id: "p2",
          name: "Defender",
          colorIndex: 1,
          segments: [
            { x: 5, y: 4 },
            { x: 5, y: 5 }, // p1's nextHead (5,5) hits p2's middle body segment
            { x: 5, y: 6 },
            { x: 5, y: 7 },
          ],
          direction: "up",
          pendingDirections: [],
          score: 10,
          kills: 0,
          alive: true,
        },
      ],
      foods: [{ x: 11, y: 11, kind: "standard" }],
      status: "running",
      tick: 0,
      lastEatEvents: [],
      lastDeathEvents: [],
    };

    const next = stepArena(state, () => 0);
    const p1 = next.snakes.find((s) => s.id === "p1")!;
    const p2 = next.snakes.find((s) => s.id === "p2")!;

    expect(p1.alive).toBe(false);
    expect(p1.eliminatedBy).toBe("Defender");
    expect(p2.alive).toBe(true);
    expect(p2.kills).toBe(1);

    expect(next.lastDeathEvents).toHaveLength(1);
    expect(next.lastDeathEvents[0]).toMatchObject({
      snakeId: "p1",
      reason: "snake",
      killerId: "p2",
      droppedCount: 3,
    });

    const dropped = next.foods.filter((f) => f.kind === "dropped");
    expect(dropped).toHaveLength(3);
    const expectedColor = getSnakePalette(2).headHex;
    expect(dropped).toEqual(
      expect.arrayContaining([
        { x: 4, y: 5, kind: "dropped", color: expectedColor },
        { x: 3, y: 5, kind: "dropped", color: expectedColor },
        { x: 2, y: 5, kind: "dropped", color: expectedColor },
      ]),
    );
  });

  it("does not duplicate dropped food onto cells that already contain food", () => {
    const state: ArenaState = {
      config: {
        ...DEFAULT_ARENA_CONFIG,
        gridSize: 10,
        baselineFoodCount: 0,
      },
      snakes: [
        {
          id: "p1",
          name: "WallHit",
          colorIndex: 4,
          segments: [
            { x: 9, y: 2 },
            { x: 8, y: 2 },
            { x: 7, y: 2 },
          ],
          direction: "right", // hits right wall
          pendingDirections: [],
          score: 0,
          kills: 0,
          alive: true,
        },
        {
          id: "p2",
          name: "Survivor",
          colorIndex: 0,
          segments: [
            { x: 4, y: 4 },
            { x: 4, y: 5 },
            { x: 4, y: 6 },
          ],
          direction: "up",
          pendingDirections: [],
          score: 0,
          kills: 0,
          alive: true,
        },
      ],
      foods: [{ x: 8, y: 2, kind: "standard" }],
      status: "running",
      tick: 0,
      lastEatEvents: [],
      lastDeathEvents: [],
    };

    const next = stepArena(state, () => 0);
    expect(next.snakes.find((s) => s.id === "p1")!.alive).toBe(false);
    expect(next.snakes.find((s) => s.id === "p2")!.alive).toBe(true);

    // (8,2) already had standard food, so only (9,2) and (7,2) are newly dropped.
    const dropped = next.foods.filter((f) => f.kind === "dropped");
    expect(dropped.map((f) => ({ x: f.x, y: f.y }))).toEqual([
      { x: 9, y: 2 },
      { x: 7, y: 2 },
    ]);
  });

  it("eliminates both snakes on simultaneous head-on collision and drops both bodies", () => {
    const state: ArenaState = {
      config: {
        ...DEFAULT_ARENA_CONFIG,
        gridSize: 12,
        baselineFoodCount: 0,
      },
      snakes: [
        {
          id: "p1",
          name: "Left",
          colorIndex: 0,
          segments: [
            { x: 4, y: 5 },
            { x: 3, y: 5 },
          ],
          direction: "right",
          pendingDirections: [],
          score: 0,
          kills: 0,
          alive: true,
        },
        {
          id: "p2",
          name: "Right",
          colorIndex: 1,
          segments: [
            { x: 6, y: 5 },
            { x: 7, y: 5 },
          ],
          direction: "left",
          pendingDirections: [],
          score: 0,
          kills: 0,
          alive: true,
        },
      ],
      foods: [],
      status: "running",
      tick: 0,
      lastEatEvents: [],
      lastDeathEvents: [],
    };

    const next = stepArena(state, () => 0);
    expect(next.snakes.every((s) => !s.alive)).toBe(true);
    expect(next.lastDeathEvents).toHaveLength(2);
    expect(next.foods.filter((f) => f.kind === "dropped")).toHaveLength(4);
  });

  it("emits EatEvent, grows snake, and awards points when eating dropped food", () => {
    const droppedColor = getSnakePalette(3).headHex;
    const state: ArenaState = {
      config: {
        ...DEFAULT_ARENA_CONFIG,
        gridSize: 10,
        baselineFoodCount: 1,
      },
      snakes: [
        {
          id: "p1",
          name: "Hunter",
          colorIndex: 0,
          segments: [
            { x: 3, y: 3 },
            { x: 2, y: 3 },
            { x: 1, y: 3 },
          ],
          direction: "right",
          pendingDirections: [],
          score: 0,
          kills: 0,
          alive: true,
        },
      ],
      foods: [{ x: 4, y: 3, kind: "dropped", color: droppedColor }],
      status: "running",
      tick: 0,
      lastEatEvents: [],
      lastDeathEvents: [],
    };

    const next = stepArena(state, () => 0);
    const p1 = next.snakes[0];
    expect(p1.segments).toHaveLength(4);
    expect(p1.score).toBe(DEFAULT_ARENA_CONFIG.pointsPerFood);
    expect(next.lastEatEvents).toEqual([
      { x: 4, y: 3, color: droppedColor, snakeId: "p1" },
    ]);
    // Baseline standard food should be replenished.
    expect(next.foods.some((f) => f.kind === "standard")).toBe(true);
  });

  it("allows moving into another snake's vacated tail cell when that snake is not eating", () => {
    const state: ArenaState = {
      config: {
        ...DEFAULT_ARENA_CONFIG,
        gridSize: 10,
        baselineFoodCount: 0,
      },
      snakes: [
        {
          id: "p1",
          name: "Chaser",
          colorIndex: 0,
          segments: [
            { x: 4, y: 5 },
            { x: 4, y: 6 },
            { x: 4, y: 7 },
          ],
          direction: "up", // moves to (4,4), which is p2's tail
          pendingDirections: [],
          score: 0,
          kills: 0,
          alive: true,
        },
        {
          id: "p2",
          name: "Leader",
          colorIndex: 1,
          segments: [
            { x: 6, y: 4 },
            { x: 5, y: 4 },
            { x: 4, y: 4 },
          ],
          direction: "right", // moves to (7,4), vacating (4,4)
          pendingDirections: [],
          score: 0,
          kills: 0,
          alive: true,
        },
      ],
      foods: [],
      status: "running",
      tick: 0,
      lastEatEvents: [],
      lastDeathEvents: [],
    };

    const next = stepArena(state, () => 0);
    expect(next.snakes.every((s) => s.alive)).toBe(true);
  });
});

describe("queueArenaDirection and respawnSnake", () => {
  it("queues turns per snake while blocking 180-degree reversals", () => {
    let state = createArenaState(DEFAULT_ARENA_CONFIG, () => 0);
    state = addSnakeToArena(state, "p1", "Alice", () => 0);
    const dir = state.snakes[0].direction;
    const validTurn = dir === "up" || dir === "down" ? "left" : "up";
    const opposite =
      dir === "up"
        ? "down"
        : dir === "down"
          ? "up"
          : dir === "left"
            ? "right"
            : "left";

    const rejected = queueArenaDirection(state, "p1", opposite);
    expect(rejected.snakes[0].pendingDirections).toEqual([]);

    const accepted = queueArenaDirection(state, "p1", validTurn);
    expect(accepted.snakes[0].pendingDirections).toEqual([validTurn]);
  });

  it("respawns an eliminated snake alive while keeping its assigned color", () => {
    const deadState: ArenaState = {
      config: DEFAULT_ARENA_CONFIG,
      snakes: [
        {
          id: "p1",
          name: "Alice",
          colorIndex: 5,
          segments: [{ x: 0, y: 0 }],
          direction: "up",
          pendingDirections: [],
          score: 40,
          kills: 2,
          alive: false,
          eliminatedBy: "wall",
        },
      ],
      foods: [],
      status: "running",
      tick: 5,
      lastEatEvents: [],
      lastDeathEvents: [],
    };

    const revived = respawnSnake(deadState, "p1", () => 0.2);
    expect(revived.snakes[0].alive).toBe(true);
    expect(revived.snakes[0].colorIndex).toBe(5);
    expect(revived.snakes[0].segments).toHaveLength(3);
    expect(revived.snakes[0].eliminatedBy).toBeUndefined();
  });
});
