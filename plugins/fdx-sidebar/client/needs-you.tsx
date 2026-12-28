import { AgentOrigin } from "./agent-origin";
import { HAS_HOVER } from "./web";
import { useActionHandler } from "@getpaseo/plugin/client";
import type { PluginAgentSnapshot, PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import {
  type AgentRef,
  type PluginPaseoApi,
  type PluginPopoverProps,
  type PluginSidebarItemProps,
  type PluginSidebarViewProps,
  useAgent,
  useAgents,
  usePaseo,
  useWorkspaces,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, SidebarFooterIcon } from "@getpaseo/plugin/client/ui";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type DensityMetrics, densityMetrics, displaySettings, LIST_INSET } from "../shared/display-settings";
import {
  type Dismissals,
  type Need,
  type NeedKind,
  resolveNeed,
  addDismissal,
  dismissalSettings,
  fingerprint,
  firstLine,
  needKindOf,
  requestDetail,
} from "../shared/needs-you";
import { pendingGrillId } from "./workspace-status";
import { CountColumn } from "./count-chip";
import { HeadingChevron } from "./heading-chevron";
import { type MessageKey, useT } from "./i18n";
import { useSyncedSettings } from "./synced-settings";

const READS_AT_ONCE = 4;
const MAX_CACHED = 500;
/** A failure older than this no longer waits on anyone. */
const FAILURE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

function failed(agent: Pick<PluginAgentSnapshot, "status" | "attentionReason">): boolean {
  return agent.status === "error" || agent.attentionReason === "error";
}

/**
 * Agents blocked on the person, from what Paseo reports and nothing read into their messages: a pending
 * permission prompt (questions from the provider's ask tool and plans arrive as one) blocks an agent whoever
 * started it; a failed turn counts on top-level agents, since a sub-agent's failure goes to its parent.
 * An agent can wait on a prompt while still running, with no attention reason; the agent snapshot has no
 * pending count, but its workspace then shows needs input, so every agent there is probed.
 */
function isCandidate(agent: PluginAgentSnapshot, waiting: ReadonlySet<string>): boolean {
  if (agent.background) return false;
  if (pendingGrillId(agent) || agent.attentionReason === "permission" || waiting.has(agent.workspace.key)) return true;
  if (agent.parentAgent !== null || !failed(agent)) return false;
  return Date.now() - Date.parse(agent.updatedAt) < FAILURE_WINDOW_MS;
}

interface AgentState {
  readonly status: PluginAgentSnapshot["status"];
  readonly attentionReason: PluginAgentSnapshot["attentionReason"];
  readonly updatedAt: string;
  readonly subAgent: boolean;
  /** Its workspace shows needs input. */
  readonly waiting: boolean;
}

async function probe(paseo: PluginPaseoApi, reference: AgentRef, state: AgentState): Promise<Need | null> {
  const handle = paseo.agents.ref(reference);
  await handle.refresh();
  const request = handle.pendingPermissions?.[0];
  if (request || state.attentionReason === "permission") {
    return {
      kind: needKindOf(request?.kind),
      detail: request ? requestDetail(request) : null,
      print: `permission:${request?.id ?? state.updatedAt}`,
    };
  }
  if (state.subAgent || !failed(state)) return null;
  const error = handle.lastError?.trim() || null;
  return { kind: "failed", detail: error ? firstLine(error) : null, print: `failed:${error ? fingerprint(error) : state.updatedAt}` };
}

/** One probe per agent state, shared by every mounted view; a failed read is retried on the next change. */
const probes = new Map<string, Promise<Need | null>>();
let reading = 0;
const queued: (() => void)[] = [];

function limited<T>(work: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      reading++;
      work()
        .then(resolve, reject)
        .finally(() => {
          reading--;
          queued.shift()?.();
        });
    };
    if (reading < READS_AT_ONCE) run();
    else queued.push(run);
  });
}

function probeOnce(paseo: PluginPaseoApi, reference: AgentRef, state: AgentState): Promise<Need | null> {
  const id = `${reference.key}|${state.updatedAt}|${state.status}|${state.attentionReason}|${state.waiting}`;
  let result = probes.get(id);
  if (!result) {
    result = limited(() => probe(paseo, reference, state));
    probes.set(id, result);
    result.catch(() => probes.delete(id));
    if (probes.size > MAX_CACHED) probes.delete(probes.keys().next().value as string);
  }
  return result;
}

