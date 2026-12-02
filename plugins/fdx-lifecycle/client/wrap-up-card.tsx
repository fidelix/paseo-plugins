import {
  openExternalUrl,
  useAgent,
  useAgents,
  usePaseo,
  useWorkspace,
  type PluginTimelineItemProps,
} from "@getpaseo/plugin/client";
import { Icon, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View, type PressableStateCallbackType, type ViewStyle } from "react-native";
import {
  WRAP_UP_METADATA_KEY,
  followUpPrompt,
  readWrapUpState,
  summaryMarkdown,
  type GitState,
  type WrapUpCard,
  type WrapUpState,
} from "../shared/wrap-up";
import { withAlpha } from "./color";

type Props = PluginTimelineItemProps<WrapUpCard>;
type Theme = Props["theme"];
type Interaction = PressableStateCallbackType & { hovered?: boolean };

function sameState(left: WrapUpState | null, right: WrapUpState | null) {
  return left?.id === right?.id && left?.status === right?.status;
}

function gitLine(git: GitState | null): string | null {
  if (!git?.branch) return null;
  if (git.dirty > 0 || git.ahead > 0) return git.branch;
  return git.upstream ? `${git.branch} · pushed` : git.branch;
}

function makeStyles(theme: Theme, active: boolean) {
  const c = theme.colors;
  return {
    card: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: active ? withAlpha(c.statusSuccess, 0.35, c.border) : c.border,
      backgroundColor: c.surface1,
      overflow: "hidden",
      marginVertical: 4,
    } satisfies ViewStyle,
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 10,
      backgroundColor: active ? withAlpha(c.statusSuccess, 0.07, c.surface1) : c.surface1,
    } satisfies ViewStyle,
    badge: {
      width: 26,
      height: 26,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(c.statusSuccess, 0.16, c.surface2),
    } satisfies ViewStyle,
    eyebrowRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" } satisfies ViewStyle,
    eyebrow: {
      color: c.statusSuccess,
      fontSize: 11,
      fontWeight: "600" as const,
      letterSpacing: 0.6,
      textTransform: "uppercase" as const,
    },
    meta: { color: c.foregroundMuted, fontSize: 12 },
    headline: { color: c.foreground, fontSize: 14.5, lineHeight: 20, fontWeight: "600" as const, marginTop: 2 },
    body: { paddingHorizontal: 14, paddingTop: 2, paddingBottom: 12, gap: 12 } satisfies ViewStyle,
    sectionHead: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 4,
    } satisfies ViewStyle,
    label: {
      color: c.foregroundMuted,
      fontSize: 11,
      fontWeight: "600" as const,
      letterSpacing: 0.6,
      textTransform: "uppercase" as const,
    },
    doneRow: { flexDirection: "row", gap: 8, alignItems: "flex-start", paddingVertical: 2 } satisfies ViewStyle,
    doneIcon: { marginTop: 3 } satisfies ViewStyle,
    doneText: { color: c.foreground, fontSize: 13, lineHeight: 19, flex: 1 },
    code: { fontFamily: "Menlo, ui-monospace, monospace", fontSize: 12, color: c.foreground, backgroundColor: c.surface2 },
    noteRow: { flexDirection: "row", gap: 8, alignItems: "flex-start" } satisfies ViewStyle,
    noteText: { color: c.foregroundMuted, fontSize: 12.5, lineHeight: 18, flex: 1 },
    followRow: (checked: boolean, hovered: boolean): ViewStyle => ({
      flexDirection: "row",
      gap: 12,
      alignItems: "flex-start",
      paddingHorizontal: 8,
      paddingVertical: 6,
      marginHorizontal: -8,
      borderRadius: 10,
      backgroundColor: checked
        ? withAlpha(c.accent, 0.09, c.surface2)
        : hovered
          ? c.surface2
          : "transparent",
    }),
    checkbox: (checked: boolean): ViewStyle => ({
      width: 18,
      height: 18,
      borderRadius: 5,
      marginTop: 1,
      borderWidth: 1.5,
      borderColor: checked ? c.accent : withAlpha(c.foregroundMuted, 0.6, c.border),
      backgroundColor: checked ? c.accent : "transparent",
      alignItems: "center",
      justifyContent: "center",
    }),
    followTitle: { color: c.foreground, fontSize: 13, lineHeight: 19, fontWeight: "500" as const },
    followDetail: { color: c.foregroundMuted, fontSize: 12, lineHeight: 17, marginTop: 1 },
    textButton: { color: c.accent, fontSize: 12, fontWeight: "500" as const },
    links: { flexDirection: "row", flexWrap: "wrap", gap: 8 } satisfies ViewStyle,
    linkPill: (hovered: boolean): ViewStyle => ({
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: hovered ? c.surface2 : "transparent",
    }),
    linkText: { color: c.foreground, fontSize: 12 },
    footer: (compact: boolean): ViewStyle => ({
      flexDirection: compact ? "column-reverse" : "row",
      alignItems: compact ? "stretch" : "center",
      justifyContent: "space-between",
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderTopWidth: 1,
      borderTopColor: c.border,
      backgroundColor: c.surface0,
    }),
    button: (kind: "primary" | "secondary", state: { hovered: boolean; pressed: boolean; disabled: boolean }): ViewStyle => ({
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: kind === "primary" ? c.accent : c.border,
      backgroundColor:
        kind === "primary"
          ? state.hovered || state.pressed
            ? withAlpha(c.accent, 0.88, c.accent)
            : c.accent
          : state.hovered || state.pressed
            ? c.surface2
            : "transparent",
      opacity: state.disabled ? 0.45 : 1,
      transform: [{ scale: state.pressed && !state.disabled ? 0.98 : 1 }],
    }),
    buttonText: (kind: "primary" | "secondary") => ({
      color: kind === "primary" ? c.accentForeground : c.foreground,
      fontSize: 13,
      fontWeight: "600" as const,
    }),
    footerActions: { flexDirection: "row", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" } satisfies ViewStyle,
    iconButton: (hovered: boolean): ViewStyle => ({
      padding: 6,
      borderRadius: 8,
      backgroundColor: hovered ? c.surface2 : "transparent",
    }),
    compactRow: (hovered: boolean): ViewStyle => ({
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: hovered ? c.surface2 : c.surface1,
      marginVertical: 4,
    }),
    compactHeadline: { color: c.foreground, fontSize: 14, flex: 1 },
    chip: {
      color: c.foregroundMuted,
      fontSize: 11,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      overflow: "hidden" as const,
      backgroundColor: c.surface2,
    },
  };
}

