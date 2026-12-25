// lib/db_supabase/memberRepo.ts
// Member management - uses singleton supabase client
// IMPORTANT: Only send columns that exist in the members table:
// id, society_id, user_id, name, email, role, paid, amount_paid_pence, paid_at, created_at, display_name, whs_number, handicap_index, gender
// annual_fee_paid, annual_fee_paid_at, annual_fee_note, has_seat

import { supabase } from "@/lib/supabase";
import { normalizeMemberDocId } from "@/lib/memberDocUtils";

export type Gender = "male" | "female" | null;

export type MemberDoc = {
  id: string;
  society_id: string;
  user_id?: string | null;
  /** Rare: global person key if present in DB (joint dedupe). */
  person_id?: string | null;
  name?: string;
  /** Optional split name fields if present in DB */
  first_name?: string | null;
  last_name?: string | null;
  display_name?: string;
  displayName?: string; // alias for name (camelCase for app compatibility)
  email?: string;
  role?: string;
  roles?: string[]; // computed from role for compatibility
  paid?: boolean;
  amount_paid_pence?: number;
  paid_at?: string | null;
  created_at?: string;
  // WHS / Handicap fields
  whs_number?: string | null;
  handicap_index?: number | null;
  whsNumber?: string | null; // camelCase alias
  handicapIndex?: number | null; // camelCase alias
  // Gender for tee selection
  gender?: Gender;
  // Annual membership fee tracking
  annual_fee_paid?: boolean;
  annual_fee_paid_at?: string | null;
  annual_fee_note?: string | null;
  // camelCase aliases for fee fields
  annualFeePaid?: boolean;
  annualFeePaidAt?: string | null;
  annualFeeNote?: string | null;
  // Licence seat assignment
  has_seat?: boolean;
  hasSeat?: boolean; // camelCase alias
  // Handicap lock
  handicap_lock?: boolean;
  handicapLock?: boolean;
  handicap_updated_at?: string | null;
  handicapUpdatedAt?: string | null;
  handicap_updated_by?: string | null;
  emergency_contact?: string | null;
};

export { memberDocFromRegistrationRow, normalizeMemberDocId } from "@/lib/memberDocUtils";

function mapJointVisibilityMember(row: Record<string, unknown>): MemberDoc {
  const id = String(row.member_id ?? row.id ?? "").trim();
  return mapMember({ ...row, id });
}

function mapMember(row: any): MemberDoc {
  return {
    ...row,
    id: normalizeMemberDocId(row),
    displayName: row.name || row.display_name,
    roles: row.role ? [row.role] : ["member"],
    whsNumber: row.whs_number ?? null,
    handicapIndex: row.handicap_index ?? null,
    gender: row.gender ?? null,
    // Map fee fields to camelCase
    annualFeePaid: row.annual_fee_paid ?? false,
    annualFeePaidAt: row.annual_fee_paid_at ?? null,
    annualFeeNote: row.annual_fee_note ?? null,
    // Licence seat
    hasSeat: row.has_seat ?? false,
    // Handicap lock
    handicapLock: row.handicap_lock ?? false,
    handicapUpdatedAt: row.handicap_updated_at ?? null,
  };
}

/**
 * Creates a new member in "members" table and returns the new memberId.
 * Only sends valid columns: society_id, user_id, name, email, role, paid, amount_paid_pence
 *
 * Founding captain membership is created through `create_society_founder_member`.
 * Join and ManCo add flows use their own authorized RPCs.
 */
