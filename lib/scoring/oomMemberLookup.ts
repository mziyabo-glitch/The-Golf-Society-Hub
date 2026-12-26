import type { OrderOfMeritEntry } from "@/lib/db_supabase/resultsRepo";

export function findOomEntryForMember(
  entries: readonly OrderOfMeritEntry[],
  memberId: string | null | undefined,
): OrderOfMeritEntry | undefined {
  if (!memberId) return undefined;
  return entries.find(
    (entry) => entry.memberId === memberId || (entry.aliasMemberIds ?? []).includes(memberId),
  );
}

export function indexOomEntriesByMemberId(
  entries: readonly OrderOfMeritEntry[],
): Map<string, OrderOfMeritEntry> {
  const map = new Map<string, OrderOfMeritEntry>();
  for (const entry of entries) {
    map.set(entry.memberId, entry);
    for (const aliasId of entry.aliasMemberIds ?? []) {
      if (!map.has(aliasId)) map.set(aliasId, entry);
    }
  }
  return map;
}