type Styles = ReturnType<typeof makeStyles>;

function Button({
  kind,
  icon,
  label,
  disabled,
  onPress,
  styles,
  theme,
}: {
  kind: "primary" | "secondary";
  icon: string;
  label: string;
  disabled?: boolean;
  onPress(): void;
  styles: Styles;
  theme: Theme;
}) {
  const color = kind === "primary" ? theme.colors.accentForeground : theme.colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={(press: Interaction) =>
        styles.button(kind, { hovered: !!press.hovered, pressed: press.pressed, disabled: !!disabled })
      }
    >
      <Icon name={icon} size={15} color={color} />
      <Text style={styles.buttonText(kind)}>{label}</Text>
    </Pressable>
  );
}

function Section({ label, action, children, styles }: { label: string; action?: ReactNode; children: ReactNode; styles: Styles }) {
  return (
    <View>
      <View style={styles.sectionHead}>
        <Text style={styles.label}>{label}</Text>
        {action}
      </View>
      {children}
    </View>
  );
}

/** Agents sometimes write `code`; show it as code instead of raw backticks. */
function Rich({ text, style, codeStyle }: { text: string; style: object; codeStyle: object }) {
  const parts = text.split(/`([^`]+)`/);
  return (
    <Text style={style}>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <Text key={index} style={codeStyle}>
            {part}
          </Text>
        ) : (
          part
        ),
      )}
    </Text>
  );
}

const DONE_VISIBLE = 3;

const STATUS_LABEL: Record<WrapUpState["status"], string> = {
  ready: "Wrapped up",
  continued: "Follow-ups sent",
  superseded: "Conversation continued",
};

export function WrapUpCardView({ agentId, item, theme, layout, host }: Props) {
  const card = item.data;
  const paseo = usePaseo();
  const toast = useToast();
  const state = useAgent<WrapUpState | null>(agentId, (agent) => readWrapUpState(agent.metadata), sameState);
  const workspaceId = useAgent<string | null>(agentId, (agent) => agent.workspaceId);
  const isWorktree = useWorkspace<boolean>(workspaceId ?? "", (workspace) => workspace.kind === "worktree") ?? false;
  const siblings = useAgents({
    where: (agent) =>
      agent.hostId === host.id && agent.workspaceId === workspaceId && agent.id !== agentId && !agent.background,
  });
  // Archiving the workspace is offered only when it would end nothing else: a worktree with no other agent.
  const canArchiveWorkspace = isWorktree && !!workspaceId && siblings.length === 0;
  // Actions show at once; the daemon answers sends in seconds. A failure puts the card back.
  const [optimistic, setOptimistic] = useState<"archived" | "continued" | null>(null);
  const archived = optimistic === "archived";
  const isLatest = !state || state.id === card.id;
  const active = isLatest && (state?.status ?? "ready") === "ready" && optimistic === null;
  const [expanded, setExpanded] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [showAllDone, setShowAllDone] = useState(false);
  const styles = useMemo(() => makeStyles(theme, active), [theme, active]);
  const c = theme.colors;

  const toggle = useCallback((index: number) => {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }, []);

  const allPicked = card.followUps.length > 0 && picked.size === card.followUps.length;
  const toggleAll = useCallback(() => {
    setPicked(allPicked ? new Set() : new Set(card.followUps.map((_, index) => index)));
  }, [allPicked, card.followUps]);

  const archive = useCallback(
    (scope: "agent" | "workspace") => {
      setOptimistic("archived");
      const done =
        scope === "workspace" && workspaceId
          ? paseo.workspaces.ref(workspaceId).archive().then((result) => {
              if (result.error) throw new Error(result.error);
            })
          : paseo.agents.ref(agentId).archive();
      done.catch((error: unknown) => {
        setOptimistic(null);
        toast.error(error instanceof Error ? error.message : "Could not archive");
      });
    },
    [agentId, paseo, toast, workspaceId],
  );

  const sendFollowUps = useCallback(() => {
    const items = card.followUps.filter((_, index) => picked.has(index));
    if (items.length === 0) return;
    setOptimistic("continued");
    const agent = paseo.agents.ref(agentId);
    const next: WrapUpState = { id: card.id, status: "continued", at: new Date().toISOString() };
    Promise.all([agent.setMetadata({ [WRAP_UP_METADATA_KEY]: next }), agent.send(followUpPrompt(items))]).catch(
      (error: unknown) => {
        setOptimistic(null);
        toast.error(error instanceof Error ? error.message : "Could not send the follow-ups");
      },
    );
  }, [agentId, card.followUps, card.id, paseo, picked, toast]);

  const copySummary = useCallback(async () => {
    try {
      await copyText(summaryMarkdown(card));
      toast.show("Summary copied", { variant: "success", durationMs: 1800 });
    } catch {
      toast.error("Could not copy the summary");
    }
  }, [card, toast]);

  const statusLabel = archived
    ? "Archived"
    : optimistic === "continued"
      ? STATUS_LABEL.continued
      : !isLatest
        ? "Earlier wrap-up"
        : STATUS_LABEL[state?.status ?? "ready"];

  if (!active && !expanded) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${statusLabel}: ${card.headline}. Show details`}
        onPress={() => setExpanded(true)}
        style={(press: Interaction) => styles.compactRow(!!press.hovered)}
      >
        <Icon name="CircleCheck" size={16} color={c.statusSuccess} />
        <Text style={styles.compactHeadline} numberOfLines={1}>
          {card.headline}
        </Text>
        <Text style={styles.chip}>{statusLabel}</Text>
        <Icon name="ChevronDown" size={14} color={c.foregroundMuted} />
      </Pressable>
    );
  }

  const git = gitLine(card.git);
  const pickedCount = picked.size;

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.badge}>
          <Icon name="CheckCheck" size={14} color={c.statusSuccess} />
        </View>
        <View style={{ flex: 1 }}>
          <View style={styles.eyebrowRow}>
            <Text style={styles.eyebrow}>{active ? "Wrapped up" : statusLabel}</Text>
            {git ? <Text style={styles.meta}>· {git}</Text> : null}
          </View>
          <Text style={styles.headline}>{card.headline}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Copy summary"
          onPress={copySummary}
          style={(press: Interaction) => styles.iconButton(!!press.hovered)}
        >
          <Icon name="Copy" size={14} color={c.foregroundMuted} />
        </Pressable>
        {!active ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Collapse"
            onPress={() => setExpanded(false)}
            style={(press: Interaction) => styles.iconButton(!!press.hovered)}
          >
            <Icon name="ChevronUp" size={14} color={c.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>

      <View style={styles.body}>
        <Section
          label="Done"
          styles={styles}
          action={
            card.done.length > DONE_VISIBLE ? (
              <Pressable accessibilityRole="button" onPress={() => setShowAllDone((v) => !v)} hitSlop={8}>
                <Text style={styles.textButton}>
                  {showAllDone ? "Show less" : `Show ${card.done.length - DONE_VISIBLE} more`}
                </Text>
              </Pressable>
            ) : null
          }
        >
          {(showAllDone ? card.done : card.done.slice(0, DONE_VISIBLE)).map((entry, index) => (
            <View key={index} style={styles.doneRow}>
              <View style={styles.doneIcon}>
                <Icon name="Check" size={12} color={c.statusSuccess} />
              </View>
              <Rich text={entry} style={styles.doneText} codeStyle={styles.code} />
            </View>
          ))}
        </Section>

        {card.followUps.length > 0 ? (
          <Section
            label="Possible follow-ups"
            styles={styles}
            action={
              active && card.followUps.length > 1 ? (
                <Pressable accessibilityRole="button" onPress={toggleAll} hitSlop={8}>
                  <Text style={styles.textButton}>{allPicked ? "Clear" : "Select all"}</Text>
                </Pressable>
              ) : null
            }
          >
            {card.followUps.map((followUp, index) => {
              const checked = picked.has(index);
              const content = (
                <View style={{ flex: 1 }}>
                  <Rich text={followUp.title} style={styles.followTitle} codeStyle={styles.code} />
                  {followUp.detail ? (
                    <Rich text={followUp.detail} style={styles.followDetail} codeStyle={styles.code} />
                  ) : null}
                </View>
              );
              if (!active) {
                return (
                  <View key={index} style={styles.followRow(false, false)}>
                    <View style={{ marginTop: 3 }}>
                      <Icon name="ArrowRight" size={14} color={c.foregroundMuted} />
                    </View>
                    {content}
                  </View>
                );
              }
              return (
                <Pressable
                  key={index}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  accessibilityLabel={followUp.title}
                  onPress={() => toggle(index)}
                  style={(press: Interaction) => styles.followRow(checked, !!press.hovered)}
                >
                  <View style={styles.checkbox(checked)}>
                    {checked ? <Icon name="Check" size={12} color={c.accentForeground} /> : null}
                  </View>
                  {content}
                </Pressable>
              );
            })}
          </Section>
        ) : null}

        {card.notes ? (
          <View style={styles.noteRow}>
            <View style={{ marginTop: 2 }}>
              <Icon name="Info" size={13} color={c.foregroundMuted} />
            </View>
            <Rich text={card.notes} style={styles.noteText} codeStyle={styles.code} />
          </View>
        ) : null}

        {card.keepUncommitted || card.leftoverReason ? (
          <View style={styles.noteRow}>
            <View style={{ marginTop: 2 }}>
              <Icon name="GitBranch" size={13} color={c.foregroundMuted} />
            </View>
            <Text style={styles.noteText} numberOfLines={2}>
              {card.keepUncommitted ? `Left uncommitted as asked: “${card.keepUncommitted}”` : card.leftoverReason}
            </Text>
          </View>
        ) : null}

        {card.links.length > 0 ? (
          <View style={styles.links}>
            {card.links.map((link) => (
              <Pressable
                key={link.url}
                accessibilityRole="link"
                accessibilityLabel={link.label}
                onPress={() => void openExternalUrl(link.url)}
                style={(press: Interaction) => styles.linkPill(!!press.hovered)}
              >
                <Icon name="ExternalLink" size={12} color={c.foregroundMuted} />
                <Text style={styles.linkText}>{link.label}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>

      {active ? (
        <View style={styles.footer(layout.compact)}>
          {pickedCount > 0 ? (
            <Button
              kind="secondary"
              icon="Play"
              label={`Do ${pickedCount} follow-up${pickedCount === 1 ? "" : "s"}`}
              onPress={sendFollowUps}
              styles={styles}
              theme={theme}
            />
          ) : (
            <View />
          )}
          <View style={styles.footerActions}>
            {canArchiveWorkspace ? (
              <Button
                kind="secondary"
                icon="Archive"
                label="Archive agent"
                onPress={() => archive("agent")}
                styles={styles}
                theme={theme}
              />
            ) : null}
            <Button
              kind="primary"
              icon="Archive"
              label={canArchiveWorkspace ? "Done, Archive workspace" : "Done, Archive"}
              onPress={() => archive(canArchiveWorkspace ? "workspace" : "agent")}
              styles={styles}
              theme={theme}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}
