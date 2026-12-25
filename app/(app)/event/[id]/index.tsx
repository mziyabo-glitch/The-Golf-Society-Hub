import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useLocalSearchParams, useRouter } from "expo-router";

import { Screen } from "@/components/ui/Screen";
import { AppCard } from "@/components/ui/AppCard";
import { AppText } from "@/components/ui/AppText";
import { EmptyState } from "@/components/ui/EmptyState";
import { LoadingState } from "@/components/ui/LoadingState";
import { RetryErrorBlock } from "@/components/ui/RetryErrorBlock";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { ReliablePressable } from "@/components/ui/ReliablePressable";
import { SecondaryButton } from "@/components/ui/Button";
import { SocietyBadge } from "@/components/ui/SocietyHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { scoringOfficialBadgeLabel, scoringOfficialUiKind } from "@/lib/scoring/scoringOfficialUi";
import { EVENT_CLASSIFICATIONS, EVENT_FORMATS, getEvent, type EventDoc } from "@/lib/db_supabase/eventRepo";
import { getEventGuests } from "@/lib/db_supabase/eventGuestRepo";
import { getEventRegistrations, getJointEventRegistrations, type EventRegistration } from "@/lib/db_supabase/eventRegistrationRepo";
import { getMembersBySocietyId, type MemberDoc } from "@/lib/db_supabase/memberRepo";
import { submitMemberEventRsvp } from "@/lib/events/memberEventRsvp";
import { listEventPrizePools } from "@/lib/db_supabase/eventPrizePoolRepo";
import { getEventResultsForSociety } from "@/lib/db_supabase/resultsRepo";
import { getColors, iconSize, radius, spacing } from "@/lib/ui/theme";
import { useBootstrap } from "@/lib/useBootstrap";
import {
  canManageEventPaymentsForSociety,
  canManageEventRosterForSociety,
  canExportEventAttendeesForSociety,
  getPermissionsForMember,
  isSecretary,
} from "@/lib/rbac";
import { isActiveSocietyParticipantForEvent, isJointEventFromMeta } from "@/lib/jointEventAccess";
import { isLiveGrossScoringEnabledForEvent } from "@/lib/featureVisibility";
import { getJointEventDetail, mapJointEventToEventDoc } from "@/lib/db_supabase/jointEventRepo";
import { getCache, setCache } from "@/lib/cache/clientCache";
import {
  resolveEventAttendeesForDisplay,
  type JointEventAttendeeRow,
} from "@/lib/jointEventAttendeeVisibility";
import { buildSocietyIdToNameMap } from "@/lib/jointEventSocietyLabel";
import { exportEventAttendeesCsv } from "@/lib/eventAttendeeCsvExport";
import { membersByIdFromLists } from "@/lib/eventAttendeeCsv";
import { showAlert } from "@/lib/ui/alert";
import {
  buildEventDetailQuickActions,
  shouldShowEntryFeeLine,
  shouldShowJointAttendeeRoll,
  shouldShowMemberPaymentStatus,
  shouldShowSocietyAttendanceSummary,
  splitQuickActionsForAudience,
  quickActionCopy,
  type EventDetailQuickActionId,
} from "@/lib/events/eventDetailScreenModel";
import { resolveHomePlayingStatus } from "@/lib/home/homeNextEventPanelModel";
import { summarizeSocietyAttendance } from "@/lib/societyAttendanceSummary";