const KIND_LABELS: Record<NeedKind, MessageKey> = {
  question: "needsYou.kind.question",
  plan: "needsYou.kind.plan",
  permission: "needsYou.kind.permission",
  failed: "needsYou.kind.failed",
};

function kindColor(kind: NeedKind, theme: PluginTheme): string {
  if (kind === "failed") return theme.colors.statusDanger;
  if (kind === "permission") return theme.colors.statusWarning;
  return theme.colors.accent;
}

const NeedsYouRow = memo(function NeedsYouRow({
  reference,
  hidden,
  dismissedPrint,
  waitingWorkspaces,
  active,
  onReport,
  onDismiss,
  onOpen,
  theme,
  metrics,
}: {
  reference: AgentRef;
  /** Collapsed section: keep probing so the count stays right, render nothing. */
  hidden: boolean;
  dismissedPrint: string | null;
  waitingWorkspaces: ReadonlySet<string>;
  active: boolean;
  onReport(key: string, listed: boolean): void;
  onDismiss(reference: AgentRef, print: string): void;
  onOpen(reference: AgentRef): void;
  theme: PluginTheme;
  metrics: DensityMetrics;
}) {
  const t = useT();
  const paseo = usePaseo();
  const agent = useAgent(reference, (item) => ({
    title: item.title,
    parent: item.parentAgent,
    grillId: pendingGrillId(item),
    status: item.status,
    attentionReason: item.attentionReason,
    updatedAt: item.updatedAt,
    subAgent: item.parentAgent !== null,
    workspaceKey: item.workspace.key,
  }));
  const [probed, setProbed] = useState<Need | null>(null);
  const [hovered, setHovered] = useState(false);
  const status = agent?.status;
  const attentionReason = agent?.attentionReason ?? null;
  const updatedAt = agent?.updatedAt;
  const subAgent = agent?.subAgent ?? false;
  const waiting = agent ? waitingWorkspaces.has(agent.workspaceKey) : false;
  const grillId = agent?.grillId;
  const shouldProbe = waiting || attentionReason === "permission" || !grillId;
  useEffect(() => {
    if (!shouldProbe || !status || !updatedAt) return;
    let live = true;
    probeOnce(paseo, reference, { status, attentionReason, updatedAt, subAgent, waiting }).then(
      (found) => live && setProbed(found),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [paseo, reference, status, attentionReason, updatedAt, subAgent, waiting, shouldProbe]);
  const need = resolveNeed(grillId, shouldProbe ? probed : null);
  const listed = need !== null && need.print !== dismissedPrint;
  useEffect(() => {
    onReport(reference.key, listed);
  }, [onReport, reference.key, listed]);
  useEffect(() => () => onReport(reference.key, false), [onReport, reference.key]);
  if (!agent || !need || !listed || hidden) return null;
  const title = agent.title?.trim() || t("needsYou.untitled");
  const color = kindColor(need.kind, theme);
  const text = { fontSize: metrics.secondaryFontSize, lineHeight: metrics.secondaryLineHeight };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("needsYou.open", { name: title })}
      onPress={() => onOpen(reference)}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{
        minHeight: metrics.rowMinHeight,
        paddingVertical: metrics.rowPaddingVertical,
        paddingLeft: metrics.rowIndent,
        paddingRight: 8,
        gap: metrics.lineGap,
        backgroundColor: active || hovered ? theme.colors.surface2 : "transparent",
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ color, ...text, fontWeight: "500", flexShrink: 0 }}>{t(KIND_LABELS[need.kind])}</Text>
        <Text
          numberOfLines={1}
          style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: metrics.primaryFontSize, lineHeight: metrics.primaryLineHeight }}
        >
          {title}
        </Text>
          {agent.parent ? <AgentOrigin parent={agent.parent} workspaceKey={agent.workspaceKey}
            hostId={reference.hostId} theme={theme} reveal={hovered || !HAS_HOVER} /> : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("needsYou.dismiss", { name: title })}
          onPress={() => onDismiss(reference, need.print)}
          hitSlop={6}
          style={({ pressed }) => ({
            width: 28,
            height: 28,
            marginRight: -4,
            marginVertical: -5,
            borderRadius: 6,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: pressed ? theme.colors.border : "transparent",
          })}
        >
          <Icon name="X" color={theme.colors.foregroundMuted} size={14} />
        </Pressable>
      </View>
      {need.detail ? (
        <Text numberOfLines={2} style={{ color: theme.colors.foregroundMuted, ...text }}>
          {need.detail}
        </Text>
      ) : null}
    </Pressable>
  );
});

