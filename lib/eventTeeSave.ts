/**
 * Keep an existing tee_id when the tee list failed to load.
 * Only clear when the user changed course or explicitly chose manual/no tee.
 */
export function resolveTeeIdForEventSave(opts: {
  teeId: string | null | undefined;
  courseId: string | null | undefined;
  loadedTeeIds: readonly string[];
  teesLoaded: boolean;
  courseChanged: boolean;
  manualTee: boolean;
  previousTeeId?: string | null;
}): { teeId: string | null | undefined; clearedBecauseMissing: boolean } {
  if (opts.manualTee) return { teeId: null, clearedBecauseMissing: false };
  if (opts.courseChanged) return { teeId: opts.teeId ?? null, clearedBecauseMissing: false };

  const teeId = opts.teeId;
  if (!teeId || !opts.courseId) return { teeId, clearedBecauseMissing: false };

  if (!opts.teesLoaded || opts.loadedTeeIds.length === 0) {
    return { teeId: opts.previousTeeId ?? teeId, clearedBecauseMissing: false };
  }

  if (!opts.loadedTeeIds.includes(String(teeId))) {
    return { teeId: null, clearedBecauseMissing: true };
  }
  return { teeId, clearedBecauseMissing: false };
}
