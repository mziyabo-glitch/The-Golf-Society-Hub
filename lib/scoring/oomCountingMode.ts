/**
 * Per-society Order of Merit counting rule.
 * Event-level F1 points stay unchanged; this only decides which official
 * OOM scores are included in season totals.
 */

export const OOM_COUNTING_MODE_ALL = "all" as const;
export const OOM_COUNTING_MODE_BEST_N = "best_n" as const;

export type OomCountingMode = typeof OOM_COUNTING_MODE_ALL | typeof OOM_COUNTING_MODE_BEST_N;

export const OOM_BEST_N_PRESETS = [8, 10] as const;
export const OOM_BEST_N_MIN = 1;
export const OOM_BEST_N_MAX = 99;
export const OOM_BEST_N_DEFAULT = 8;

export type OomCountingRule = {
  mode: OomCountingMode;
  /** Used when mode is best_n. Kept when switching back to all so ManCos can restore it. */
  bestN: number | null;
};

export const DEFAULT_OOM_COUNTING_RULE: OomCountingRule = {
  mode: OOM_COUNTING_MODE_ALL,
  bestN: null,
};

export function isOomCountingMode(value: unknown): value is OomCountingMode {
  return value === OOM_COUNTING_MODE_ALL || value === OOM_COUNTING_MODE_BEST_N;
}

export function parseOomBestN(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) {
    return value >= OOM_BEST_N_MIN && value <= OOM_BEST_N_MAX ? value : null;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value.trim());
    if (Number.isInteger(n) && n >= OOM_BEST_N_MIN && n <= OOM_BEST_N_MAX) return n;
  }
  return null;
}

export function parseSocietyOomCountingRule(
  input:
    | {
        oom_counting_mode?: unknown;
        oomCountingMode?: unknown;
        oom_best_n?: unknown;
        oomBestN?: unknown;
        [key: string]: unknown;
      }
    | null
    | undefined,
): OomCountingRule {
  if (!input) return { ...DEFAULT_OOM_COUNTING_RULE };

  const rawMode = input.oom_counting_mode ?? input.oomCountingMode;
  const mode: OomCountingMode = isOomCountingMode(rawMode) ? rawMode : OOM_COUNTING_MODE_ALL;
  const bestN = parseOomBestN(input.oom_best_n ?? input.oomBestN);

  if (mode === OOM_COUNTING_MODE_BEST_N) {
    return { mode, bestN: bestN ?? OOM_BEST_N_DEFAULT };
  }
  return { mode: OOM_COUNTING_MODE_ALL, bestN };
}

export type OomCountingSaveInput = {
  mode: unknown;
  bestN?: unknown;
};

export type OomCountingSaveResult =
  | { ok: true; rule: OomCountingRule }
  | { ok: false; message: string };

export function validateOomCountingSave(input: OomCountingSaveInput): OomCountingSaveResult {
  if (!isOomCountingMode(input.mode)) {
    return { ok: false, message: "Choose All OOM games or Best N OOM games." };
  }

  if (input.mode === OOM_COUNTING_MODE_ALL) {
    const kept = input.bestN == null || input.bestN === "" ? null : parseOomBestN(input.bestN);
    if (input.bestN != null && input.bestN !== "" && kept == null) {
      return { ok: false, message: `Best N must be a whole number from ${OOM_BEST_N_MIN} to ${OOM_BEST_N_MAX}.` };
    }
    return { ok: true, rule: { mode: OOM_COUNTING_MODE_ALL, bestN: kept } };
  }

  const bestN = parseOomBestN(input.bestN);
  if (bestN == null) {
    return { ok: false, message: `Best N must be a whole number from ${OOM_BEST_N_MIN} to ${OOM_BEST_N_MAX}.` };
  }
  return { ok: true, rule: { mode: OOM_COUNTING_MODE_BEST_N, bestN } };
}

export function formatOomCountingRuleLabel(rule: OomCountingRule): string {
  if (rule.mode === OOM_COUNTING_MODE_BEST_N && rule.bestN != null) {
    return `Best ${rule.bestN} OOM games count`;
  }
  return "All OOM games count";
}

export function formatOomPlayedCountedLabel(eventsPlayed: number, eventsCounted: number, rule: OomCountingRule): string {
  if (rule.mode === OOM_COUNTING_MODE_BEST_N) {
    return `${eventsCounted} counted · ${eventsPlayed} played`;
  }
  return `${eventsPlayed} event${eventsPlayed === 1 ? "" : "s"}`;
}

export function formatOomEventsColumn(eventsPlayed: number, eventsCounted: number, rule: OomCountingRule): string {
  if (rule.mode === OOM_COUNTING_MODE_BEST_N && eventsPlayed > 0) {
    return `${eventsCounted}/${eventsPlayed}`;
  }
  return String(eventsPlayed);
}

export function canManageOomCountingMode(member: { roles?: string[] | null; role?: string | null } | null | undefined): boolean {
  const raw = member?.roles ?? member?.role;
  const roles = (Array.isArray(raw) ? raw : raw ? [raw] : []).map((r) => String(r).toUpperCase());
  return roles.some((r) => r === "CAPTAIN" || r === "TREASURER" || r === "SECRETARY" || r === "HANDICAPPER");
}
