import {
  OOM_COUNTING_MODE_BEST_N,
  type OomCountingRule,
} from "@/lib/scoring/oomCountingMode";

export type OomEventScore = {
  eventId: string;
  points: number;
};

export type OomCountedScores = {
  totalPoints: number;
  eventsPlayed: number;
  eventsCounted: number;
  countedEventIds: string[];
  droppedEventIds: string[];
  droppedPoints: number;
};

function compareScoresDesc(a: OomEventScore, b: OomEventScore): number {
  if (b.points !== a.points) return b.points - a.points;
  return a.eventId.localeCompare(b.eventId);
}

/**
 * Apply All vs Best-N counting to one player's official OOM event scores.
 * Underlying event rows are not mutated. If the player has fewer than N games,
 * every played official OOM game still counts.
 */
export function applyOomCountingToScores(
  scores: readonly OomEventScore[],
  rule: OomCountingRule,
): OomCountedScores {
  const unique = new Map<string, OomEventScore>();
  for (const score of scores) {
    const eventId = String(score.eventId);
    if (!eventId) continue;
    unique.set(eventId, { eventId, points: Number(score.points) || 0 });
  }

  const played = [...unique.values()];
  const eventsPlayed = played.length;
  const allPoints = played.reduce((sum, row) => sum + row.points, 0);

  if (rule.mode !== OOM_COUNTING_MODE_BEST_N || rule.bestN == null || eventsPlayed <= rule.bestN) {
    return {
      totalPoints: allPoints,
      eventsPlayed,
      eventsCounted: eventsPlayed,
      countedEventIds: played.map((row) => row.eventId),
      droppedEventIds: [],
      droppedPoints: 0,
    };
  }

  const ranked = [...played].sort(compareScoresDesc);
  const counted = ranked.slice(0, rule.bestN);
  const dropped = ranked.slice(rule.bestN);
  const totalPoints = counted.reduce((sum, row) => sum + row.points, 0);
  const droppedPoints = dropped.reduce((sum, row) => sum + row.points, 0);

  return {
    totalPoints,
    eventsPlayed,
    eventsCounted: counted.length,
    countedEventIds: counted.map((row) => row.eventId),
    droppedEventIds: dropped.map((row) => row.eventId),
    droppedPoints,
  };
}

export function isOomScoreDropped(
  eventId: string,
  countedEventIds: readonly string[] | undefined,
  rule: OomCountingRule,
): boolean {
  if (rule.mode !== OOM_COUNTING_MODE_BEST_N) return false;
  if (!countedEventIds) return false;
  return !countedEventIds.includes(eventId);
}
