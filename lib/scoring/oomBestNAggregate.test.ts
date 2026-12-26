import { describe, expect, it } from "vitest";
import { applyOomCountingToScores, isOomScoreDropped } from "@/lib/scoring/oomBestNAggregate";
import type { OomCountingRule } from "@/lib/scoring/oomCountingMode";

const ALL: OomCountingRule = { mode: "all", bestN: null };
const BEST_8: OomCountingRule = { mode: "best_n", bestN: 8 };
const BEST_10: OomCountingRule = { mode: "best_n", bestN: 10 };
const BEST_3: OomCountingRule = { mode: "best_n", bestN: 3 };

function scores(points: number[]) {
  return points.map((pts, i) => ({ eventId: `e${i + 1}`, points: pts }));
}

describe("applyOomCountingToScores", () => {
  it("sums every official score in all-games mode", () => {
    const result = applyOomCountingToScores(scores([25, 18, 15, 12, 10, 8, 6, 4, 2, 1]), ALL);
    expect(result.totalPoints).toBe(101);
    expect(result.eventsPlayed).toBe(10);
    expect(result.eventsCounted).toBe(10);
    expect(result.droppedEventIds).toEqual([]);
  });

  it("keeps the best 8 of 10 and drops the two lowest without changing inputs", () => {
    const input = scores([25, 18, 15, 12, 10, 8, 6, 4, 2, 1]);
    const snapshot = input.map((row) => ({ ...row }));
    const result = applyOomCountingToScores(input, BEST_8);
    expect(result.totalPoints).toBe(98);
    expect(result.eventsPlayed).toBe(10);
    expect(result.eventsCounted).toBe(8);
    expect(result.droppedPoints).toBe(3);
    expect(result.droppedEventIds.sort()).toEqual(["e10", "e9"]);
    expect(input).toEqual(snapshot);
  });

  it("counts best 10 of 12", () => {
    const result = applyOomCountingToScores(scores([25, 18, 15, 12, 10, 8, 6, 4, 2, 1, 1, 0]), BEST_10);
    expect(result.eventsPlayed).toBe(12);
    expect(result.eventsCounted).toBe(10);
    expect(result.totalPoints).toBe(101);
    expect(result.droppedPoints).toBe(1);
  });

  it("counts every game when the player has fewer than N results", () => {
    const result = applyOomCountingToScores(scores([25, 18, 10]), BEST_8);
    expect(result.totalPoints).toBe(53);
    expect(result.eventsPlayed).toBe(3);
    expect(result.eventsCounted).toBe(3);
    expect(result.droppedEventIds).toEqual([]);
  });

  it("counts every game when the player has exactly N results", () => {
    const result = applyOomCountingToScores(scores([25, 18, 15, 12, 10, 8, 6, 4]), BEST_8);
    expect(result.totalPoints).toBe(98);
    expect(result.eventsCounted).toBe(8);
    expect(result.droppedEventIds).toEqual([]);
  });

  it("supports a custom N", () => {
    const result = applyOomCountingToScores(scores([10, 8, 6, 4, 2]), BEST_3);
    expect(result.totalPoints).toBe(24);
    expect(result.eventsCounted).toBe(3);
    expect(result.droppedEventIds).toHaveLength(2);
  });

  it("keeps tied cutoff scores deterministic and totals independent of drop order", () => {
    const result = applyOomCountingToScores(
      [
        { eventId: "b", points: 10 },
        { eventId: "a", points: 10 },
        { eventId: "c", points: 10 },
        { eventId: "d", points: 4 },
      ],
      BEST_3,
    );
    expect(result.totalPoints).toBe(30);
    expect(result.countedEventIds).toEqual(["a", "b", "c"]);
    expect(result.droppedEventIds).toEqual(["d"]);
  });

  it("ignores duplicate event rows by keeping one score per event", () => {
    const result = applyOomCountingToScores(
      [
        { eventId: "e1", points: 25 },
        { eventId: "e1", points: 18 },
        { eventId: "e2", points: 10 },
      ],
      ALL,
    );
    expect(result.eventsPlayed).toBe(2);
    expect(result.totalPoints).toBe(28);
  });

  it("recalculates cleanly when switching from best N back to all games", () => {
    const input = scores([25, 18, 15, 12, 10, 8, 6, 4, 2, 1]);
    const best = applyOomCountingToScores(input, BEST_8);
    const all = applyOomCountingToScores(input, ALL);
    expect(best.totalPoints).toBe(98);
    expect(all.totalPoints).toBe(101);
    expect(all.eventsCounted).toBe(10);
  });
});

describe("isOomScoreDropped", () => {
  it("marks dropped scores only in best-N mode", () => {
    expect(isOomScoreDropped("e9", ["e1", "e2"], BEST_8)).toBe(true);
    expect(isOomScoreDropped("e1", ["e1", "e2"], BEST_8)).toBe(false);
    expect(isOomScoreDropped("e9", ["e1"], ALL)).toBe(false);
  });
});

describe("non-OOM exclusion stays outside counting", () => {
  it("only aggregates the official OOM scores the caller supplies", () => {
    const officialOomOnly = scores([25, 18]);
    const result = applyOomCountingToScores(officialOomOnly, BEST_8);
    expect(result.totalPoints).toBe(43);
    expect(result.eventsPlayed).toBe(2);
  });
});
