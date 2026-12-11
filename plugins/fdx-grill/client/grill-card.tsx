import {
  useAgent,
  useComposers,
  usePaseo,
  useSettings,
  useTranslation,
  type PluginTimelineItemProps,
} from "@getpaseo/plugin/client";
import { Icon, Markdown, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View, type PressableStateCallbackType, type ViewStyle } from "react-native";
import {
  attachmentIdForRound,
  buildGrillAttachmentItem,
  countAnswered,
  formatGrillAnswers,
  formatShortPreview,
  getAnswer,
} from "../shared/answers";
import {
  GRILL_ACTIVE_METADATA_KEY,
  GRILL_ATTACHMENT_SOURCE_ID,
  GRILL_SUBMITTED_METADATA_KEY,
  grillSettings,
  readActiveGrill,
  readSubmittedRound,
  synthesizeGrillMarkdown,
  type GrillCardData,
  type GrillOutputFormat,
} from "../shared/contract";
import { withAlpha } from "./color";
import { messages } from "./i18n";
import { QuestionCard } from "./question-card";
import {
  acceptRemainingInStore,
  clearRoundDraftInStore,
  markRoundSubmittedInStore,
  registerRenderedRound,
  selectChoiceInStore,
  setFormatOverrideInStore,
  setNoteInStore,
  setRoundDetachedInStore,
  toggleAgreeInStore,
  useAgentGrillState,
} from "./store";

type Props = PluginTimelineItemProps<GrillCardData>;
type Theme = Props["theme"];
type Interaction = PressableStateCallbackType & { hovered?: boolean };