export async function createMember(
  societyId: string,
  data?: {
    displayName?: string;
    name?: string;
    roles?: string[];
    userId?: string;
    email?: string;
  }
): Promise<string> {
  console.log("[memberRepo] createMember start");

  if (!societyId) throw new Error("createMember: missing societyId");

  // Verify auth state and validate user_id matches
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError) {
    console.error("[memberRepo] Auth error:", authError.message);
    throw new Error("Authentication error: " + authError.message);
  }

  const authUid = authData?.user?.id;
  if (!authUid) {
    console.error("[memberRepo] No authenticated user found");
    throw new Error("You must be signed in to create a member record.");
  }

  const safe = data ?? {};

  // App-level safety: Ensure user_id matches auth.uid() (RLS enforces this too)
  if (safe.userId && safe.userId !== authUid) {
    console.error("[memberRepo] user_id mismatch - cannot create member for another user:", {
      providedUserId: safe.userId,
      authUid: authUid,
    });
    throw new Error("Permission denied. You can only add yourself as a member.");
  }

  // Use first role or default to "member"
  const role = Array.isArray(safe.roles) && safe.roles.length > 0
    ? safe.roles[0]
    : "member";

  const name = safe.displayName ?? safe.name ?? "Member";

  if (String(role).toLowerCase() !== "captain") {
    throw new Error("Direct member creation is limited to the founding captain. Use join or ManCo add instead.");
  }

  console.log("[memberRepo] createMember via create_society_founder_member", {
    societyId,
    name,
  });

  const { data: memberId, error } = await supabase.rpc("create_society_founder_member", {
    p_society_id: societyId,
    p_name: name,
    p_email: safe.email ?? null,
  });

  if (error) {
    console.error("[memberRepo] createMember failed:", {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
    });
    throw new Error(error.message || "Failed to create member");
  }

  if (!memberId) {
    throw new Error("Failed to create member");
  }

  console.log("[memberRepo] createMember success:", memberId);
  return String(memberId);
}

/**
 * Find existing membership for a user in a society
 * Returns the member if found, null otherwise
 */
export async function findMemberByUserAndSociety(
  societyId: string,
  userId: string
): Promise<MemberDoc | null> {
  console.log("[memberRepo] findMemberByUserAndSociety:", { societyId, userId });

  const { data, error } = await supabase
    .from("members")
    .select("*")
    .eq("society_id", societyId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    console.error("[memberRepo] findMemberByUserAndSociety failed:", {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
    });
    // Don't throw - just return null if we can't find it
    return null;
  }

  if (data) {
    console.log("[memberRepo] Found existing membership:", data.id);
    return mapMember(data);
  }

  console.log("[memberRepo] No existing membership found");
  return null;
}

/**
 * Get a single member by ID
 */
export async function getMember(memberId: string): Promise<MemberDoc | null> {
  const { data, error } = await supabase
    .from("members")
    .select("*")
    .eq("id", memberId)
    .maybeSingle();

  if (error) {
    console.error("[memberRepo] getMember failed:", {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
    });
    throw new Error(error.message || "Failed to get member");
  }
  return data ? mapMember(data) : null;
}

const MEMBERS_BY_IDS_CHUNK = 120;

/**
 * Load many members by id (e.g. registrations include players from other societies on joint events).
 * RLS may omit rows the user cannot see; callers should still handle missing ids.
 */
export async function getMembersByIds(memberIds: string[]): Promise<MemberDoc[]> {
  const ids = [...new Set(memberIds.map((id) => id?.trim()).filter(Boolean) as string[])];
  if (ids.length === 0) return [];

  const all: MemberDoc[] = [];
  for (let i = 0; i < ids.length; i += MEMBERS_BY_IDS_CHUNK) {
    const slice = ids.slice(i, i + MEMBERS_BY_IDS_CHUNK);
    const { data, error } = await supabase.from("members").select("*").in("id", slice);
    if (error) {
      console.error("[memberRepo] getMembersByIds failed:", error.message);
      continue;
    }
    all.push(...(data ?? []).map(mapMember));
  }
  return all;
}

/**
 * Members visible to the current user in any of the given societies, restricted to the given user_ids.
 * Used to enrich rivalry participant names when co-members share a society.
 */
export async function getMembersByUserIdsInSocieties(
  userIds: string[],
  societyIds: string[],
): Promise<MemberDoc[]> {
  const uids = [...new Set(userIds.map((id) => id?.trim()).filter(Boolean) as string[])];
  const sids = [...new Set(societyIds.map((id) => id?.trim()).filter(Boolean) as string[])];
  if (uids.length === 0 || sids.length === 0) return [];

  const { data, error } = await supabase
    .from("members")
    .select("*")
    .in("society_id", sids)
    .in("user_id", uids);

  if (error) {
    console.error("[memberRepo] getMembersByUserIdsInSocieties failed:", error.message);
    return [];
  }
  return (data ?? []).map(mapMember);
}

