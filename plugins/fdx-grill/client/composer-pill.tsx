import {
  useComposers,
  usePaseo,
  useSettings,
  useTranslation,
  type PluginComposerPillItemProps,
  type PluginComposerPillPopoverProps,
} from "@getpaseo/plugin/client";
import { ComposerPill, Icon, ScrollView, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useMemo, useState } from "react";
import { Pressable, Text, View, type PressableStateCallbackType, type ViewStyle } from "react-native";
import {
  answerSummaryChip,
  attachmentIdForRound,
  formatGrillAnswers,
  formatShortPreview,
  getAnswer,
  isQuestionAnswered,
} from "../shared/answers";
import {
  GRILL_ACTIVE_METADATA_KEY,
  GRILL_ATTACHMENT_SOURCE_ID,
  grillSettings,
  type GrillOutputFormat,
} from "../shared/contract";
import { withAlpha } from "./color";
import { messages } from "./i18n";
import {
  clearRoundDraftInStore,
  getActiveRoundDraftSummary,
  markRoundSubmittedInStore,
  setFormatOverrideInStore,
  setRoundDetachedInStore,
  useAgentGrillState,
} from "./store";

type Interaction = PressableStateCallbackType & { hovered?: boolean };

function GrillPillPopover({ theme, host, agentId, close }: PluginComposerPillPopoverProps) {
  const { t } = useTranslation(messages);
  const paseo = usePaseo();
  const toast = useToast();
  const c = theme.colors;

  const settingsState = useSettings(grillSettings);
  const defaultFormat: GrillOutputFormat =
    settingsState.status === "ready" ? settingsState.values.outputFormat : "compact";

  const state = useAgentGrillState(host.id, agentId ?? "");
  const [composer] = useComposers({ agentId: agentId ?? "" });
  const summary = getActiveRoundDraftSummary(state);
  const format: GrillOutputFormat = state.formatOverride ?? defaultFormat;
  const [sending, setSending] = useState(false);

  const payload = useMemo(
    () => (summary ? formatGrillAnswers(summary.questions, summary.answers, format) : ""),
    [summary, format],
  );

  const handleToggleFormat = useCallback(
    (next: GrillOutputFormat) => {
      if (!agentId) return;
      setFormatOverrideInStore(host.id, agentId, next);
      if (settingsState.status === "ready") {
        void settingsState.save({ ...settingsState.values, outputFormat: next }, settingsState.revision);
      }
    },
    [agentId, host.id, settingsState],
  );

  const handleCopy = useCallback(async () => {
    if (!payload) return;
    try {
      await copyText(payload);
      toast.show(t("card.copiedToast"), { variant: "success", durationMs: 1600 });
      close();
    } catch {
      toast.error(t("card.copyFailed"));
    }
  }, [payload, toast, t, close]);

  const handleInsert = useCallback(async () => {
    if (!payload || !composer || !summary || !agentId) return;
    setRoundDetachedInStore(host.id, agentId, summary.roundId, true);
    composer.removeAttachment({
      sourceId: GRILL_ATTACHMENT_SOURCE_ID,
      itemId: attachmentIdForRound(summary.roundId),
    });
    const existing = composer.prompt.trim();
    const nextPrompt = existing ? `${existing}\n\n${payload}` : payload;
    composer.setPrompt(nextPrompt);
    close();
    try {
      await composer.focus({ selection: { start: nextPrompt.length, end: nextPrompt.length } });
    } catch {
      // Ignore focus failures on compact screens.
    }
  }, [payload, composer, summary, agentId, host.id, close]);

  const handleSend = useCallback(async () => {
    if (!payload || !summary || !agentId || sending) return;
    setSending(true);
    try {
      const extra = composer?.prompt.trim() ?? "";
      const full = extra ? `${payload}\n\n${extra}` : payload;
      if (composer) {
        composer.removeAttachment({
          sourceId: GRILL_ATTACHMENT_SOURCE_ID,
          itemId: attachmentIdForRound(summary.roundId),
        });
        if (extra) composer.setPrompt("");
      }
      const at = new Date().toISOString();
      const preview = formatShortPreview(summary.questions, summary.answers, 3);
      const agentRef = paseo.agents.ref(agentId);
      await Promise.all([
        agentRef
          .setMetadata({
            [GRILL_ACTIVE_METADATA_KEY]: null,
          })
          .catch(() => undefined),
        agentRef.send(full),
      ]);
      markRoundSubmittedInStore(host.id, agentId, summary.roundId, {
        at,
        answeredCount: summary.answeredCount,
        totalCount: summary.questions.length,
        preview,
        payload,
      });
      close();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("card.sendFailed"));
    } finally {
      setSending(false);
    }
  }, [payload, summary, agentId, sending, composer, paseo, host.id, close, toast, t]);

  if (!summary || summary.answeredCount === 0 || !agentId) {
    return (
      <View style={{ padding: 14 }}>
        <Text style={{ color: c.foregroundMuted, fontSize: 13 }}>{t("card.emptyHint")}</Text>
      </View>
    );
  }

  const remaining = summary.questions.length - summary.answeredCount;

  const btnStyle = (primary: boolean, hovered: boolean): ViewStyle => ({
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: primary ? c.accent : c.border,
    backgroundColor: primary
      ? hovered
        ? withAlpha(c.accent, 0.88, c.accent)
        : c.accent
      : hovered
        ? c.surface2
        : "transparent",
  });

  return (
    <View style={{ flex: 1, minHeight: 0, maxHeight: 420 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: c.border,
          gap: 8,
        }}
      >
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.foreground, fontSize: 13.5, fontWeight: "700" }}>
            {t("pill.popoverHeading")}
          </Text>
          <Text style={{ color: remaining === 0 ? c.statusSuccess : c.foregroundMuted, fontSize: 11.5 }}>
            {remaining === 0 ? t("pill.allAnswered") : t("pill.remaining", { count: remaining })}
          </Text>
        </View>

        <View
          style={{
            flexDirection: "row",
            borderRadius: 8,
            borderWidth: 1,
            borderColor: c.border,
            backgroundColor: c.surface0,
            overflow: "hidden",
          }}
        >
          {(["compact", "json"] as const).map((opt) => (
            <Pressable
              key={opt}
              accessibilityRole="button"
              onPress={() => handleToggleFormat(opt)}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                backgroundColor: format === opt ? withAlpha(c.accent, 0.18, c.surface2) : "transparent",
              }}
            >
              <Text
                style={{
                  fontFamily: "Menlo, ui-monospace, monospace",
                  fontSize: 11,
                  fontWeight: "700",
                  color: format === opt ? c.accent : c.foregroundMuted,
                }}
              >
                {opt === "compact" ? "Q-A" : "JSON"}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 8 }}>
        {summary.questions.map((q) => {
          const ans = getAnswer(summary.answers, q.id);
          if (!isQuestionAnswered(ans)) return null;
          const chip = answerSummaryChip(ans, {
            agreed: t("question.agreedChip"),
            noteOnly: t("question.noteOnlyChip"),
          });
          return (
            <View
              key={q.id}
              style={{
                flexDirection: "row",
                alignItems: "flex-start",
                gap: 8,
                paddingHorizontal: 9,
                paddingVertical: 6,
                borderRadius: 8,
                backgroundColor: c.surface1,
                borderWidth: 1,
                borderColor: withAlpha(c.statusSuccess, 0.25, c.border),
              }}
            >
              <Text
                style={{
                  fontFamily: "Menlo, ui-monospace, monospace",
                  fontSize: 11.5,
                  fontWeight: "700",
                  color: c.statusSuccess,
                }}
              >
                {q.id}
              </Text>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: c.foreground, fontSize: 12.5, fontWeight: "500" }} numberOfLines={1}>
                  {q.title}
                </Text>
                {ans.note.trim() ? (
                  <Text style={{ color: c.foregroundMuted, fontSize: 11.5 }} numberOfLines={2}>
                    {ans.note.trim()}
                  </Text>
                ) : null}
              </View>
              {chip ? (
                <View
                  style={{
                    paddingHorizontal: 6,
                    paddingVertical: 1.5,
                    borderRadius: 999,
                    backgroundColor: withAlpha(c.statusSuccess, 0.16, c.surface2),
                  }}
                >
                  <Text style={{ color: c.statusSuccess, fontSize: 11, fontWeight: "700" }}>{chip}</Text>
                </View>
              ) : null}
            </View>
          );
        })}

        <View
          style={{
            marginTop: 4,
            padding: 9,
            borderRadius: 8,
            backgroundColor: c.surface0,
            borderWidth: 1,
            borderColor: c.border,
          }}
        >
          <Text
            selectable
            style={{
              fontFamily: "Menlo, ui-monospace, monospace",
              fontSize: 11.5,
              lineHeight: 16,
              color: c.foreground,
            }}
          >
            {payload}
          </Text>
        </View>
      </ScrollView>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          paddingHorizontal: 12,
          paddingVertical: 10,
          borderTopWidth: 1,
          borderTopColor: c.border,
          flexWrap: "wrap",
        }}
      >
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            clearRoundDraftInStore(host.id, agentId, summary.roundId);
            composer?.removeAttachment({
              sourceId: GRILL_ATTACHMENT_SOURCE_ID,
              itemId: attachmentIdForRound(summary.roundId),
            });
            close();
          }}
          style={(press: Interaction) => btnStyle(false, !!press.hovered)}
        >
          <Icon name="RotateCcw" size={12} color={c.foregroundMuted} />
          <Text style={{ color: c.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
            {t("card.clearAnswers")}
          </Text>
        </Pressable>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable
            accessibilityRole="button"
            onPress={handleCopy}
            style={(press: Interaction) => btnStyle(false, !!press.hovered)}
          >
            <Icon name="Copy" size={12} color={c.foreground} />
            <Text style={{ color: c.foreground, fontSize: 12, fontWeight: "600" }}>{t("card.copyPayload")}</Text>
          </Pressable>

          {composer ? (
            <Pressable
              accessibilityRole="button"
              onPress={handleInsert}
              style={(press: Interaction) => btnStyle(false, !!press.hovered)}
            >
              <Icon name="CornerDownLeft" size={12} color={c.foreground} />
              <Text style={{ color: c.foreground, fontSize: 12, fontWeight: "600" }}>
                {t("card.insertButton")}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            disabled={sending}
            onPress={handleSend}
            style={(press: Interaction) => btnStyle(true, !!press.hovered)}
          >
            <Icon name="Send" size={12} color={c.accentForeground} />
            <Text style={{ color: c.accentForeground, fontSize: 12, fontWeight: "600" }}>
              {t("card.sendButton", { count: summary.answeredCount })}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

export function GrillComposerPill({ host, agentId, openPopover }: PluginComposerPillItemProps) {
  const { t } = useTranslation(messages);
  const state = useAgentGrillState(host.id, agentId);
  const summary = getActiveRoundDraftSummary(state);

  if (!summary || summary.answeredCount === 0) return null;

  return (
    <ComposerPill
      icon="ListChecks"
      label={t("pill.label", { answered: summary.answeredCount, total: summary.questions.length })}
      title={t("pill.title")}
      onPress={() => openPopover(GrillPillPopover)}
    />
  );
}