function makeStyles(theme: Theme, allDone: boolean, compact: boolean) {
  const c = theme.colors;
  const accentColor = allDone ? c.statusSuccess : c.accent;

  return {
    root: {
      gap: 10,
      marginVertical: 4,
    } satisfies ViewStyle,
    card: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: allDone ? withAlpha(c.statusSuccess, 0.38, c.border) : withAlpha(c.accent, 0.25, c.border),
      backgroundColor: c.surface1,
      overflow: "hidden",
    } satisfies ViewStyle,
    header: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 11,
      backgroundColor: allDone
        ? withAlpha(c.statusSuccess, 0.08, c.surface1)
        : withAlpha(c.accent, 0.06, c.surface1),
    } satisfies ViewStyle,
    headerLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      flexGrow: 1,
      flexShrink: 1,
      minWidth: 180,
    } satisfies ViewStyle,
    badge: {
      width: 28,
      height: 28,
      borderRadius: 9,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(accentColor, 0.16, c.surface2),
    } satisfies ViewStyle,
    headerTitleWrap: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    } satisfies ViewStyle,
    titleLine: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      flexWrap: "wrap",
    } satisfies ViewStyle,
    title: {
      fontSize: 14,
      fontWeight: "700" as const,
      color: c.foreground,
    },
    progressPill: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: withAlpha(accentColor, 0.15, c.surface2),
    } satisfies ViewStyle,
    progressPillText: {
      fontSize: 11.5,
      fontWeight: "600" as const,
      color: accentColor,
    },
    streamingPill: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: withAlpha(c.statusWarning, 0.16, c.surface2),
    } satisfies ViewStyle,
    streamingPillText: {
      fontSize: 11,
      fontWeight: "600" as const,
      color: c.statusWarning,
    },
    headerControls: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      flexWrap: "wrap",
      flexShrink: 1,
      maxWidth: "100%",
    } satisfies ViewStyle,
    smallBtn: (active: boolean, hovered: boolean): ViewStyle => ({
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: active ? withAlpha(c.accent, 0.45, c.border) : c.border,
      backgroundColor: active
        ? withAlpha(c.accent, 0.14, c.surface2)
        : hovered
          ? c.surface2
          : c.surface0,
    }),
    smallBtnText: (active: boolean) => ({
      fontSize: 11.5,
      fontWeight: "600" as const,
      color: active ? c.accent : c.foreground,
    }),
    segmented: {
      flexDirection: "row",
      borderRadius: 8,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface0,
      overflow: "hidden",
    } satisfies ViewStyle,
    segBtn: (selected: boolean): ViewStyle => ({
      paddingHorizontal: 7,
      paddingVertical: 4,
      backgroundColor: selected ? withAlpha(c.accent, 0.18, c.surface2) : "transparent",
    }),
    segText: (selected: boolean) => ({
      fontFamily: "Menlo, ui-monospace, monospace",
      fontSize: 11,
      fontWeight: "700" as const,
      color: selected ? c.accent : c.foregroundMuted,
    }),
    progressTrack: {
      height: 3,
      backgroundColor: withAlpha(c.border, 0.7, c.surface2),
    } satisfies ViewStyle,
    progressFill: (pct: number): ViewStyle => ({
      height: 3,
      width: `${Math.max(0, Math.min(100, pct))}%`,
      backgroundColor: accentColor,
    }),
    body: {
      paddingHorizontal: compact ? 10 : 12,
      paddingVertical: 10,
      gap: 8,
    } satisfies ViewStyle,
    previewBox: {
      marginHorizontal: compact ? 10 : 12,
      marginBottom: 10,
      padding: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface0,
      gap: 6,
    } satisfies ViewStyle,
    previewHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    } satisfies ViewStyle,
    previewLabel: {
      fontSize: 11,
      fontWeight: "600" as const,
      letterSpacing: 0.4,
      textTransform: "uppercase" as const,
      color: c.foregroundMuted,
    },
    previewCode: {
      fontFamily: "Menlo, ui-monospace, monospace",
      fontSize: 12,
      lineHeight: 17,
      color: c.foreground,
    },
    footer: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderTopWidth: 1,
      borderTopColor: c.border,
      backgroundColor: c.surface0,
    } satisfies ViewStyle,
    footerLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      flexGrow: 1,
      flexShrink: 1,
      minWidth: 180,
      flexWrap: "wrap",
    } satisfies ViewStyle,
    hintText: {
      fontSize: 12,
      color: c.foregroundMuted,
      flexShrink: 1,
    },
    attachedText: {
      fontSize: 12,
      fontWeight: "600" as const,
      color: c.statusSuccess,
    },
    linkText: {
      fontSize: 12,
      fontWeight: "600" as const,
      color: c.accent,
    },
    footerActions: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-end",
      gap: 8,
      flexWrap: "wrap",
      flexShrink: 1,
      maxWidth: "100%",
    } satisfies ViewStyle,
    btn: (
      kind: "primary" | "secondary",
      state: { hovered: boolean; pressed: boolean; disabled: boolean },
    ): ViewStyle => ({
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: kind === "primary" ? accentColor : c.border,
      backgroundColor:
        kind === "primary"
          ? state.hovered || state.pressed
            ? withAlpha(accentColor, 0.88, accentColor)
            : accentColor
          : state.hovered || state.pressed
            ? c.surface2
            : "transparent",
      opacity: state.disabled ? 0.45 : 1,
      transform: [{ scale: state.pressed && !state.disabled ? 0.98 : 1 }],
    }),
    btnText: (kind: "primary" | "secondary") => ({
      fontSize: 12.5,
      fontWeight: "600" as const,
      color: kind === "primary" ? c.accentForeground : c.foreground,
    }),
    collapsedBar: (hovered: boolean, isSubmitted: boolean): ViewStyle => ({
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: isSubmitted ? withAlpha(c.statusSuccess, 0.3, c.border) : c.border,
      backgroundColor: hovered ? c.surface2 : c.surface1,
    }),
    collapsedTitle: {
      flex: 1,
      fontSize: 13.5,
      fontWeight: "600" as const,
      color: c.foreground,
    },
    collapsedSub: {
      fontSize: 12,
      color: c.foregroundMuted,
      maxWidth: compact ? 120 : 240,
    },
    chip: (isSuccess: boolean): ViewStyle => ({
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: isSuccess ? withAlpha(c.statusSuccess, 0.14, c.surface2) : c.surface2,
    }),
    chipText: (isSuccess: boolean) => ({
      fontSize: 11,
      fontWeight: "600" as const,
      color: isSuccess ? c.statusSuccess : c.foregroundMuted,
    }),
  };
}

function roundRangeTitle(card: GrillCardData): string {
  if (card.roundLabel) return card.roundLabel;
  const first = card.questions[0]?.id;
  const last = card.questions[card.questions.length - 1]?.id;
  if (!first) return "Grill";
  return first === last ? `Grill · ${first}` : `Grill · ${first}–${last}`;
}