/**
 * Get members for a society (RLS: rows visible if society is in the user's memberships
 * `my_society_ids()` or the row is `user_id = auth.uid()`). Querying a society the user
 * does not belong to returns **zero rows** — unlike bootstrap, which selects **your** row
 * by `society_id` + `user_id` for the active society.
 */
export async function getMembersBySocietyId(
  societyId: string
): Promise<MemberDoc[]> {
  const queryFilters = { society_id: societyId, order: "created_at desc" };
  const { data, error } = await supabase
    .from("members")
    .select("*")
    .eq("society_id", societyId)
    .order("created_at", { ascending: false });

  let userId: string | null = null;
  if (__DEV__) {
    const { data: authData } = await supabase.auth.getUser();
    userId = authData?.user?.id ?? null;
  }

  if (error) {
    if (__DEV__) {
      console.log("[joint-member-query]", {
        societyId,
        userId,
        queryFilters,
        rowCount: 0,
        firstRow: null,
        error: error.message,
      });
    }
    console.error("[memberRepo] getMembersBySocietyId failed:", {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
    });
    throw new Error(error.message || "Failed to load members");
  }

  const members = (data ?? []).map(mapMember);
  if (__DEV__) {
    console.log("[joint-member-query]", {
      societyId,
      userId,
      queryFilters,
      rowCount: members.length,
      firstRow: data?.[0] ?? null,
      error: null,
    });
  }
  return members;
}

/**
 * Joint-event scoped member visibility for tee-sheet hydration.
 * Uses SECURITY DEFINER RPC to avoid cross-society members RLS recursion.
 */
export async function getJointEventMemberVisibility(
  eventId: string,
): Promise<MemberDoc[]> {
  if (!eventId?.trim()) return [];
  const { data, error } = await supabase.rpc("get_joint_event_member_visibility", {
    p_event_id: eventId,
  });
  if (error) {
    console.error("[memberRepo] getJointEventMemberVisibility failed:", {
      eventId,
      message: error.message,
      code: error.code,
      details: error.details,
      hint: error.hint,
    });
    throw new Error(error.message || "Failed to load joint event members");
  }
  return (data ?? []).map(mapJointVisibilityMember);
}

/**
 * Update member document
 * ONLY sends columns that exist in the members table
 * Note: societyId param is for API compatibility but not used
 */
export async function updateMemberDoc(
  _societyId: string,
  memberId: string,
  updates: Partial<{
    displayName: string;
    name: string;
    email: string;
    role: string;
    paid: boolean;
    amount_paid_pence: number;
    paid_at: string | null;
  }>
): Promise<void> {
  const payload: Record<string, unknown> = {};

  // Only include fields that exist in the DB schema
  if (updates.displayName !== undefined) payload.name = updates.displayName;
  if (updates.name !== undefined) payload.name = updates.name;
  if (updates.email !== undefined) payload.email = updates.email;
  if (updates.role !== undefined) payload.role = updates.role;
  if (updates.paid !== undefined) payload.paid = updates.paid;
  if (updates.amount_paid_pence !== undefined) payload.amount_paid_pence = updates.amount_paid_pence;
  if (updates.paid_at !== undefined) payload.paid_at = updates.paid_at;

  // Don't update if nothing to change
  if (Object.keys(payload).length === 0) {
    console.log("[memberRepo] updateMemberDoc: no valid fields to update");
    return;
  }

  console.log("[memberRepo] updateMemberDoc payload:", JSON.stringify(payload, null, 2));

  const { error } = await supabase
    .from("members")
    .update(payload)
    .eq("id", memberId);

  if (error) {
    console.error("[memberRepo] updateMemberDoc failed:", {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
    });
    throw new Error(error.message || "Failed to update member");
  }
}

/**
 * Mirror `profiles.full_name` onto the active society `members.name` after the user saves "My Profile".
 * Event/tee/RSVP UIs resolve display names from `members` first; without this, those surfaces stay stale.
 */
export async function syncMemberIdentityFromProfile(opts: {
  societyId: string;
  memberId: string;
  fullName: string;
}): Promise<void> {
  const name = opts.fullName.trim();
  if (!name) return;
  await updateMemberDoc(opts.societyId, opts.memberId, { name });
}

