export function shouldSkipTimedReload(opts: {
  nowMs: number;
  lastLoadAtMs: number;
  lastSocietyId: string | null;
  societyId: string;
  windowMs?: number;
  force?: boolean;
}): boolean {
  if (opts.force) return false;
  if (opts.lastSocietyId !== opts.societyId) return false;
  return opts.nowMs - opts.lastLoadAtMs < (opts.windowMs ?? 5000);
}