function formatEventDate(value?: string): string {
  if (!value?.trim()) return "Date TBD";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function getMemberRegistration(regs: EventRegistration[], memberId?: string | null) {
  if (!memberId) return null;
  return regs.find((r) => String(r.member_id) === String(memberId)) ?? null;
}

type EventOverviewCache = {
  event: EventDoc;
  participantSocietyIds: string[];
  registrations: EventRegistration[];
  allEventRegistrations: EventRegistration[];
  allGuests: { id: string; society_id: string; name: string; paid: boolean }[];
  guestCount: number;
  hasResults: boolean;
  poolCount: number;
};

export default function EventOverviewScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const eventId = Array.isArray(params.id) ? params.id[0] : params.id;
  const colors = getColors();
  const navigation = useNavigation();
  const {
    loading: bootstrapLoading,
    society,
    societyId,
    member: currentMember,
    memberships,
    userId,
  } = useBootstrap();

  const permissions = getPermissionsForMember(currentMember);
  const canManagePayments = canManageEventPaymentsForSociety(memberships, societyId);
  const canManageRoster = canManageEventRosterForSociety(memberships, societyId);
  const canExportEventAttendees = canExportEventAttendeesForSociety(memberships, societyId);
  const canManageEvent =
    permissions.canCreateEvents ||
    permissions.canManageHandicaps ||
    permissions.canDeleteEvents ||
    canManagePayments ||
    canManageRoster;

  const [event, setEvent] = useState<EventDoc | null>(null);
  const canEnterGrossScores = useMemo(
    () =>
      (permissions.canManageHandicaps || isSecretary(currentMember)) &&
      isLiveGrossScoringEnabledForEvent(event),
    [currentMember, permissions.canManageHandicaps, event],
  );
  const canAccessScorecardUi = canEnterGrossScores;
  const [participantSocietyIds, setParticipantSocietyIds] = useState<string[]>([]);
  const [registrations, setRegistrations] = useState<EventRegistration[]>([]);
  const [allEventRegistrations, setAllEventRegistrations] = useState<EventRegistration[]>([]);
  const [allGuests, setAllGuests] = useState<{ id: string; society_id: string; name: string; paid: boolean }[]>([]);
  const [guestCount, setGuestCount] = useState(0);
  const [hasResults, setHasResults] = useState(false);
  const [poolCount, setPoolCount] = useState(0);
  /** Joint events: member rows from all participating societies (dual membership detection). */
  const [jointParticipatingMembers, setJointParticipatingMembers] = useState<MemberDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [rsvpBusy, setRsvpBusy] = useState(false);
  const [rsvpError, setRsvpError] = useState<string | null>(null);
  const [attendeesCsvBusy, setAttendeesCsvBusy] = useState(false);
  const eventRef = useRef<EventDoc | null>(null);
  eventRef.current = event;

  const overviewCacheKey = eventId ? `event:${eventId}:overview` : null;

  const applyOverviewCache = useCallback((payload: EventOverviewCache) => {
    setEvent(payload.event);
    setParticipantSocietyIds(payload.participantSocietyIds ?? []);
    setRegistrations(payload.registrations ?? []);
    setAllEventRegistrations(payload.allEventRegistrations ?? payload.registrations ?? []);
    setAllGuests(payload.allGuests ?? []);
    setGuestCount(payload.guestCount ?? 0);
    setHasResults(payload.hasResults ?? false);
    setPoolCount(payload.poolCount ?? 0);
  }, []);

  const loadEventOverview = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!eventId) {
        setError("Missing event id.");
        setLoading(false);
        return;
      }

      const silent = !!opts?.silent;
      if (silent) {
        setRefreshing(true);
        setRefreshError(null);
      } else {
        setLoading(true);
        setError(null);
        setRefreshError(null);
      }

      try {
        let detail = await getEvent(eventId);
        let participants = (detail?.participant_society_ids ?? []).filter(Boolean);
        if (!detail) {
          const joint = await getJointEventDetail(eventId);
          if (!joint) {
            setError("Event not found.");
            setEvent(null);
            setLoading(false);
            setRefreshing(false);
            return;
          }
          detail = mapJointEventToEventDoc(joint.event) as EventDoc;
          participants = joint.participating_societies.map((s) => s.society_id).filter(Boolean);
        }
        setEvent(detail);
        const participantsUnique = [...new Set(participants)];
        setParticipantSocietyIds(participantsUnique);

        const isJoint =
          isJointEventFromMeta(participantsUnique, detail.linked_society_count) ||
          detail.is_joint_event === true;

        const participatingMemberListsPromise =
          isJoint && participantsUnique.length >= 2
            ? Promise.all(participantsUnique.map((id) => getMembersBySocietyId(id)))
            : Promise.resolve([] as MemberDoc[][]);

        const [allRegs, guests, pools, results, participatingMemberLists] = await Promise.all([
          isJoint && participantsUnique.length >= 2
            ? getJointEventRegistrations(eventId)
            : getEventRegistrations(eventId),
          getEventGuests(eventId),
          listEventPrizePools(eventId).catch(() => []),
          societyId ? getEventResultsForSociety(eventId, societyId).catch(() => []) : Promise.resolve([]),
          participatingMemberListsPromise,
        ]);

        if (isJoint && participantsUnique.length >= 2) {
          const byId = new Map<string, MemberDoc>();
          for (const list of participatingMemberLists) {
            for (const m of list) {
              if (m?.id) byId.set(m.id, m);
            }
          }
          setJointParticipatingMembers([...byId.values()]);
        } else {
          setJointParticipatingMembers([]);
        }

        const scopedRegs = societyId
          ? allRegs.filter((r) => String(r.society_id) === String(societyId))
          : allRegs;

        setRegistrations(scopedRegs);
        setAllEventRegistrations(allRegs);
        const guestRows = guests.map((g) => ({
          id: g.id,
          society_id: g.society_id,
          name: g.name,
          paid: g.paid,
        }));
        setAllGuests(guestRows);
        const scopedGuests = societyId
          ? guestRows.filter((g) => String(g.society_id) === String(societyId))
          : guestRows;
        const nextGuestCount = isJoint ? guestRows.length : scopedGuests.length;
        const nextPoolCount = pools.length;
        const nextHasResults = results.length > 0;
        setGuestCount(nextGuestCount);
        setPoolCount(nextPoolCount);
        setHasResults(nextHasResults);

        const cachePayload: EventOverviewCache = {
          event: detail,
          participantSocietyIds: participantsUnique,
          registrations: scopedRegs,
          allEventRegistrations: allRegs,
          allGuests: guestRows,
          guestCount: nextGuestCount,
          hasResults: nextHasResults,
          poolCount: nextPoolCount,
        };
        if (overviewCacheKey) {
          await setCache(overviewCacheKey, cachePayload, { ttlMs: 1000 * 60 * 30 });
        }
        setRefreshError(null);
        setError(null);
      } catch (e: any) {
        const msg = e?.message ?? "Failed to load event overview.";
        if (eventRef.current) {
          setRefreshError(msg);
        } else {
          setError(msg);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [eventId, societyId, overviewCacheKey],
  );

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void (async () => {
        if (!eventId) return;
        if (overviewCacheKey) {
          const cached = await getCache<EventOverviewCache>(overviewCacheKey, { maxAgeMs: 1000 * 60 * 60 * 24 });
          if (cancelled) return;
          if (cached?.value?.event) {
            applyOverviewCache(cached.value);
            setLoading(false);
            await loadEventOverview({ silent: true });
            return;
          }
        }
        if (cancelled) return;
        await loadEventOverview({ silent: false });
      })();
      return () => {
        cancelled = true;
      };
    }, [eventId, overviewCacheKey, applyOverviewCache, loadEventOverview]),
  );

  useEffect(() => {
    if (!event?.name) return;
    navigation.setOptions({ title: event.name });
  }, [event?.name, navigation]);

  const activeMembershipMemberId = useMemo(
    () =>
      societyId
        ? memberships.find((m) => String(m.societyId) === String(societyId))?.memberId ?? null
        : null,
    [memberships, societyId],
  );

  const effectiveMemberId = currentMember?.id ?? activeMembershipMemberId ?? null;

  const myRegistration = useMemo(
    () => getMemberRegistration(registrations, effectiveMemberId),
    [registrations, effectiveMemberId],
  );

  const toggleEventRsvp = useCallback(
    async (newStatus: "in" | "out") => {
      if (rsvpBusy || !event?.id || !societyId) {
        if (!rsvpBusy && (!event?.id || !societyId)) {
          setRsvpError("Your society is still loading. Wait a moment and try again.");
        }
        return;
      }
      setRsvpBusy(true);
      setRsvpError(null);
      try {
        const { registration, resolvedMemberId } = await submitMemberEventRsvp({
          eventId: event.id,
          societyId,
          status: newStatus,
          userId,
          bootstrapMemberId: currentMember?.id ?? null,
          membershipMemberId: activeMembershipMemberId,
          source: "event_detail_rsvp",
        });
        setRegistrations((prev) => {
          const without = prev.filter((r) => String(r.member_id) !== String(resolvedMemberId));
          return registration ? [...without, registration] : without;
        });
      } catch (e: unknown) {
        setRsvpError(e instanceof Error ? e.message : "Could not update RSVP. Please try again.");
      } finally {
        setRsvpBusy(false);
      }
    },
    [
      rsvpBusy,
      event?.id,
      societyId,
      userId,
      currentMember?.id,
      activeMembershipMemberId,
    ],
  );

  const detailIsJointEvent = useMemo(
    () =>
      isJointEventFromMeta(participantSocietyIds, event?.linked_society_count) ||
      event?.is_joint_event === true,
    [participantSocietyIds, event?.linked_society_count, event?.is_joint_event],
  );

  const jointSocietyIdToName = useMemo(
    () =>
      buildSocietyIdToNameMap(
        participantSocietyIds.map((id) => ({
          society_id: id,
          society_name: id === societyId ? (society?.name ?? id) : id,
        })),
      ),
    [participantSocietyIds, societyId, society?.name],
  );

  const attendeeRowsForExport = useMemo((): JointEventAttendeeRow[] => {
    if (!societyId) return [];
    const isJoint = detailIsJointEvent && participantSocietyIds.length >= 2;
    return resolveEventAttendeesForDisplay({
      isJoint,
      regs: allEventRegistrations,
      guests: allGuests,
      activeSocietyId: societyId,
      participantSocietyIds: isJoint ? participantSocietyIds : [societyId],
      societyIdToName: jointSocietyIdToName,
      participatingMembers: jointParticipatingMembers,
      attendingMembersOnly: true,
    });
  }, [
    societyId,
    detailIsJointEvent,
    participantSocietyIds,
    allEventRegistrations,
    allGuests,
    jointSocietyIdToName,
    jointParticipatingMembers,
  ]);

  const exportMembersById = useMemo(() => {
    const m = membersByIdFromLists(jointParticipatingMembers);
    for (const r of allEventRegistrations) {
      const mid = String(r.member_id);
      if (!mid || m.has(mid)) continue;
      const row = r as EventRegistration & {
        member_email?: string | null;
        member_name?: string | null;
        member_display_name?: string | null;
      };
      m.set(mid, {
        id: mid,
        society_id: String(r.society_id),
        email: row.member_email ?? undefined,
        name: row.member_name ?? undefined,
        display_name: row.member_display_name ?? undefined,
        displayName: row.member_display_name ?? row.member_name ?? undefined,
      });
    }
    return m;
  }, [jointParticipatingMembers, allEventRegistrations]);

  const handleExportAttendeesCsv = useCallback(async () => {
    if (!event?.id || !societyId) return;
    if (Platform.OS !== "web") {
      showAlert("Export unavailable", "Attendee CSV export is available on web.");
      return;
    }
    setAttendeesCsvBusy(true);
    try {
      await exportEventAttendeesCsv({
        eventId: event.id,
        eventName: event.name ?? "Event",
        eventDate: event.date ?? null,
        attendeeRows: attendeeRowsForExport,
        membersById: exportMembersById,
        guests: allGuests.map((g) => ({
          id: g.id,
          society_id: g.society_id,
          event_id: event.id,
          name: g.name,
          attendee_type: "guest" as const,
          sex: null,
          handicap_index: null,
          paid: g.paid,
          created_at: "",
          updated_at: "",
        })),
        loadTeeSheetOverlay: true,
      });
    } catch (e: unknown) {
      showAlert("Could not export CSV", e instanceof Error ? e.message : "Try again.");
    } finally {
      setAttendeesCsvBusy(false);
    }
  }, [event, societyId, attendeeRowsForExport, exportMembersById, allGuests]);

  const jointEventAttendeeRows = useMemo((): JointEventAttendeeRow[] => {
    if (!detailIsJointEvent || participantSocietyIds.length < 2 || !societyId) return [];
    return resolveEventAttendeesForDisplay({
      isJoint: true,
      regs: allEventRegistrations,
      guests: allGuests,
      activeSocietyId: societyId,
      participantSocietyIds,
      societyIdToName: jointSocietyIdToName,
      participatingMembers: jointParticipatingMembers,
      attendingMembersOnly: true,
    });
  }, [
    detailIsJointEvent,
    participantSocietyIds,
    societyId,
    allEventRegistrations,
    allGuests,
    jointSocietyIdToName,
    jointParticipatingMembers,
  ]);

  const attendanceSummary = useMemo(() => {
    const societyGuestCount = societyId
      ? allGuests.filter((g) => String(g.society_id) === String(societyId)).length
      : guestCount;
    return summarizeSocietyAttendance({
      registrations,
      guestCount: societyGuestCount,
    });
  }, [registrations, guestCount, allGuests, societyId]);

  const canViewTeeSheet = useMemo(() => {
    if (!event?.teeTimePublishedAt || !event.society_id || !societyId) return false;
    return isActiveSocietyParticipantForEvent(
      societyId,
      event.society_id,
      participantSocietyIds,
    );
  }, [event?.teeTimePublishedAt, event?.society_id, participantSocietyIds, societyId]);

  const canOpenWeatherFromEvent = useMemo(() => {
    if (!event?.society_id || !societyId) return false;
    return isActiveSocietyParticipantForEvent(
      societyId,
      event.society_id,
      participantSocietyIds,
    );
  }, [event?.society_id, participantSocietyIds, societyId]);

  const openEventWeatherForecast = useCallback(() => {
    if (!event) return;
    const courseId = (event.courseId ?? event.course_id ?? null) as string | null | undefined;
    const rawApi = (event as { api_course_id?: string | number | null }).api_course_id;
    const apiCourseId =
      typeof rawApi === "number" && Number.isFinite(rawApi)
        ? String(rawApi)
        : typeof rawApi === "string" && /^\d+$/.test(rawApi.trim())
          ? rawApi.trim()
          : undefined;
    const eventDate = event.date?.trim();
    const courseName = event.courseName?.trim();
    router.push({
      pathname: "/(app)/(tabs)/weather",
      params: {
        ...(courseId ? { courseId: String(courseId) } : {}),
        ...(apiCourseId && !courseId ? { apiCourseId } : {}),
        ...(eventDate && /^\d{4}-\d{2}-\d{2}$/.test(eventDate) ? { eventDate } : {}),
        ...(courseName ? { courseName } : {}),
      },
    } as never);
  }, [event, router]);

  const formatLabel =
    EVENT_FORMATS.find((f) => f.value === event?.format)?.label ?? event?.format ?? "Format TBD";
  const classificationLabel =
    EVENT_CLASSIFICATIONS.find((c) => c.value === event?.classification)?.label ??
    event?.classification ??
    "General";

  const scoringOfficialKind = useMemo(
    () => scoringOfficialUiKind(event?.scoring_results_status ?? event?.scoringResultsStatus),
    [event?.scoring_results_status, event?.scoringResultsStatus],
  );
  const showAdminTools = canManageEvent;
  const entryFeeDisplay = event?.entryFeeDisplay ?? (event as { entry_fee_display?: string })?.entry_fee_display;

  const quickActionsPlan = useMemo(
    () =>
      buildEventDetailQuickActions({
        canViewTeeSheet,
        hasResults,
        canManageHandicaps: permissions.canManageHandicaps,
        canEnterGrossScores,
        canAccessScorecardUi,
        prizePoolEnabled: Boolean(event?.prizePoolEnabled),
      }),
    [
      canViewTeeSheet,
      hasResults,
      permissions.canManageHandicaps,
      canEnterGrossScores,
      canAccessScorecardUi,
      event?.prizePoolEnabled,
    ],
  );

  const { member: memberQuickActions, admin: adminQuickActions } = useMemo(
    () => splitQuickActionsForAudience(quickActionsPlan, showAdminTools),
    [quickActionsPlan, showAdminTools],
  );

  const myPlayingStatus = useMemo(
    () => resolveHomePlayingStatus(myRegistration),
    [myRegistration],
  );

  const openQuickAction = useCallback(
    (id: EventDetailQuickActionId) => {
      if (!event?.id) return;
      const base = { pathname: "" as const, params: { id: event.id } };
      switch (id) {
        case "players":
          router.push({ ...base, pathname: "/(app)/event/[id]/players" } as never);
          break;
        case "tee_sheet":
          router.push({ ...base, pathname: "/(app)/event/[id]/tee-sheet" } as never);
          break;
        case "results":
          router.push({ ...base, pathname: "/(app)/event/[id]/points" } as never);
          break;
        case "prize_pool":
          router.push({ ...base, pathname: "/(app)/event/[id]/prize-pools" } as never);
          break;
        case "scoring_leaderboard":
          router.push({ ...base, pathname: "/(app)/event/[id]/gross-scores/leaderboard" } as never);
          break;
        case "gross_entry":
          router.push({ ...base, pathname: "/(app)/event/[id]/gross-scores" } as never);
          break;
        case "publish_scoring":
          router.push({ ...base, pathname: "/(app)/event/[id]/gross-scores/publish" } as never);
          break;
        default:
          break;
      }
    },
    [event?.id, router],
  );

  const scoringOverviewLine = useMemo(() => {
    const isOom = Boolean(event?.isOOM ?? event?.classification === "oom");
    if (scoringOfficialKind === "published") {
      return isOom
        ? "Gross-based results are official for your society on this event. Order of Merit includes this round."
        : "Gross-based results are official for your society on this event.";
    }
    if (scoringOfficialKind === "reopened") {
      return "Scoring is draft again (reopened). Official rows for your society were cleared; republish when the card is correct.";
    }
    return "Gross leaderboard is draft until Captain / Secretary / Handicapper publishes official results.";
  }, [event, scoringOfficialKind]);

  if ((bootstrapLoading || loading) && !event) {
    return (
      <Screen>
        <LoadingState message="Loading event overview..." />
      </Screen>
    );
  }

  if (!event && error) {
    return (
      <Screen>
        <RetryErrorBlock
          title="Unable to load event"
          message={error}
          onRetry={() => {
            setError(null);
            void loadEventOverview({ silent: false });
          }}
          retrying={loading || refreshing}
        />
      </Screen>
    );
  }

  if (!event) {
    return (
      <Screen>
        <EmptyState title="Event not found" message="This event is no longer available." />
      </Screen>
    );
  }

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              void loadEventOverview({ silent: true });
            }}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {refreshError ? (
          <RetryErrorBlock
            title="Could not refresh"
            message={refreshError}
            staleHint="Showing the last loaded details below."
            onRetry={() => void loadEventOverview({ silent: true })}
            retrying={refreshing}
            style={{ marginBottom: spacing.md }}
          />
        ) : null}
        <View style={styles.topActions}>
          <SecondaryButton
            size="sm"
            onPress={() => router.push("/(app)/(tabs)/events")}
            icon={<Feather name="arrow-left" size={iconSize.sm} color={colors.primary} />}
          >
            Events
          </SecondaryButton>
          {canManageEvent ? (
            <SecondaryButton
              size="sm"
              onPress={() =>
                router.push({
                  pathname: "/(app)/event/[id]/manage",
                  params: { id: event.id },
                } as never)
              }
              icon={<Feather name="settings" size={iconSize.sm} color={colors.primary} />}
            >
              Manage Event
            </SecondaryButton>
          ) : null}
        </View>

        <AppCard style={styles.headerCard}>
          <View style={styles.headerTop}>
            <SocietyBadge
              societyName={String(society?.name ?? "Golf Society")}
              logoUrl={(society?.logo_url as string | null | undefined) ?? null}
              size="sm"
            />
            <View style={styles.badges}>
              <StatusBadge label={formatLabel} tone="info" />
              <StatusBadge label={classificationLabel} tone="neutral" />
            </View>
          </View>
          <AppText variant="h1" style={styles.eventTitle}>
            {event.name}
          </AppText>
          <View style={styles.metaRow}>
            <Feather name="map-pin" size={16} color={colors.textSecondary} />
            <AppText variant="body" color="secondary">
              {event.courseName?.trim() || "Course TBD"}
            </AppText>
          </View>
          <View style={styles.metaRow}>
            <Feather name="calendar" size={16} color={colors.textSecondary} />
            <AppText variant="body" color="secondary">
              {formatEventDate(event.date)}
            </AppText>
          </View>
          {shouldShowEntryFeeLine(entryFeeDisplay) ? (
            <View style={styles.metaRow}>
              <Feather name="credit-card" size={16} color={colors.textSecondary} />
              <AppText variant="body" color="secondary">
                {String(entryFeeDisplay).trim()}
              </AppText>
            </View>
          ) : null}
        </AppCard>

        <AppCard>
          <AppText variant="subheading" style={styles.cardTitle}>
            Your RSVP
          </AppText>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginBottom: spacing.sm }}>
            <StatusBadge label={myPlayingStatus.label} tone={myPlayingStatus.tone === "success" ? "success" : myPlayingStatus.tone === "neutral" ? "neutral" : "warning"} />
            {shouldShowMemberPaymentStatus(myRegistration, entryFeeDisplay) ? (
              <StatusBadge
                label={myRegistration?.paid ? "Paid" : "Fee outstanding"}
                tone={myRegistration?.paid ? "success" : "warning"}
              />
            ) : null}
          </View>

          {societyId && userId ? (
            <>
              <AppText variant="captionBold" color="muted">
                Are you playing?
              </AppText>
              <View
                style={[
                  styles.rsvpSegmentShell,
                  { borderColor: colors.borderLight, backgroundColor: colors.backgroundSecondary },
                ]}
              >
                <ReliablePressable
                  onPress={() => void toggleEventRsvp("in")}
                  disabled={rsvpBusy}
                  hitSlop={8}
                  accessibilityLabel="Mark as playing"
                  style={[
                    styles.rsvpSegmentBtn,
                    {
                      backgroundColor: myRegistration?.status === "in" ? colors.primary : "transparent",
                      borderColor: myRegistration?.status === "in" ? colors.primary : "transparent",
                    },
                  ]}
                >
                  <AppText
                    variant="bodyBold"
                    style={{
                      color: myRegistration?.status === "in" ? colors.textInverse : colors.text,
                    }}
                  >
                    Playing
                  </AppText>
                </ReliablePressable>
                <ReliablePressable
                  onPress={() => void toggleEventRsvp("out")}
                  disabled={rsvpBusy}
                  hitSlop={8}
                  accessibilityLabel="Mark as not playing"
                  style={[
                    styles.rsvpSegmentBtn,
                    {
                      backgroundColor:
                        myRegistration?.status === "out" ? colors.textSecondary : "transparent",
                      borderColor:
                        myRegistration?.status === "out" ? colors.textSecondary : "transparent",
                    },
                  ]}
                >
                  <AppText
                    variant="bodyBold"
                    style={{
                      color: myRegistration?.status === "out" ? colors.textInverse : colors.text,
                    }}
                  >
                    Not playing
                  </AppText>
                </ReliablePressable>
              </View>
              {rsvpError ? (
                <InlineNotice variant="error" message={rsvpError} style={{ marginTop: spacing.sm }} />
              ) : null}
            </>
          ) : null}
        </AppCard>

        {memberQuickActions.length > 0 ? (
          <AppCard>
            <AppText variant="subheading" style={styles.cardTitle}>
              Event links
            </AppText>
            <View style={styles.actionsStack}>
              {memberQuickActions.map((action) => {
                const config = quickActionCopy(action.id, {
                  canManageHandicaps: permissions.canManageHandicaps,
                  hasResults,
                  poolCount,
                });
                const iconColor =
                  config.iconColorKey === "success"
                    ? colors.success
                    : config.iconColorKey === "warning"
                      ? colors.warning
                      : colors.primary;
                return (
                  <Pressable
                    key={action.id}
                    style={styles.quickAction}
                    onPress={() => openQuickAction(action.id)}
                  >
                    <View style={styles.quickActionLeft}>
                      <Feather name={config.icon} size={18} color={iconColor} />
                      <View>
                        <AppText variant="bodyBold">{config.title}</AppText>
                        <AppText variant="small" color="secondary">
                          {config.subtitle}
                        </AppText>
                      </View>
                    </View>
                    <Feather name="chevron-right" size={18} color={colors.textTertiary} />
                  </Pressable>
                );
              })}
            </View>
          </AppCard>
        ) : null}

        {shouldShowSocietyAttendanceSummary(showAdminTools) ? (
          <AppCard>
            <AppText variant="subheading" style={styles.cardTitle}>
              Society attendance
            </AppText>
            <View style={styles.statusGrid}>
              <View style={styles.statusItem}>
                <AppText variant="caption" color="muted">
                  Playing
                </AppText>
                <AppText variant="bodyBold">
                  {attendanceSummary.inCount} in · {attendanceSummary.outCount} out
                </AppText>
              </View>
              <View style={styles.statusItem}>
                <AppText variant="caption" color="muted">
                  Paid players
                </AppText>
                <AppText variant="bodyBold">{attendanceSummary.paidCount}</AppText>
              </View>
            </View>
            {attendanceSummary.guestCount > 0 ? (
              <AppText variant="small" color="muted" style={{ marginTop: spacing.sm }}>
                {attendanceSummary.guestCount} guest{attendanceSummary.guestCount === 1 ? "" : "s"}
                {detailIsJointEvent ? " across participating societies" : " linked to this event"}.
              </AppText>
            ) : null}
            {canExportEventAttendees ? (
              <SecondaryButton
                size="sm"
                onPress={() => void handleExportAttendeesCsv()}
                loading={attendeesCsvBusy}
                disabled={attendeesCsvBusy || attendeeRowsForExport.length === 0}
                icon={<Feather name="download" size={iconSize.sm} color={colors.primary} />}
                style={{ marginTop: spacing.md, alignSelf: "flex-start" }}
              >
                {Platform.OS === "web" ? "Export attendees" : "Export attendees (web)"}
              </SecondaryButton>
            ) : null}
          </AppCard>
        ) : null}

        {detailIsJointEvent &&
        jointEventAttendeeRows.length > 0 &&
        shouldShowJointAttendeeRoll(showAdminTools, canExportEventAttendees) ? (
          <AppCard>
            <AppText variant="subheading" style={styles.cardTitle}>
              Registered attendees
            </AppText>
            <AppText variant="small" color="secondary" style={{ marginBottom: spacing.sm }}>
              All participating societies — payment is recorded per society.
            </AppText>
            {jointEventAttendeeRows.map((row) => (
              <View
                key={row.key}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: spacing.sm,
                  paddingVertical: spacing.xs,
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: colors.borderLight,
                }}
              >
                <AppText variant="body" style={{ flex: 1 }} numberOfLines={2}>
                  {row.displayName}
                </AppText>
                <View style={{ alignItems: "flex-end", gap: spacing.xs }}>
                  <StatusBadge
                    label={row.paymentLabel}
                    tone={row.sources.every((s) => s.paid) ? "success" : "warning"}
                  />
                  <StatusBadge
                    label={row.sourceLabel}
                    tone={row.societyBadge === "Dual" ? "info" : "neutral"}
                  />
                </View>
              </View>
            ))}
          </AppCard>
        ) : null}

        <AppCard>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap", marginBottom: spacing.xs }}>
            <AppText variant="subheading" style={{ marginBottom: 0 }}>
              Scoring status
            </AppText>
            <StatusBadge
              label={scoringOfficialBadgeLabel(scoringOfficialKind)}
              tone={scoringOfficialKind === "published" ? "success" : "warning"}
            />
          </View>
          <AppText variant="small" color="secondary">
            {scoringOverviewLine}
          </AppText>
        </AppCard>

        {adminQuickActions.length > 0 ? (
          <AppCard>
            <AppText variant="subheading" style={styles.cardTitle}>
              Captain & scoring tools
            </AppText>
            <View style={styles.actionsStack}>
              {adminQuickActions.map((action) => {
                const config = quickActionCopy(action.id, {
                  canManageHandicaps: permissions.canManageHandicaps,
                  hasResults,
                  poolCount,
                });
                const iconColor =
                  config.iconColorKey === "success"
                    ? colors.success
                    : config.iconColorKey === "warning"
                      ? colors.warning
                      : colors.primary;
                return (
                  <Pressable
                    key={action.id}
                    style={styles.quickAction}
                    onPress={() => openQuickAction(action.id)}
                  >
                    <View style={styles.quickActionLeft}>
                      <Feather name={config.icon} size={18} color={iconColor} />
                      <View>
                        <AppText variant="bodyBold">{config.title}</AppText>
                        <AppText variant="small" color="secondary">
                          {config.subtitle}
                        </AppText>
                      </View>
                    </View>
                    <Feather name="chevron-right" size={18} color={colors.textTertiary} />
                  </Pressable>
                );
              })}
            </View>
          </AppCard>
        ) : null}

        {canOpenWeatherFromEvent ? (
          <AppCard style={{ borderRadius: radius.md }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.xs }}>
              <Feather name="cloud" size={20} color={colors.primary} />
              <AppText variant="subheading">Playability</AppText>
            </View>
            <AppText variant="small" color="secondary" style={{ marginBottom: spacing.md }}>
              5-day forecast for the course.
            </AppText>
            <SecondaryButton onPress={openEventWeatherForecast}>View forecast</SecondaryButton>
          </AppCard>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: spacing.base,
    paddingBottom: spacing.xl,
  },
  topActions: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.sm,
  },
  headerCard: {
    gap: spacing.sm,
  },
  headerTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.sm,
  },
  badges: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: spacing.xs,
  },
  eventTitle: {
    marginTop: spacing.xs,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  cardTitle: {
    marginBottom: spacing.sm,
  },
  statusGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  statusItem: {
    minWidth: "46%",
    flex: 1,
    borderWidth: 1,
    borderRadius: radius.md,
    borderColor: "rgba(0,0,0,0.08)",
    padding: spacing.sm,
    gap: spacing.xs,
  },
  rsvpSegmentShell: {
    flexDirection: "row",
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 4,
    gap: 4,
    marginTop: spacing.xs,
  },
  rsvpSegmentBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.sm,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  actionsStack: {
    gap: spacing.sm,
  },
  quickAction: {
    borderWidth: 1,
    borderRadius: radius.md,
    borderColor: "rgba(0,0,0,0.08)",
    padding: spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  quickActionLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    flex: 1,
  },
  compactNotice: {
    borderStyle: "dashed",
  },
});
