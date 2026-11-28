import type { PluginAgentSnapshot, PluginTheme } from "@getpaseo/plugin";
import {
  type AgentRef,
  type PluginPaseoApi,
  type PluginSidebarViewProps,
  useAgent,
  useAgents,
  usePaseo,
} from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type DensityMetrics, LIST_INSET } from "../shared/display-settings";
import {
  type Dismissals,
  type NeedKind,
  addDismissal,
  dismissalSettings,
  excerpt,
  fingerprint,
  ruleVerdict,
} from "../shared/needs-you";
import { CountColumn } from "./count-chip";
import { HeadingChevron } from "./heading-chevron";
import { type MessageKey, useT } from "./i18n";
import { useSyncedSettings } from "./synced-settings";

/** What a probe found; `detail` is null when there is nothing more specific than the kind to show. */
interface Need {
  readonly kind: NeedKind;
  readonly detail: string | null;
  readonly print: string;
}

/** Enough timeline to reach back past a long run of tool calls to the last thing said. */
const TAIL_ITEMS = 60;
const READS_AT_ONCE = 4;
const MAX_CACHED = 500;
/** Older agents are left out, which bounds the timeline reads on hosts with long histories. */
const WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Agents that may be waiting on the person. A permission prompt blocks an agent whoever started it;
 * otherwise only top-level agents count, since a sub-agent's questions go to the agent that started it.
 * Agents come back closed after a daemon restart, and a question asked before it is still open.
 */
function isCandidate(agent: PluginAgentSnapshot): boolean {
  if (agent.background) return false;
  if (agent.attentionReason === "permission") return true;
  if (agent.parentAgent !== null) return false;
  if (agent.status !== "idle" && agent.status !== "closed" && agent.status !== "error") return false;
  return Date.now() - Date.parse(agent.updatedAt) < WINDOW_MS;
}

type TimelineEntries = Awaited<ReturnType<ReturnType<PluginPaseoApi["agents"]["ref"]>["timeline"]["refetch"]>>["entries"];

/** The agent's last message, unless the person has spoken since. */
function lastAgentMessage(entries: TimelineEntries): string | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const { item } = entries[i];
    if (item.type === "user_message") return null;
    if (item.type === "assistant_message" && item.text.trim()) return item.text;
  }
  return null;
}

function lastError(entries: TimelineEntries): string | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const { item } = entries[i];
    if (item.type === "error" && item.message.trim()) return item.message;
  }
  return null;
}

interface AgentState {
  readonly status: PluginAgentSnapshot["status"];
  readonly attentionReason: PluginAgentSnapshot["attentionReason"];
  readonly updatedAt: string;
  readonly subAgent: boolean;
}

async function probe(paseo: PluginPaseoApi, reference: AgentRef, state: AgentState): Promise<Need | null> {
  const handle = paseo.agents.ref(reference);
  const page = await handle.timeline.refetch({ direction: "tail", limit: TAIL_ITEMS, projection: "projected" });
  const request = handle.pendingPermissions?.[0];
  if (request || state.attentionReason === "permission") {
    // A tool's name says little: "Bash" only means something with the command it wants to run.
    const target = request?.input?.command ?? request?.input?.file_path;
    const detail = typeof target === "string" && target ? target : (request?.title ?? request?.description ?? request?.name ?? null);
    return { kind: "permission", detail, print: `permission:${request?.id ?? state.updatedAt}` };
  }
  if (state.subAgent) return null;
  if (state.status === "error" || state.attentionReason === "error") {
    const error = handle.lastError ?? lastError(page.entries);
    return { kind: "failed", detail: error, print: `failed:${error ? fingerprint(error) : state.updatedAt}` };
  }
  const message = lastAgentMessage(page.entries);
  if (!message) return null;
  const verdict = ruleVerdict(message);
  if (verdict === "none") return null;
  return { kind: verdict, detail: excerpt(message), print: fingerprint(message) };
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
  const id = `${reference.key}|${state.updatedAt}|${state.status}|${state.attentionReason}`;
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
  permission: "needsYou.kind.permission",
  question: "needsYou.kind.question",
  action: "needsYou.kind.action",
  offer: "needsYou.kind.offer",
  failed: "needsYou.kind.failed",
};

function kindColor(kind: NeedKind, theme: PluginTheme): string {
  if (kind === "permission") return theme.colors.statusWarning;
  if (kind === "failed") return theme.colors.statusDanger;
  if (kind === "offer") return theme.colors.foregroundMuted;
  return theme.colors.accent;
}

const NeedsYouRow = memo(function NeedsYouRow({
  reference,
  hidden,
  dismissedPrint,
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
    status: item.status,
    attentionReason: item.attentionReason,
    updatedAt: item.updatedAt,
    subAgent: item.parentAgent !== null,
  }));
  const [need, setNeed] = useState<Need | null>(null);
  const [hovered, setHovered] = useState(false);
  const status = agent?.status;
  const attentionReason = agent?.attentionReason ?? null;
  const updatedAt = agent?.updatedAt;
  const subAgent = agent?.subAgent ?? false;
  useEffect(() => {
    if (!status || !updatedAt) return;
    let live = true;
    probeOnce(paseo, reference, { status, attentionReason, updatedAt, subAgent }).then(
      (found) => live && setNeed(found),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [paseo, reference, status, attentionReason, updatedAt, subAgent]);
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
        paddingRight: 12,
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

/**
 * Agents on every connected host that wait on the person: a permission prompt, a failed turn, or a last
 * message that asks something. The heading shows only while something is listed.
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
  const allCandidates = useAgents({ where: isCandidate, orderBy: ["updatedAt", "desc"] });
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
  const onOpen = useCallback((reference: AgentRef) => navigation.openAgent(reference), [navigation]);
  const count = candidates.filter((reference) => listed.has(reference.key)).length;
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
            paddingRight: 8 + 28 + 2,
            paddingTop: 8,
            paddingBottom: 4,
          }}
        >
          <HeadingChevron collapsed={collapsed} visible={headingHovered} theme={theme} size={metrics.primaryFontSize} />
          <Icon name="Inbox" color={theme.colors.statusWarning} size={metrics.primaryFontSize} />
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              minWidth: 0,
              color: theme.colors.foregroundMuted,
              fontSize: metrics.primaryFontSize,
              lineHeight: metrics.primaryLineHeight,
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