export function GrillCardView({ agentId, item, timestamp, theme, layout, host }: Props) {
  const card = item.data;
  const { t } = useTranslation(messages);
  const paseo = usePaseo();
  const toast = useToast();
  const c = theme.colors;

  const settingsState = useSettings(grillSettings);
  const defaultFormat: GrillOutputFormat =
    settingsState.status === "ready" ? settingsState.values.outputFormat : "compact";
  const defaultAutoCollapse =
    settingsState.status === "ready" ? settingsState.values.autoCollapseAnswered : true;
  const autoAttachEnabled =
    settingsState.status === "ready" ? settingsState.values.autoAttachToPrompt : true;

  const agentMeta = useAgent(agentId, (agent) => agent.metadata);
  const agentStatus = useAgent(agentId, (agent) => agent.status);
  const [composer] = useComposers({ agentId });

  const grillState = useAgentGrillState(host.id, agentId);
  const answers = grillState.drafts[card.roundId] ?? {};
  const detached = Boolean(grillState.detachedRounds[card.roundId]);
  const localSubmitted = grillState.submitted[card.roundId] ?? null;

  const format: GrillOutputFormat = grillState.formatOverride ?? defaultFormat;
  const [autoCollapse, setAutoCollapse] = useState<boolean | null>(null);
  const effectiveAutoCollapse = autoCollapse ?? defaultAutoCollapse;

  const [showRaw, setShowRaw] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [expandedHistory, setExpandedHistory] = useState(false);
  const [reopened, setReopened] = useState(false);
  const [sending, setSending] = useState(false);

  // Register this round in the per-agent store so the ComposerPill and older-round check stay accurate.
  const timestampMs = timestamp.getTime();
  useEffect(() => {
    registerRenderedRound(host.id, agentId, card, timestampMs);
  }, [host.id, agentId, card, timestampMs]);

  // Determine whether this round is the live active round or an earlier/submitted round.
  const activeMeta = readActiveGrill(agentMeta);
  const submittedMeta = readSubmittedRound(agentMeta, card.roundId);
  const isNewestSeen = !grillState.newestRoundId || grillState.newestRoundId === card.roundId;

  const isSubmitted = Boolean(localSubmitted || submittedMeta?.status === "submitted");
  const isSuperseded = !isSubmitted && submittedMeta?.status === "superseded";
  const isExplicitActive = activeMeta?.roundId === card.roundId;
  const isLatestUnsettled = !activeMeta && !isSubmitted && !isSuperseded && isNewestSeen;
  const isNaturallyActive = !isSubmitted && !isSuperseded && (isExplicitActive || isLatestUnsettled);
  const active = isNaturallyActive || reopened;

  const totalCount = card.questions.length;
  const answeredCount = countAnswered(card.questions, answers);
  const remainingCount = totalCount - answeredCount;
  const allDone = totalCount > 0 && answeredCount === totalCount;
  const progressPct = totalCount > 0 ? Math.round((answeredCount / totalCount) * 100) : 0;

  const payload = useMemo(
    () => formatGrillAnswers(card.questions, answers, format),
    [card.questions, answers, format],
  );
  const shortPreview = useMemo(
    () => formatShortPreview(card.questions, answers, 3),
    [card.questions, answers],
  );
  const rawMarkdown = useMemo(
    () => card.rawMarkdown || synthesizeGrillMarkdown(card),
    [card],
  );

  // Live composer attachment sync: whatever you fill in automatically rides with your next prompt.
  const attachmentId = attachmentIdForRound(card.roundId);
  const existingAttachment = useMemo(
    () =>
      composer?.attachments.find(
        (entry) => entry.sourceId === GRILL_ATTACHMENT_SOURCE_ID && entry.item.id === attachmentId,
      ) ?? null,
    [composer, attachmentId],
  );

  const lastSyncedRef = useRef<string | null>(null);
  const wasAttachedRef = useRef(false);
  const selfUpdatingRef = useRef(false);

  // Detect when user sends from the composer (agent starts running while we had answers attached)
  // vs user manually clicking X on the composer attachment chip while idle.
  useEffect(() => {
    if (existingAttachment) {
      wasAttachedRef.current = true;
      selfUpdatingRef.current = false;
      return;
    }
    if (!wasAttachedRef.current) return;
    if (selfUpdatingRef.current) return;
    wasAttachedRef.current = false;

    if (agentStatus === "running" && answeredCount > 0 && payload) {
      lastSyncedRef.current = null;
      const at = new Date().toISOString();
      markRoundSubmittedInStore(host.id, agentId, card.roundId, {
        at,
        answeredCount,
        totalCount,
        preview: shortPreview,
        payload,
      });
      setReopened(false);
      const rawSubmitted = agentMeta?.[GRILL_SUBMITTED_METADATA_KEY];
      const nextSubmitted = {
        ...(rawSubmitted && typeof rawSubmitted === "object" && !Array.isArray(rawSubmitted)
          ? (rawSubmitted as Record<string, unknown>)
          : {}),
        [card.roundId]: {
          status: "submitted",
          at,
          answeredCount,
          totalCount,
          preview: shortPreview,
        },
      };
      void paseo.agents
        .ref(agentId)
        .setMetadata({
          [GRILL_ACTIVE_METADATA_KEY]: null,
          [GRILL_SUBMITTED_METADATA_KEY]: nextSubmitted as Record<string, never>,
        })
        .catch(() => undefined);
    } else if (agentStatus !== "running" && answeredCount > 0 && autoAttachEnabled && !detached && !sending) {
      // User explicitly clicked × on the attachment chip in the composer while idle.
      lastSyncedRef.current = null;
      setRoundDetachedInStore(host.id, agentId, card.roundId, true);
    }
  }, [
    existingAttachment,
    agentStatus,
    answeredCount,
    totalCount,
    shortPreview,
    payload,
    autoAttachEnabled,
    detached,
    sending,
    host.id,
    agentId,
    card.roundId,
    agentMeta,
    paseo,
  ]);

  // Synchronize current answers to the composer attachment cleanly (remove + add so updates never get dropped).
  useEffect(() => {
    if (!composer) return;
    if (!active) {
      if (existingAttachment) {
        selfUpdatingRef.current = true;
        composer.removeAttachment({ sourceId: GRILL_ATTACHMENT_SOURCE_ID, itemId: attachmentId });
      }
      lastSyncedRef.current = null;
      return;
    }

    const shouldAttach = autoAttachEnabled && !detached && answeredCount > 0;
    const itemToAttach = shouldAttach ? buildGrillAttachmentItem(card, answers, format) : null;
    const desiredSig = itemToAttach ? `${itemToAttach.title}\n---\n${itemToAttach.text}` : null;

    if (!itemToAttach) {
      if (existingAttachment) {
        selfUpdatingRef.current = true;
        composer.removeAttachment({ sourceId: GRILL_ATTACHMENT_SOURCE_ID, itemId: attachmentId });
      }
      lastSyncedRef.current = null;
      return;
    }

    const currentSig = existingAttachment
      ? `${existingAttachment.item.title}\n---\n${existingAttachment.item.text}`
      : null;

    if (currentSig === desiredSig && lastSyncedRef.current === desiredSig) return;

    try {
      selfUpdatingRef.current = true;
      composer.removeAttachment({ sourceId: GRILL_ATTACHMENT_SOURCE_ID, itemId: attachmentId });
      composer.addAttachment({ sourceId: GRILL_ATTACHMENT_SOURCE_ID, item: itemToAttach });
      lastSyncedRef.current = desiredSig;
      wasAttachedRef.current = true;
    } catch {
      selfUpdatingRef.current = false;
    }
  }, [
    composer,
    active,
    autoAttachEnabled,
    detached,
    answeredCount,
    card,
    answers,
    format,
    attachmentId,
    existingAttachment,
  ]);

  const handleToggleFormat = useCallback(
    (next: GrillOutputFormat) => {
      setFormatOverrideInStore(host.id, agentId, next);
      if (settingsState.status === "ready") {
        void settingsState.save({ ...settingsState.values, outputFormat: next }, settingsState.revision);
      }
    },
    [host.id, agentId, settingsState],
  );

  const handleCopy = useCallback(async () => {
    if (!payload) return;
    try {
      await copyText(payload);
      toast.show(t("card.copiedToast"), { variant: "success", durationMs: 1800 });
    } catch {
      toast.error(t("card.copyFailed"));
    }
  }, [payload, toast, t]);

  const handleInsertIntoPrompt = useCallback(async () => {
    if (!payload || !composer) return;
    setRoundDetachedInStore(host.id, agentId, card.roundId, true);
    composer.removeAttachment({ sourceId: GRILL_ATTACHMENT_SOURCE_ID, itemId: attachmentId });
    lastSyncedRef.current = null;
    wasAttachedRef.current = false;

    const existingPrompt = composer.prompt.trim();
    const nextPrompt = existingPrompt ? `${existingPrompt}\n\n${payload}` : payload;
    composer.setPrompt(nextPrompt);
    toast.show(t("card.insertedToast"), { variant: "info", durationMs: 1600 });
    try {
      await composer.focus({ selection: { start: nextPrompt.length, end: nextPrompt.length } });
    } catch {
      // Focus can reject on mobile during dictation; text is already placed in composer.
    }
  }, [payload, composer, host.id, agentId, card.roundId, attachmentId, toast, t]);

  const handleSendNow = useCallback(async () => {
    if (!payload || sending) return;
    setSending(true);

    const extraPrompt = composer?.prompt.trim() ?? "";
    const messageToSend = extraPrompt ? `${payload}\n\n${extraPrompt}` : payload;

    try {
      if (composer) {
        composer.removeAttachment({ sourceId: GRILL_ATTACHMENT_SOURCE_ID, itemId: attachmentId });
        if (extraPrompt) composer.setPrompt("");
      }
      lastSyncedRef.current = null;
      wasAttachedRef.current = false;

      const at = new Date().toISOString();
      const rawSubmitted = agentMeta?.[GRILL_SUBMITTED_METADATA_KEY];
      const nextSubmitted = {
        ...(rawSubmitted && typeof rawSubmitted === "object" && !Array.isArray(rawSubmitted)
          ? (rawSubmitted as Record<string, unknown>)
          : {}),
        [card.roundId]: {
          status: "submitted",
          at,
          answeredCount,
          totalCount,
          preview: shortPreview,
        },
      };

      const agentRef = paseo.agents.ref(agentId);
      await Promise.all([
        agentRef
          .setMetadata({
            [GRILL_ACTIVE_METADATA_KEY]: null,
            [GRILL_SUBMITTED_METADATA_KEY]: nextSubmitted as Record<string, never>,
          })
          .catch(() => undefined),
        agentRef.send(messageToSend),
      ]);

      markRoundSubmittedInStore(host.id, agentId, card.roundId, {
        at,
        answeredCount,
        totalCount,
        preview: shortPreview,
        payload,
      });
      setReopened(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("card.sendFailed"));
    } finally {
      setSending(false);
    }
  }, [
    payload,
    sending,
    composer,
    attachmentId,
    agentMeta,
    card.roundId,
    answeredCount,
    totalCount,
    shortPreview,
    paseo,
    agentId,
    host.id,
    toast,
    t,
  ]);

  const styles = useMemo(() => makeStyles(theme, allDone, layout.compact), [theme, allDone, layout.compact]);
  const titleText = roundRangeTitle(card);

  // Compact summary bar for submitted / superseded / earlier rounds when collapsed.
  if (!active && !expandedHistory) {
    const badgeLabel = isSubmitted
      ? t("card.submittedBadge")
      : isSuperseded
        ? t("card.supersededBadge")
        : t("card.earlierBadge");
    const previewSub =
      localSubmitted?.preview ??
      submittedMeta?.preview ??
      (totalCount === 1 ? t("card.questionCountOne") : t("card.questionsCount", { count: totalCount }));

    return (
      <View style={styles.root}>
        {card.intro ? <Markdown>{card.intro}</Markdown> : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${titleText} (${badgeLabel})`}
          onPress={() => {
            setExpandedHistory(true);
            if (!isSubmitted && !isSuperseded) {
              setReopened(true);
            }
          }}
          style={(press: Interaction) => styles.collapsedBar(!!press.hovered, isSubmitted)}
        >
          <Icon
            name={isSubmitted ? "CircleCheck" : "ListChecks"}
            size={16}
            color={isSubmitted ? c.statusSuccess : c.foregroundMuted}
          />
          <Text style={styles.collapsedTitle} numberOfLines={1}>
            {titleText}
          </Text>
          {previewSub ? (
            <Text style={styles.collapsedSub} numberOfLines={1}>
              {previewSub}
            </Text>
          ) : null}
          <View style={styles.chip(isSubmitted)}>
            <Text style={styles.chipText(isSubmitted)}>{badgeLabel}</Text>
          </View>
          <Icon name="ChevronDown" size={14} color={c.foregroundMuted} />
        </Pressable>
        {card.outro ? <Markdown>{card.outro}</Markdown> : null}
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {card.intro ? <Markdown>{card.intro}</Markdown> : null}

      <View style={styles.card}>
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View style={styles.badge}>
              <Icon
                name={allDone ? "CheckCheck" : "ListChecks"}
                size={15}
                color={allDone ? c.statusSuccess : c.accent}
              />
            </View>
            <View style={styles.headerTitleWrap}>
              <View style={styles.titleLine}>
                <Text style={styles.title} numberOfLines={1}>
                  {titleText}
                </Text>
                <View style={styles.progressPill}>
                  <Text style={styles.progressPillText}>
                    {t("card.answeredOf", { answered: answeredCount, total: totalCount })}
                  </Text>
                </View>
                {card.streaming ? (
                  <View style={styles.streamingPill}>
                    <Text style={styles.streamingPillText}>{t("card.streaming")}</Text>
                  </View>
                ) : null}
              </View>
            </View>
          </View>

          <View style={styles.headerControls}>
            {active && !showRaw ? (
              remainingCount > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => acceptRemainingInStore(host.id, agentId, card.roundId, card.questions)}
                  style={(press: Interaction) => styles.smallBtn(false, !!press.hovered)}
                >
                  <Icon name="CheckCheck" size={13} color={c.statusSuccess} />
                  <Text style={styles.smallBtnText(false)}>
                    {answeredCount === 0
                      ? t("card.acceptAll")
                      : t("card.acceptRemaining", { count: remainingCount })}
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => clearRoundDraftInStore(host.id, agentId, card.roundId)}
                  style={(press: Interaction) => styles.smallBtn(false, !!press.hovered)}
                >
                  <Icon name="RotateCcw" size={12} color={c.foregroundMuted} />
                  <Text style={styles.smallBtnText(false)}>{t("card.clearAnswers")}</Text>
                </Pressable>
              )
            ) : null}

            {active && !showRaw && answeredCount > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setAutoCollapse((v) => !(v ?? defaultAutoCollapse))}
                style={(press: Interaction) => styles.smallBtn(!effectiveAutoCollapse, !!press.hovered)}
              >
                <Icon
                  name={effectiveAutoCollapse ? "ChevronDown" : "ChevronUp"}
                  size={12}
                  color={!effectiveAutoCollapse ? c.accent : c.foregroundMuted}
                />
                <Text style={styles.smallBtnText(!effectiveAutoCollapse)}>
                  {effectiveAutoCollapse ? t("card.expandAll") : t("card.compactCompleted")}
                </Text>
              </Pressable>
            ) : null}

            {active ? (
              <View style={styles.segmented}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Compact format"
                  onPress={() => handleToggleFormat("compact")}
                  style={styles.segBtn(format === "compact")}
                >
                  <Text style={styles.segText(format === "compact")}>Q-A</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="JSON format"
                  onPress={() => handleToggleFormat("json")}
                  style={styles.segBtn(format === "json")}
                >
                  <Text style={styles.segText(format === "json")}>JSON</Text>
                </Pressable>
              </View>
            ) : null}

            <Pressable
              accessibilityRole="button"
              onPress={() => setShowRaw((v) => !v)}
              style={(press: Interaction) => styles.smallBtn(showRaw, !!press.hovered)}
            >
              <Icon name="Code" size={12} color={showRaw ? c.accent : c.foregroundMuted} />
              <Text style={styles.smallBtnText(showRaw)}>
                {showRaw ? t("card.richToggle") : t("card.rawToggle")}
              </Text>
            </Pressable>

            {!isNaturallyActive ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setReopened(false);
                  setExpandedHistory(false);
                }}
                style={(press: Interaction) => styles.smallBtn(false, !!press.hovered)}
              >
                <Icon name="ChevronUp" size={13} color={c.foregroundMuted} />
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={styles.progressTrack}>
          <View style={styles.progressFill(progressPct)} />
        </View>

        <View style={styles.body}>
          {showRaw ? (
            <Markdown>{rawMarkdown}</Markdown>
          ) : (
            card.questions.map((question) => (
              <QuestionCard
                key={question.id}
                question={question}
                answer={getAnswer(answers, question.id)}
                theme={theme}
                compact={layout.compact}
                autoCollapse={effectiveAutoCollapse}
                interactive={active}
                onToggleAgree={() => toggleAgreeInStore(host.id, agentId, card.roundId, question)}
                onSelectChoice={(optKey) => selectChoiceInStore(host.id, agentId, card.roundId, question, optKey)}
                onChangeNote={(note) => setNoteInStore(host.id, agentId, card.roundId, question.id, note)}
              />
            ))
          )}
        </View>

        {active && showPreview && payload ? (
          <View style={styles.previewBox}>
            <View style={styles.previewHeader}>
              <Text style={styles.previewLabel}>
                {format === "json" ? "JSON" : "Q-A"} · {answeredCount}/{totalCount}
              </Text>
              <Pressable accessibilityRole="button" onPress={handleCopy} hitSlop={8}>
                <Text style={styles.linkText}>{t("card.copyPayload")}</Text>
              </Pressable>
            </View>
            <Text selectable style={styles.previewCode}>
              {payload}
            </Text>
          </View>
        ) : null}

        {active ? (
          <View style={styles.footer}>
            <View style={styles.footerLeft}>
              {answeredCount === 0 ? (
                <>
                  <Icon name="Sparkles" size={13} color={c.foregroundMuted} />
                  <Text style={styles.hintText}>{t("card.emptyHint")}</Text>
                </>
              ) : autoAttachEnabled && !detached ? (
                <>
                  <Icon name="Paperclip" size={13} color={c.statusSuccess} />
                  <Text style={styles.attachedText}>{t("card.attachedHint")}</Text>
                  <Text style={styles.hintText} numberOfLines={1}>
                    · {shortPreview}
                  </Text>
                </>
              ) : (
                <>
                  <Icon name="Paperclip" size={13} color={c.foregroundMuted} />
                  <Text style={styles.hintText}>{t("card.detachedHint")}</Text>
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={6}
                    onPress={() => setRoundDetachedInStore(host.id, agentId, card.roundId, false)}
                  >
                    <Text style={styles.linkText}>{t("card.reattach")}</Text>
                  </Pressable>
                </>
              )}
            </View>

            {answeredCount > 0 ? (
              <View style={styles.footerActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setShowPreview((v) => !v)}
                  style={(press: Interaction) =>
                    styles.btn("secondary", { hovered: !!press.hovered, pressed: press.pressed, disabled: false })
                  }
                >
                  <Icon name={showPreview ? "EyeOff" : "Eye"} size={14} color={c.foreground} />
                  <Text style={styles.btnText("secondary")}>{t("card.previewToggle")}</Text>
                </Pressable>

                {composer ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={handleInsertIntoPrompt}
                    style={(press: Interaction) =>
                      styles.btn("secondary", { hovered: !!press.hovered, pressed: press.pressed, disabled: false })
                    }
                  >
                    <Icon name="CornerDownLeft" size={14} color={c.foreground} />
                    <Text style={styles.btnText("secondary")}>{t("card.insertButton")}</Text>
                  </Pressable>
                ) : null}

                <Pressable
                  accessibilityRole="button"
                  disabled={sending}
                  onPress={handleSendNow}
                  style={(press: Interaction) =>
                    styles.btn("primary", { hovered: !!press.hovered, pressed: press.pressed, disabled: sending })
                  }
                >
                  <Icon name="Send" size={14} color={c.accentForeground} />
                  <Text style={styles.btnText("primary")}>
                    {sending ? t("card.sendingButton") : t("card.sendButton", { count: answeredCount })}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : (
          <View style={styles.footer}>
            <Text style={styles.hintText}>
              {localSubmitted?.preview ?? submittedMeta?.preview ?? ""}
            </Text>
            <View style={styles.footerActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setReopened(true)}
                style={(press: Interaction) =>
                  styles.btn("secondary", { hovered: !!press.hovered, pressed: press.pressed, disabled: false })
                }
              >
                <Icon name="RotateCcw" size={13} color={c.foreground} />
                <Text style={styles.btnText("secondary")}>{t("card.reopenAction")}</Text>
              </Pressable>
            </View>
          </View>
        )}
      </View>

      {card.outro ? <Markdown>{card.outro}</Markdown> : null}
    </View>
  );
}