/**
 * Server-side sync path: mirror `profiles.full_name` to ALL `members.name` rows for auth.uid().
 * Returns number of member rows updated.
 */
export async function syncMyMembershipNamesFromProfile(): Promise<number> {
  const { data, error } = await supabase.rpc("sync_my_membership_names_from_profile");
  if (error) {
    console.error("[memberRepo] syncMyMembershipNamesFromProfile RPC:", error.message);
    throw new Error(error.message || "Failed to sync membership names");
  }
  const n = typeof data === "number" ? data : Number(data ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Delete a member
 */
export async function deleteMember(memberId: string): Promise<void> {
  if (!memberId) throw new Error("deleteMember: missing memberId");

  const { error } = await supabase.from("members").delete().eq("id", memberId);

  if (error) {
    console.error("[memberRepo] deleteMember failed:", {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
    });
    throw new Error(error.message || "Failed to delete member");
  }
}

/**
 * Add a member as Captain (uses RPC to bypass RLS)
 *
 * This function calls the `add_member_as_captain` Supabase RPC which:
 * - Validates the caller is ManCo (captain, secretary, handicapper, or treasurer)
 * - Inserts a new member with user_id = NULL (placeholder until they join the app)
 * - Returns the inserted member
 *
 * @param societyId - The society to add the member to
 * @param name - The member's display name
 * @param email - Optional email address
 * @param role - The member's role (defaults to 'member')
 * @returns The new member's data
 */
export async function addMemberAsCaptain(
  societyId: string,
  name: string,
  email?: string | null,
  role: string = "member"
): Promise<MemberDoc> {
  console.log("[memberRepo] addMemberAsCaptain RPC starting:", {
    societyId,
    name,
    email: email || "(none)",
    role,
  });

  if (!societyId) throw new Error("addMemberAsCaptain: missing societyId");
  if (!name || !name.trim()) throw new Error("addMemberAsCaptain: missing name");

  const { data, error } = await supabase.rpc("add_member_as_captain", {
    p_society_id: societyId,
    p_name: name.trim(),
    p_email: email?.trim() || null,
    p_role: role.toLowerCase(),
  });

  if (error) {
    console.error("[memberRepo] addMemberAsCaptain RPC error:", {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
    });

    // Provide user-friendly error messages
    if (error.message?.includes("Permission denied") || error.message?.includes("Only")) {
      throw new Error("Only ManCo (captain, treasurer, secretary, or handicapper) can add members.");
    }
    if (error.message?.includes("Not authenticated")) {
      throw new Error("Please sign in to add members.");
    }
    if (error.message?.includes("name is required")) {
      throw new Error("Member name is required.");
    }

    throw new Error(error.message || "Failed to add member");
  }

  // RPC returns an array with the inserted row
  const row = Array.isArray(data) ? data[0] : data;

  if (!row || !row.id) {
    console.error("[memberRepo] addMemberAsCaptain: no data returned");
    throw new Error("Failed to add member - no data returned");
  }

  console.log("[memberRepo] addMemberAsCaptain RPC success, member id:", row.id);

  return mapMember(row);
}

/**
 * Update a member's WHS number and handicap index (Captain/Handicapper only)
 *
 * This function calls the `update_member_handicap` Supabase RPC which:
 * - Validates the caller is a Captain or Handicapper of the society
 * - Updates the member's WHS number and handicap index
 * - Returns the updated member data
 *
 * @param memberId - The member to update
 * @param whsNumber - Optional WHS number (pass null to clear)
 * @param handicapIndex - Optional handicap index (pass null to clear)
 * @returns The updated member data
 */
export async function updateMemberHandicap(
  memberId: string,
  whsNumber?: string | null,
  handicapIndex?: number | null
): Promise<MemberDoc> {
  console.log("[memberRepo] updateMemberHandicap RPC starting:", {
    memberId,
    whsNumber: whsNumber ?? "(unchanged)",
    handicapIndex: handicapIndex ?? "(unchanged)",
  });

  if (!memberId) throw new Error("updateMemberHandicap: missing memberId");

  const { data, error } = await supabase.rpc("update_member_handicap", {
    p_member_id: memberId,
    p_whs_number: whsNumber,
    p_handicap_index: handicapIndex,
  });

  if (error) {
    console.error("[memberRepo] updateMemberHandicap RPC error:", {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
    });

    // Provide user-friendly error messages
    if (error.message?.includes("Permission denied")) {
      throw new Error("Only Captain or Handicapper can update handicaps.");
    }
    if (error.message?.includes("Not authenticated")) {
      throw new Error("Please sign in to update handicaps.");
    }
    if (error.message?.includes("Member not found")) {
      throw new Error("Member not found.");
    }
    if (error.message?.includes("Handicap index must be")) {
      throw new Error("Handicap index must be between -10 and 54.");
    }

    throw new Error(error.message || "Failed to update handicap");
  }

  // RPC returns an array with the updated row
  const row = Array.isArray(data) ? data[0] : data;

  if (!row || !row.id) {
    console.error("[memberRepo] updateMemberHandicap: no data returned");
    throw new Error("Failed to update handicap - no data returned");
  }

  console.log("[memberRepo] updateMemberHandicap RPC success, member id:", row.id);

  return mapMember(row);
}

/**
 * Update a member (unified function)
 *
 * Updates member fields and optionally handicap data.
 * Throws on Supabase error and returns the updated member.
 *
 * @param memberId - The member to update
 * @param patch - Fields to update
 * @returns The updated member data
 */
export async function updateMember(
  memberId: string,
  patch: Partial<{
    name: string;
    displayName: string;
    email: string;
    whsNumber: string | null;
    handicapIndex: number | null;
    gender: Gender;
  }>
): Promise<MemberDoc> {
  console.log("[memberRepo] updateMember starting:", { memberId, patch });

  if (!memberId) throw new Error("updateMember: missing memberId");

  // Build payload for basic fields
  const basicPayload: Record<string, unknown> = {};

  if (patch.name !== undefined) basicPayload.name = patch.name;
  if (patch.displayName !== undefined) basicPayload.name = patch.displayName;
  if (patch.email !== undefined) basicPayload.email = patch.email;
  if (patch.gender !== undefined) basicPayload.gender = patch.gender;

  // Update basic fields if any
  if (Object.keys(basicPayload).length > 0) {
    console.log("[memberRepo] updateMember basic payload:", basicPayload);

    const { error } = await supabase
      .from("members")
      .update(basicPayload)
      .eq("id", memberId);

    if (error) {
      console.error("[memberRepo] updateMember basic fields failed:", {
        message: error.message,
        details: error.details,
        hint: error.hint,
        code: error.code,
      });
      throw new Error(error.message || "Failed to update member");
    }
  }

  // Update handicap fields if provided (uses RPC for permission check)
  const hasHandicapUpdate =
    patch.whsNumber !== undefined || patch.handicapIndex !== undefined;

  if (hasHandicapUpdate) {
    // Validate handicap range
    if (patch.handicapIndex !== undefined && patch.handicapIndex !== null) {
      if (patch.handicapIndex < -10 || patch.handicapIndex > 54) {
        throw new Error("Handicap index must be between -10 and 54.");
      }
    }

    return await updateMemberHandicap(
      memberId,
      patch.whsNumber,
      patch.handicapIndex
    );
  }

  // Fetch and return updated member
  const updated = await getMember(memberId);
  if (!updated) {
    throw new Error("Member not found after update");
  }

  console.log("[memberRepo] updateMember success:", updated.id);
  return updated;
}

// =====================================================
// MANCO ROLE HOLDERS
// =====================================================

export type ManCoRoleHolder = {
  role: string;
  name: string;
};

export type ManCoDetails = {
  captain: string | null;
  secretary: string | null;
  treasurer: string | null;
  handicapper: string | null;
};

/**
 * Get ManCo role holders for a society
 * Returns the name of each role holder, or null if not assigned
 * If multiple holders exist for a role, joins names with comma
 */
export async function getManCoRoleHolders(societyId: string): Promise<ManCoDetails> {
  console.log("[memberRepo] getManCoRoleHolders:", societyId);

  const { data, error } = await supabase
    .from("members")
    .select("name, role")
    .eq("society_id", societyId)
    .in("role", ["captain", "secretary", "treasurer", "handicapper"]);

  if (error) {
    console.error("[memberRepo] getManCoRoleHolders error:", error);
    return {
      captain: null,
      secretary: null,
      treasurer: null,
      handicapper: null,
    };
  }

  // Group by role
  const roleMap: Record<string, string[]> = {
    captain: [],
    secretary: [],
    treasurer: [],
    handicapper: [],
  };

  for (const member of data || []) {
    const role = member.role?.toLowerCase();
    if (role && roleMap[role]) {
      roleMap[role].push(member.name || "Unknown");
    }
  }

  return {
    captain: roleMap.captain.length > 0 ? roleMap.captain.join(", ") : null,
    secretary: roleMap.secretary.length > 0 ? roleMap.secretary.join(", ") : null,
    treasurer: roleMap.treasurer.length > 0 ? roleMap.treasurer.join(", ") : null,
    handicapper: roleMap.handicapper.length > 0 ? roleMap.handicapper.join(", ") : null,
  };
}

// =====================================================
// ANNUAL MEMBERSHIP FEE FUNCTIONS (Captain/Treasurer only)
// =====================================================

/**
 * Update a member's annual fee payment status
 * Only Captain or Treasurer can perform this action (enforced by RLS)
 *
 * @param memberId - The member to update
 * @param paid - Whether the fee is paid
 * @param note - Optional note about the payment
 * @returns The updated member data
 */
export async function updateMemberFeeStatus(
  memberId: string,
  paid: boolean,
  note?: string | null
): Promise<MemberDoc> {
  console.log("[memberRepo] updateMemberFeeStatus:", { memberId, paid, note });

  if (!memberId) throw new Error("updateMemberFeeStatus: missing memberId");

  const payload: Record<string, unknown> = {
    annual_fee_paid: paid,
    annual_fee_paid_at: paid ? new Date().toISOString().split("T")[0] : null,
  };

  // Only update note if provided (allow explicit null to clear)
  if (note !== undefined) {
    payload.annual_fee_note = note;
  }

  const { error } = await supabase
    .from("members")
    .update(payload)
    .eq("id", memberId);

  if (error) {
    console.error("[memberRepo] updateMemberFeeStatus failed:", {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
    });

    // Handle RLS permission errors
    if (error.code === "42501" || error.message?.includes("row-level security")) {
      throw new Error("Only Captain or Treasurer can update fee status.");
    }

    throw new Error(error.message || "Failed to update fee status");
  }

  // Fetch and return updated member
  const updated = await getMember(memberId);
  if (!updated) {
    throw new Error("Member not found after update");
  }

  console.log("[memberRepo] updateMemberFeeStatus success:", memberId);
  return updated;
}

/**
 * Get fee summary for a society
 * Returns counts and totals for membership fee tracking
 *
 * @param societyId - The society to get summary for
 * @param annualFeePence - The annual fee amount in pence
 * @returns Fee summary with counts and amounts
 */
export type FeeSummary = {
  totalMembers: number;
  paidCount: number;
  unpaidCount: number;
  expectedPence: number;  // totalMembers * annualFeePence
  receivedPence: number;  // paidCount * annualFeePence
  outstandingPence: number; // unpaidCount * annualFeePence
};

export async function getMemberFeeSummary(
  societyId: string,
  annualFeePence: number
): Promise<FeeSummary> {
  console.log("[memberRepo] getMemberFeeSummary:", { societyId, annualFeePence });

  const { data, error } = await supabase
    .from("members")
    .select("id, annual_fee_paid")
    .eq("society_id", societyId);

  if (error) {
    console.error("[memberRepo] getMemberFeeSummary failed:", {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
    });
    throw new Error(error.message || "Failed to get fee summary");
  }

  const members = data || [];
  const totalMembers = members.length;
  const paidCount = members.filter((m) => m.annual_fee_paid === true).length;
  const unpaidCount = totalMembers - paidCount;

  const fee = annualFeePence || 0;

  return {
    totalMembers,
    paidCount,
    unpaidCount,
    expectedPence: totalMembers * fee,
    receivedPence: paidCount * fee,
    outstandingPence: unpaidCount * fee,
  };
}

/**
 * Reset all members' annual fee status to unpaid
 * Useful at the start of a new membership year
 * Only Captain or Treasurer can perform this action (enforced by RLS)
 *
 * @param societyId - The society to reset fees for
 */
export async function resetAllMemberFees(societyId: string): Promise<void> {
  console.log("[memberRepo] resetAllMemberFees:", societyId);

  if (!societyId) throw new Error("resetAllMemberFees: missing societyId");

  const { error } = await supabase
    .from("members")
    .update({
      annual_fee_paid: false,
      annual_fee_paid_at: null,
      annual_fee_note: null,
    })
    .eq("society_id", societyId);

  if (error) {
    console.error("[memberRepo] resetAllMemberFees failed:", {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
    });

    if (error.code === "42501" || error.message?.includes("row-level security")) {
      throw new Error("Only Captain or Treasurer can reset fee status.");
    }

    throw new Error(error.message || "Failed to reset fees");
  }

  console.log("[memberRepo] resetAllMemberFees success");
}

/**
 * Claim a captain-added member (user_id IS NULL) by verified account email.
 * Uses the claim_captain_added_member RPC which sets user_id = auth.uid().
 * Returns the claimed member, or null if no match / RPC not available.
 */
export async function claimCaptainAddedMember(
  societyId: string,
  name: string,
  /** If ManCo stored this on the placeholder row, matching is safer than name-only. */
  email?: string | null,
): Promise<MemberDoc | null> {
  console.log("[memberRepo] claimCaptainAddedMember:", { societyId, name, hasEmail: !!email?.trim() });

  const { data, error } = await supabase.rpc("claim_captain_added_member", {
    p_society_id: societyId,
    p_name: name.trim(),
    p_email: email?.trim() || null,
  });

  if (error) {
    const msg = error.message ?? "";

    // "no_match" means no unlinked member with that name — not an error, just no match
    if (msg.includes("no_match")) {
      console.log("[memberRepo] claimCaptainAddedMember: no matching unlinked member");
      return null;
    }

    // "already_linked" means user already has a membership (handled elsewhere)
    if (msg.includes("already_linked")) {
      console.log("[memberRepo] claimCaptainAddedMember: user already has a membership");
      return null;
    }

    // RPC not deployed yet — fall through gracefully
    const isRpcMissing =
      error.code === "PGRST202" ||
      msg.includes("schema cache") ||
      msg.includes("Could not find");
    if (isRpcMissing) {
      console.log("[memberRepo] claimCaptainAddedMember: RPC not available yet");
      return null;
    }

    console.error("[memberRepo] claimCaptainAddedMember error:", {
      message: error.message,
      code: error.code,
    });
    return null;
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !row.id) {
    console.log("[memberRepo] claimCaptainAddedMember: no data returned");
    return null;
  }

  console.log("[memberRepo] claimCaptainAddedMember success — claimed member:", row.id);
  return mapMember(row);
}

export async function updateMemberRole(
  memberId: string,
  role: string
): Promise<MemberDoc> {
  if (!memberId) throw new Error("updateMemberRole: missing memberId");
  if (!role) throw new Error("updateMemberRole: missing role");

  const normalizedRole = role.toLowerCase();

  const { data, error } = await supabase
    .from("members")
    .update({ role: normalizedRole })
    .eq("id", memberId)
    .select("*")
    .maybeSingle();

  if (error) {
    console.error("[memberRepo] updateMemberRole failed:", {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
    });

    if (error.code === "42501" || error.message?.includes("row-level security")) {
      throw new Error("Only the Captain can change roles.");
    }

    throw new Error(error.message || "Failed to update member role");
  }

  if (!data) {
    throw new Error("Member not found after role update");
  }

  return mapMember(data);
}

/**
 * Update a member's handicap index (and optionally lock/unlock).
 * Uses the hardened RPC that enforces lock rules server-side.
 */
export async function updateHandicap(
  memberId: string,
  handicapIndex: number | null,
  lock?: boolean,
): Promise<void> {
  const { error } = await supabase.rpc("update_handicap", {
    p_member_id: memberId,
    p_handicap_index: handicapIndex,
    p_lock: lock ?? null,
  });

  if (error) {
    console.error("[memberRepo] updateHandicap RPC:", error.message);
    throw new Error(error.message || "Failed to update handicap");
  }
}