/** One row per agent when a host is connected under two entries, which lists its agents twice. */
const needsInput = (workspace: PluginWorkspaceSnapshot) => workspace.indicator === "needs_input";

function uniqueAgents(references: readonly AgentRef[]): readonly AgentRef[] {
  const seen = new Set<string>();
  return references.filter((reference) => {
    if (seen.has(reference.id)) return false;
    seen.add(reference.id);
    return true;
  });
}

function useDismissals() {
  const state = useSyncedSettings(dismissalSettings);
  const dismissed: Dismissals["dismissed"] = state.status === "ready" ? state.values.dismissed : {};
  const dismiss = useCallback(
    (key: string, print: string): Promise<boolean> => {
      if (state.status !== "ready") return Promise.resolve(false);
      return state.save(addDismissal(state.values, key, print, Date.now()), state.revision);
    },
    [state],
  );
  return { dismissed, dismiss };
}

/** Agents that may wait on the person, and which of them turn out to once their rows have probed them. */
function useNeeds() {
  const waitingRefs = useWorkspaces({ where: needsInput });
  const waitingId = waitingRefs.map((reference) => reference.key).join("\n");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const waitingWorkspaces = useMemo<ReadonlySet<string>>(() => new Set(waitingRefs.map((reference) => reference.key)), [waitingId]);
  const where = useCallback((agent: PluginAgentSnapshot) => isCandidate(agent, waitingWorkspaces), [waitingWorkspaces]);
  const allCandidates = useAgents({ where, orderBy: ["updatedAt", "desc"] });
  const candidates = useMemo(() => uniqueAgents(allCandidates), [allCandidates]);
  const { dismissed, dismiss } = useDismissals();
  const [listed, setListed] = useState<ReadonlySet<string>>(() => new Set());
  const report = useCallback((key: string, on: boolean) => {
    setListed((current) => {
      if (current.has(key) === on) return current;
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const onDismiss = useCallback((reference: AgentRef, print: string) => void dismiss(reference.key, print), [dismiss]);
  return { candidates, listed, report, dismissed, onDismiss, waitingWorkspaces };
}

/**
 * Agents on every connected host that wait on the person: a question, a plan or a permission prompt
 * pending, or a failed turn. The heading shows only while something is listed.
 */
export function NeedsYouSection({
  activeAgentKey,
  collapsed,
  onToggle,
  navigation,
  theme,
  metrics,
}: {
  activeAgentKey: string | null;
  collapsed: boolean;
  onToggle(): void;
  navigation: PluginSidebarViewProps["navigation"];
  theme: PluginTheme;
  metrics: DensityMetrics;
}) {
  const t = useT();
  const { candidates, listed, report, dismissed, onDismiss, waitingWorkspaces } = useNeeds();
  const onOpen = useCallback((reference: AgentRef) => navigation.openAgent(reference), [navigation]);
  const visible = candidates.filter(reference => listed.has(reference.key));
  useActionHandler("next", () => {
    if (visible.length) onOpen(visible[(visible.findIndex(ref => ref.key === activeAgentKey) + 1) % visible.length]!);
  });
  const count = visible.length;
  const title = t("needsYou.title");
  const [headingHovered, setHeadingHovered] = useState(false);
  return (
    <View style={count > 0 ? { paddingBottom: 4 } : undefined}>
      {count > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t(collapsed ? "a11y.expandSection" : "a11y.collapseSection", { name: title })}
          accessibilityState={{ expanded: !collapsed }}
          onHoverIn={() => setHeadingHovered(true)}
          onHoverOut={() => setHeadingHovered(false)}
          onPress={onToggle}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingLeft: LIST_INSET,
            // Leaves the ⋯ column of other headings empty, so the count lines up with theirs.
            paddingRight: 4 + 28 + 2,
            paddingTop: 8,
            paddingBottom: 4,
          }}
        >
          <HeadingChevron collapsed={collapsed} visible={headingHovered} theme={theme} size={metrics.primaryFontSize}>
            <Icon name="Inbox" color={theme.colors.statusWarning} size={metrics.primaryFontSize} />
          </HeadingChevron>
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              minWidth: 0,
              color: theme.colors.foregroundMuted,
              fontSize: metrics.primaryFontSize,
              lineHeight: metrics.primaryLineHeight,
              fontWeight: "500",
            }}
          >
            {title}
          </Text>
          <CountColumn count={count} theme={theme} />
        </Pressable>
      ) : null}
      {candidates.map((reference) => (
        <NeedsYouRow
          key={reference.key}
          reference={reference}
          hidden={collapsed}
          dismissedPrint={dismissed[reference.key]?.print ?? null}
          waitingWorkspaces={waitingWorkspaces}
          active={reference.key === activeAgentKey}
          onReport={report}
          onDismiss={onDismiss}
          onOpen={onOpen}
          theme={theme}
          metrics={metrics}
        />
      ))}
    </View>
  );
}

