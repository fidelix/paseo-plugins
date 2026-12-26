import { AgentOrigin } from "./agent-origin";
import { HAS_HOVER } from "./web";
import type { PluginAgentSnapshot, PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import {
  type AgentRef,
  type PluginSidebarViewProps,
  useAgent,
  useAgents,
  usePaseo,
  useSettings,
} from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import {
  type ComponentProps,
  createContext,
  memo,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { Pressable, Text, View } from "react-native";
import { type DensityMetrics, densityMetrics } from "../shared/display-settings";
import { type ForestUrgency, moreUrgent } from "../shared/forest";
import { remoteWorkspaceParent } from "../shared/forest-engine";
import { readFdxAgentWrapUp } from "../shared/metadata-keys";
import { EMPTY_TREE, type TreeKind, setExpanded, treeSettings } from "../shared/tree";
import { useDisplaySettings } from "./display-settings";
import { rowHoverColor, useHoverState } from "./hover";
import { useT } from "./i18n";
import { IndicatorContext } from "./indicator-context";
import { pendingGrillId, sidebarIndicator } from "./workspace-status";
import { LineageRailsContinuation } from "./lineage-guides";
import { formatRelativeTime, useMinuteNow } from "./snapshot-fields";
import { StatusIndicator } from "./status-indicator";
import { DisclosureButton, TREE_STEP, WorkspaceRow, workspaceRowPadding } from "./workspace-row";

export interface LocalAgentSummary {
  /** Total live non-background agents living directly inside this workspace (strictly local). */
  readonly count: number;
  /** Most urgent status across live local agents in this workspace. */
  readonly urgent: ForestUrgency;
  /** True when at least one live local agent in this workspace is currently running or initializing. */
  readonly hasRunningAgent: boolean;
  /** Live local agents in this workspace that have a parentAgent (can be detached). */
  readonly attachedSubAgents: readonly AgentRef[];
  readonly remoteParentKey: string | null;
  /** True when at least one local agent has `fdx.wrapUp.status === "ready"`. */
  readonly hasWrapUpReady: boolean;
}

export const EMPTY_LOCAL_AGENT_SUMMARY: LocalAgentSummary = {
  count: 0,
  urgent: "idle",
  hasRunningAgent: false,
  attachedSubAgents: [],
  remoteParentKey: null,
  hasWrapUpReady: false,
};

interface Tree {
  /** Whether the local agent drawer is enabled in Display Preferences. */
  readonly showAgents: boolean;
  /** Whether workspaces with >1 live local agent auto-expand unless explicitly collapsed. */
  readonly autoExpandMultiAgent: boolean;
  /** Root local agents per workspace key (strictly local — never agents from child workspaces). */
  readonly roots: ReadonlyMap<string, readonly AgentRef[]>;
  /** Same-workspace sub-agents by parent agent key (strictly local to the same workspace). */
  readonly localChildren: ReadonlyMap<string, readonly AgentRef[]>;
  /** Per-workspace live local agent summary (count, urgency, attached subagents, wrapUp ready). */
  readonly summaryByWorkspace: ReadonlyMap<string, LocalAgentSummary>;
  isWorkspaceExpanded(workspaceKey: string, localCount: number): boolean;
  isAgentExpanded(agentKey: string): boolean;
  toggle(kind: TreeKind, key: string, currentExpanded: boolean): void;
  /** Ensures a workspace's local agent drawer is expanded. */
  expandWorkspace(workspaceKey: string): void;
  openAgent(reference: AgentRef): void;
}

const ActiveAgentContext = createContext<string | null>(null);
const TreeContext = createContext<Tree | null>(null);
const NO_AGENTS: readonly AgentRef[] = [];

/** Background agents are helpers Paseo hides from tabs and lists; the drawer hides them too. */
const listed = (agent: PluginAgentSnapshot) => !agent.background;
const byWorkspace = (agent: PluginAgentSnapshot) => agent.workspace.key;
const byParent = (agent: PluginAgentSnapshot) => agent.parentAgent?.key ?? [];
const byUrgency = (agent: PluginAgentSnapshot) => agentUrgency(agent);
const hasPendingGrill = (agent: PluginAgentSnapshot) => pendingGrillId(agent) !== null;
const byRunningWorkspace = (agent: PluginAgentSnapshot) =>
  agent.status === "running" || agent.status === "initializing" ? agent.workspace.key : [];
const byWrapUpReadyWorkspace = (agent: PluginAgentSnapshot) =>
  readFdxAgentWrapUp(agent.metadata)?.status === "ready" ? agent.workspace.key : [];

function agentUrgency(agent: PluginAgentSnapshot): ForestUrgency {
  if (agent.attentionReason === "permission" || hasPendingGrill(agent)) return "needs_input";
  if (agent.status === "error" || agent.attentionReason === "error") return "failed";
  if (agent.status === "running" || agent.status === "initializing") return "running";
  if (agent.requiresAttention) return "attention";
  return "idle";
}

function agentIndicator(agent: PluginAgentSnapshot): WorkspaceIndicator {
  const u = agentUrgency(agent);
  return u === "idle" ? (agent.backgroundWork?.count > 0 ? "waiting" : "done") : u;
}

function useExpansion() {
  const state = useSettings(treeSettings);
  const values = state.status === "ready" ? state.values : EMPTY_TREE;
  /** Applied immediately and kept until storage confirms, so clicks feel instant. */
  const [pending, setPending] = useState<Partial<Record<TreeKind, Record<string, boolean>>>>({});

  const isWorkspaceExpanded = useCallback(
    (workspaceKey: string, localCount: number, autoExpandMultiAgent: boolean) => {
      const override = pending.workspaces?.[workspaceKey];
      if (override !== undefined) return override;
      if (values.workspaces[workspaceKey] !== undefined) return true;
      if (autoExpandMultiAgent && localCount > 1 && values.collapsedWorkspaces[workspaceKey] === undefined) {
        return true;
      }
      return false;
    },
    [pending, values],
  );

  const isAgentExpanded = useCallback(
    (agentKey: string) => pending.agents?.[agentKey] ?? values.collapsedAgents[agentKey] === undefined,
    [pending, values],
  );

  const toggle = useCallback(
    (kind: TreeKind, key: string, currentExpanded: boolean) => {
      if (state.status !== "ready") return;
      const next = !currentExpanded;
      setPending((current) => ({ ...current, [kind]: { ...current[kind], [key]: next } }));
      void state.save(setExpanded(state.values, kind, key, next, Date.now()), state.revision).finally(() =>
        setPending((current) => {
          const forKind = { ...current[kind] };
          delete forKind[key];
          return { ...current, [kind]: forKind };
        }),
      );
    },
    [state],
  );

  const expandWorkspace = useCallback(
    (workspaceKey: string) => {
      if (state.status !== "ready") return;
      if (state.values.workspaces[workspaceKey] !== undefined && state.values.collapsedWorkspaces[workspaceKey] === undefined) {
        return;
      }
      setPending((current) => ({ ...current, workspaces: { ...current.workspaces, [workspaceKey]: true } }));
      void state.save(setExpanded(state.values, "workspaces", workspaceKey, true, Date.now()), state.revision).finally(() =>
        setPending((current) => {
          const forKind = { ...current.workspaces };
          delete forKind[workspaceKey];
          return { ...current, workspaces: forKind };
        }),
      );
    },
    [state],
  );

  return { isWorkspaceExpanded, isAgentExpanded, toggle, expandWorkspace };
}

/**
 * Loads live non-background agents once for the sidebar, strictly scoped to each workspace:
 * - Never duplicates agents living in child workspaces under their parent workspace.
 * - Tracks per-workspace `localAgentCount`, `localAgentUrgent`, attached subagents (for `Detach`),
 *   and `hasWrapUpReady` (`agent.metadata["fdx.wrapUp"].status === "ready"`).
 */
export function AgentTreeProvider({
  active,
  navigation,
  children,
}: Pick<PluginSidebarViewProps, "active" | "navigation"> & { children: ReactNode }) {
  const { state } = useDisplaySettings();
  const showAgents = state.status === "ready" ? state.values.showAgents : true;
  const autoExpandMultiAgent = state.status === "ready" ? state.values.autoExpandMultiAgent : false;

  // Always index local agents (even when `showAgents` is off) so `buildProjectForest` gets accurate
  // `localAgentCount`, `localAgentUrgent`, and safe-archive subagent detach counts.
  const workspaceGroups = useAgents({ where: listed, orderBy: ["createdAt", "asc"], groupBy: byWorkspace });
  const parentGroups = useAgents({ where: listed, orderBy: ["createdAt", "asc"], groupBy: byParent });
  const grillGroups = useAgents({ where: hasPendingGrill, groupBy: byWorkspace });
  const indicator = useMemo(() => sidebarIndicator(new Set(grillGroups.map((group) => String(group.key)))), [grillGroups]);
  const urgencyGroups = useAgents({ where: listed, groupBy: byUrgency });
  const runningGroups = useAgents({ where: listed, groupBy: byRunningWorkspace });
  const wrapUpReadyGroups = useAgents({ where: listed, groupBy: byWrapUpReadyWorkspace });

  const { isWorkspaceExpanded, isAgentExpanded, toggle, expandWorkspace } = useExpansion();

  const structure = useMemo(() => {
    const workspaceOf = new Map<string, { key: string; hostId: string }>();
    for (const group of workspaceGroups) {
      const workspaceKey = String(group.key);
      for (const agent of group.items) workspaceOf.set(agent.key, { key: workspaceKey, hostId: agent.hostId });
    }

    const urgencyOf = new Map<string, ForestUrgency>();
    for (const group of urgencyGroups) {
      const urgency = group.key as ForestUrgency;
      for (const agent of group.items) urgencyOf.set(agent.key, urgency);
    }

    const runningWorkspaces = new Set<string>(
      runningGroups.map((group) => String(group.key)),
    );
    const wrapUpReadyWorkspaces = new Set<string>(
      wrapUpReadyGroups.map((group) => String(group.key)),
    );

    const parentOf = new Map<string, string>();
    const localChildren = new Map<string, AgentRef[]>();
    for (const group of parentGroups) {
      const parentKey = String(group.key);
      const parentWorkspace = workspaceOf.get(parentKey);
      for (const child of group.items) {
        parentOf.set(child.key, parentKey);
        // Strictly local: only nest child under parent agent when BOTH live in the SAME workspace.
        if (parentWorkspace && workspaceOf.get(child.key)?.key === parentWorkspace.key && child.key !== parentKey) {
          let list = localChildren.get(parentKey);
          if (!list) {
            list = [];
            localChildren.set(parentKey, list);
          }
          list.push(child);
        }
      }
    }

    const roots = new Map<string, readonly AgentRef[]>();
    const summaryByWorkspace = new Map<string, LocalAgentSummary>();

    for (const group of workspaceGroups) {
      const workspaceKey = String(group.key);
      const localRoots: AgentRef[] = [];
      const attachedSubAgents: AgentRef[] = [];
      let urgent: ForestUrgency = "idle";

      for (const agent of group.items) {
        const parentKey = parentOf.get(agent.key);
        if (parentKey !== undefined) attachedSubAgents.push(agent);
        // Root inside this workspace if no parent OR parent runs in another workspace.
        if (parentKey === undefined || workspaceOf.get(parentKey)?.key !== workspaceKey) {
          localRoots.push(agent);
        }
        const agentU = urgencyOf.get(agent.key) ?? "idle";
        urgent = moreUrgent(urgent, agentU);
      }

      roots.set(workspaceKey, localRoots);
      summaryByWorkspace.set(workspaceKey, {
        count: group.items.length,
        urgent,
        hasRunningAgent: runningWorkspaces.has(workspaceKey),
        attachedSubAgents,
        remoteParentKey: remoteWorkspaceParent(localRoots, parentOf, workspaceOf),
        hasWrapUpReady: wrapUpReadyWorkspaces.has(workspaceKey),
      });
    }

    return { roots, localChildren, summaryByWorkspace };
  }, [workspaceGroups, parentGroups, urgencyGroups, runningGroups, wrapUpReadyGroups]);

  const openAgent = useCallback((reference: AgentRef) => navigation.openAgent(reference), [navigation]);

  const isWorkspaceExpandedBound = useCallback(
    (workspaceKey: string, localCount: number) =>
      isWorkspaceExpanded(workspaceKey, localCount, autoExpandMultiAgent),
    [isWorkspaceExpanded, autoExpandMultiAgent],
  );

  const tree = useMemo<Tree>(
    () => ({
      showAgents,
      autoExpandMultiAgent,
      ...structure,
      isWorkspaceExpanded: isWorkspaceExpandedBound,
      isAgentExpanded,
      toggle,
      expandWorkspace,
      openAgent,
    }),
    [showAgents, autoExpandMultiAgent, structure, isWorkspaceExpandedBound, isAgentExpanded, toggle, expandWorkspace, openAgent],
  );

  return (
    <TreeContext.Provider value={tree}>
      <ActiveAgentContext.Provider value={active.agent?.key ?? null}>
        <IndicatorContext.Provider value={indicator}>{children}</IndicatorContext.Provider>
      </ActiveAgentContext.Provider>
    </TreeContext.Provider>
  );
}

/** Returns a callback that expands a workspace's local agent drawer when it has >1 live local agent. */
export function useExpandWorkspaceAgents(): (workspaceKey: string) => void {
  const tree = useContext(TreeContext);
  return useCallback(
    (workspaceKey: string) => {
      if (!tree || !tree.showAgents) return;
      const summary = tree.summaryByWorkspace.get(workspaceKey);
      if (summary && summary.count > 1) {
        tree.expandWorkspace(workspaceKey);
      }
    },
    [tree],
  );
}

/** Returns live per-workspace local agent summaries for `buildProjectForest` and workspace menus. */
export function useLocalAgentSummaries(): ReadonlyMap<string, LocalAgentSummary> {
  const tree = useContext(TreeContext);
  return tree?.summaryByWorkspace ?? EMPTY_SUMMARIES;
}

const EMPTY_SUMMARIES: ReadonlyMap<string, LocalAgentSummary> = new Map();

/** Returns the live local agent summary for one workspace key. */
export function useLocalAgentSummary(workspaceKey: string | null): LocalAgentSummary {
  const summaries = useLocalAgentSummaries();
  return (workspaceKey ? summaries.get(workspaceKey) : undefined) ?? EMPTY_LOCAL_AGENT_SUMMARY;
}

/**
 * A workspace row with its strictly local agent drawer:
 * - Single-agent workspaces with no local subagents render cleanly with zero drawer chrome.
 * - Workspaces with >1 live local agent reveal the leading chevron on hover (shared with
 *   child workspaces when both exist) and support optional `autoExpandMultiAgent`.
 * - Every local agent row shows ONLY status dot + title + relative time + `Detach` (for subagents).
 */
export function TreeWorkspaceRow(props: ComponentProps<typeof WorkspaceRow>) {
  const tree = useContext(TreeContext);
  const key = props.reference.key;
  const summary = tree?.summaryByWorkspace.get(key) ?? EMPTY_LOCAL_AGENT_SUMMARY;
  const roots = tree?.roots.get(key) ?? NO_AGENTS;
  const hasDrawer = Boolean(tree && tree.showAgents && summary.count > 1);
  // If there is a single local root agent that spawned same-workspace subagents, show all local
  // agents starting from the root(s) so both the main agent and trapped `[Handoff]` subagents
  // are immediately visible and clickable.
  const displayedRoots = roots;
  const metrics = useMemo(() => densityMetrics(props.settings, props.theme.fontSize?.base), [props.settings, props.theme.fontSize?.base]);

  if (!hasDrawer || !tree) {
    return <WorkspaceRow {...props} />;
  }

  const expanded = tree.isWorkspaceExpanded(key, summary.count);
  const toggleDrawer = () => tree.toggle("workspaces", key, expanded);
  const padding = workspaceRowPadding(props, metrics);
  const baseIndent = props.indent ?? metrics.rowIndent;
  const depth = props.depth ?? 0;

  return (
    <View>
      <WorkspaceRow
        {...props}
        disclosure={{
          expanded,
          onToggle: toggleDrawer,
          labels: { expand: "tree.expandAgents", collapse: "tree.collapseAgents" },
        }}
      />
      {expanded ? (
        <View>
          {displayedRoots.map((agent) => (
            <AgentRow
              key={agent.key}
              reference={agent}
              paddingLeft={padding + TREE_STEP}
              ancestors={EMPTY_PATH}
              theme={props.theme}
              metrics={metrics}
            />
          ))}
          {props.forestNode ? (
            <LineageRailsContinuation
              guides={props.forestNode.guides}
              depth={depth}
              baseIndent={baseIndent}
              theme={props.theme}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const EMPTY_PATH: ReadonlySet<string> = new Set();

/** Vertical padding of a local agent row: tighter than a workspace row. */
const AGENT_ROW_PADDING = 3;


/**
 * One strictly local agent row:
 * - Status dot (amber for `needs_input`; clicking opens the conversation — NO inline Approve/Deny)
 * - No provider logos/icons
 * - Title + relative time
 * - Direct `Detach` button (`paseo.agents.ref(id).detach()`) on local subagents (`parentAgent !== null`)
 */
const AgentRow = memo(function AgentRow({
  reference,
  paddingLeft,
  ancestors,
  theme,
  metrics,
}: {
  reference: AgentRef;
  paddingLeft: number;
  /** Agent keys above this row, preventing cycle recursion. */
  ancestors: ReadonlySet<string>;
  theme: PluginTheme;
  metrics: DensityMetrics;
}) {
  const t = useT();
  const paseo = usePaseo();
  const toast = useToast();
  const tree = useContext(TreeContext);
  const now = useMinuteNow();
  const hover = useHoverState();
  const hovered = hover.hovered;
  const [detaching, setDetaching] = useState(false);
  const active = useContext(ActiveAgentContext) === reference.key;

  const agent = useAgent(reference, (item) => ({
    title: item.title,
    parent: item.parentAgent,
    indicator: agentIndicator(item),
    lastActivityAt: item.lastActivityAt,
    workspaceKey: item.workspace.key,
    tasks: item.backgroundWork?.count ?? 0,
  }));

  const path = useMemo(() => new Set([...ancestors, reference.key]), [ancestors, reference.key]);
  if (!tree || !agent) return null;

  const subAgents = (tree.localChildren.get(reference.key) ?? NO_AGENTS).filter(
    (child) => !path.has(child.key),
  );
  const expanded = subAgents.length > 0 && tree.isAgentExpanded(reference.key);
  const title = agent.title?.trim() || t("tree.untitled");
  const lastActivity = formatRelativeTime(agent.lastActivityAt, now, t);

  const showDetach = !!agent.parent && (!HAS_HOVER || hovered);

  const handleDetach = (event: unknown) => {
    (event as { stopPropagation?: () => void }).stopPropagation?.();
    if (detaching) return;
    setDetaching(true);
    void paseo.agents
      .ref(reference)
      .detach()
      .then(
        () => {
          toast.show(t("tree.detachedAgent", { name: title }), { variant: "success" });
        },
        (error: unknown) => {
          toast.show(
            t("tree.detachAgentFailed", {
              error: error instanceof Error ? error.message : String(error),
            }),
            { variant: "error" },
          );
        },
      )
      .finally(() => setDetaching(false));
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("tree.openAgent", { name: title })}
        onPress={() => tree.openAgent(reference)}
        onHoverIn={hover.enter}
        onHoverOut={hover.leave}
        style={{
          paddingVertical: AGENT_ROW_PADDING,
          paddingLeft,
          paddingRight: 8,
          justifyContent: "center",
          backgroundColor: active
            ? theme.colors.surface2
            : hovered
              ? rowHoverColor(theme)
              : "transparent",
        }}
      >
        {subAgents.length > 0 ? (
          <DisclosureButton
            disclosure={{
              expanded,
              onToggle: () => tree.toggle("agents", reference.key, expanded),
              labels: { expand: "tree.expandSubAgents", collapse: "tree.collapseSubAgents" },
            }}
            name={title}
            left={paddingLeft}
            top={AGENT_ROW_PADDING}
            height={metrics.primaryLineHeight}
            rowHovered={hovered}
            hover={hover}
            theme={theme}
          />
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View style={{ opacity: subAgents.length > 0 && HAS_HOVER && hovered ? 0 : 1 }}>
            <StatusIndicator
              indicator={agent.indicator}
              kind="directory"
              theme={theme}
              height={metrics.primaryLineHeight}
            />
          </View>
          <Icon
            name="MessageSquare"
            size={11}
            color={theme.colors.foregroundMuted}
          />
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              minWidth: 0,
              color: hovered || active ? theme.colors.foreground : theme.colors.foregroundMuted,
              fontSize: metrics.secondaryFontSize,
              lineHeight: metrics.primaryLineHeight,
            }}
          >
            {title}
          </Text>
          {agent.parent ? <AgentOrigin parent={agent.parent} workspaceKey={agent.workspaceKey}
            hostId={reference.hostId} theme={theme} reveal={hovered || !HAS_HOVER} /> : null}
          {agent.tasks > 0 ? (
            <Text accessibilityLabel={t("card.tasks")} style={{ color: theme.colors.foregroundMuted, fontSize: metrics.secondaryFontSize }}>
              {agent.tasks} ⧖
            </Text>
          ) : null}
          {showDetach ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("tree.detachAgent", { name: title })}
              disabled={detaching}
              onPress={handleDetach}
              onHoverIn={hover.enter}
              onHoverOut={hover.leave}
              hitSlop={4}
              style={({ pressed, hovered: btnHovered }: { pressed: boolean; hovered?: boolean }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 3,
                paddingHorizontal: 5,
                paddingVertical: 1,
                borderRadius: 4,
                backgroundColor: pressed || btnHovered ? theme.colors.border : theme.colors.surface1,
                opacity: detaching ? 0.5 : 1,
                flexShrink: 0,
              })}
            >
              <Icon name="Unlink2" size={11} color={theme.colors.foregroundMuted} />
              <Text
                style={{
                  color: theme.colors.foregroundMuted,
                  fontSize: Math.max(10, metrics.secondaryFontSize - 1),
                  lineHeight: metrics.secondaryLineHeight - 1,
                }}
              >
                Detach
              </Text>
            </Pressable>
          ) : lastActivity ? (
            <Text
              style={{
                flexShrink: 0,
                color: theme.colors.foregroundMuted,
                fontSize: metrics.secondaryFontSize,
                lineHeight: metrics.primaryLineHeight,
              }}
            >
              {lastActivity}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {expanded
        ? subAgents.map((child) => (
            <AgentRow
              key={child.key}
              reference={child}
              paddingLeft={paddingLeft + TREE_STEP}
              ancestors={path}
              theme={theme}
              metrics={metrics}
            />
          ))
        : null}
    </>
  );
});