const noop = () => {};
const DEFAULT_DISPLAY = displaySettings.device.schema.parse({});

/** The same list from any sidebar view. Paseo hides plugin rows there, so the footer icon carries the count. */
export function NeedsYouIcon({ theme, openPopover }: PluginSidebarItemProps) {
  const t = useT();
  const { candidates, listed, report, dismissed, onDismiss, waitingWorkspaces } = useNeeds();
  const count = candidates.filter((reference) => listed.has(reference.key)).length;
  return (
    <>
      <SidebarFooterIcon
        icon="Inbox"
        label={t("needsYou.title")}
        badge={count > 0 ? { text: count > 99 ? "99+" : String(count), tone: "warning" } : undefined}
        onPress={() => openPopover(NeedsYouPopover)}
      />
      {candidates.map((reference) => (
        <NeedsYouRow
          key={reference.key}
          reference={reference}
          hidden
          dismissedPrint={dismissed[reference.key]?.print ?? null}
          waitingWorkspaces={waitingWorkspaces}
          active={false}
          onReport={report}
          onDismiss={onDismiss}
          onOpen={noop}
          theme={theme}
          metrics={densityMetrics(DEFAULT_DISPLAY, theme.fontSize?.base)}
        />
      ))}
    </>
  );
}

function NeedsYouPopover({ theme, navigation, close }: PluginPopoverProps) {
  const t = useT();
  const { candidates, listed, report, dismissed, onDismiss, waitingWorkspaces } = useNeeds();
  const metrics = densityMetrics(DEFAULT_DISPLAY, theme.fontSize?.base);
  const text = { fontSize: metrics.primaryFontSize, lineHeight: metrics.primaryLineHeight };
  const onOpen = (reference: AgentRef) => {
    close();
    navigation?.openAgent({ agentId: reference.id, serverId: reference.hostId, focusHost: true });
  };
  return (
    <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingVertical: 8 }}>
      <Text style={{ color: theme.colors.foregroundMuted, ...text, fontWeight: "500", paddingHorizontal: 12, paddingBottom: 4 }}>
        {t("needsYou.title")}
      </Text>
      {candidates.some((reference) => listed.has(reference.key)) ? null : (
        <Text style={{ color: theme.colors.foreground, ...text, paddingHorizontal: 12, paddingVertical: 4 }}>{t("needsYou.empty")}</Text>
      )}
      {candidates.map((reference) => (
        <NeedsYouRow
          key={reference.key}
          reference={reference}
          hidden={false}
          dismissedPrint={dismissed[reference.key]?.print ?? null}
          waitingWorkspaces={waitingWorkspaces}
          active={false}
          onReport={report}
          onDismiss={onDismiss}
          onOpen={onOpen}
          theme={theme}
          metrics={metrics}
        />
      ))}
    </ScrollView>
  );
}
