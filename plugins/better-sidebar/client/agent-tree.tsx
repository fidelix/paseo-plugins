import type { PluginAgentSnapshot, PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import {
  type AgentRef,
  type PluginSidebarViewProps,
  useAgent,
  useAgents,
  useSettings,
} from "@getpaseo/plugin/client";
import { type ComponentProps, createContext, memo, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { type DensityMetrics, densityMetrics } from "../shared/display-settings";
import { EMPTY_TREE, type TreeKind, setExpanded, treeSettings } from "../shared/tree";
import { useDisplaySettings } from "./display-settings";
import { rowHoverColor, useHoverState } from "./hover";
import { useT } from "./i18n";
import { formatRelativeTime, useMinuteNow } from "./snapshot-fields";
import { StatusIndicator } from "./status-indicator";
import { DisclosureButton, TITLE_DIM, TREE_STEP, WorkspaceRow, workspaceRowPadding } from "./workspace-row";

interface Tree {
  /** Agents listed under a workspace: its top-level agents, and agents whose parent runs in another workspace. */
  readonly roots: ReadonlyMap<string, readonly AgentRef[]>;
  /** Sub-agents by parent agent key, wherever they run. */
  readonly children: ReadonlyMap<string, readonly AgentRef[]>;
  isExpanded(kind: TreeKind, key: string): boolean;
  toggle(kind: TreeKind, key: string): void;
  openAgent(reference: AgentRef): void;
  readonly activeAgentKey: string | null;
}

const TreeContext = createContext<Tree | null>(null);
const NO_AGENTS: readonly AgentRef[] = [];

/** Background agents are helpers Paseo hides from tabs and lists; the tree hides them too. */
const listed = (agent: PluginAgentSnapshot) => !agent.background;
const none = () => false;
const byWorkspace = (agent: PluginAgentSnapshot) => agent.workspace.key;
const byParent = (agent: PluginAgentSnapshot) => agent.parentAgent?.key ?? [];

function useExpansion() {
  const state = useSettings(treeSettings);
  const values = state.status === "ready" ? state.values : EMPTY_TREE;
  /** Applied at once and kept until the save lands, so a press never waits on storage. */
  const [pending, setPending] = useState<Partial<Record<TreeKind, Record<string, boolean>>>>({});
  const isExpanded = useCallback(
    (kind: TreeKind, key: string) => pending[kind]?.[key] ?? values[kind][key] !== undefined,
    [pending, values],
  );
  const toggle = useCallback(
    (kind: TreeKind, key: string) => {
      if (state.status !== "ready") return;
      const next = !isExpanded(kind, key);
      setPending((current) => ({ ...current, [kind]: { ...current[kind], [key]: next } }));
      void state.save(setExpanded(state.values, kind, key, next, Date.now()), state.revision).finally(() =>
        setPending((current) => {
          const forKind = { ...current[kind] };
          delete forKind[key];
          return { ...current, [kind]: forKind };
        }),
      );
    },
    [state, isExpanded],
  );
  return { isExpanded, toggle };
}

/**
 * Loads the agent tree once for the whole view: agents grouped by workspace and by parent agent. A sub-agent
 * running in another workspace shows under its parent agent and also at the top of its own workspace.
 */
export function AgentTreeProvider({
  active,
  navigation,
  children,
}: Pick<PluginSidebarViewProps, "active" | "navigation"> & { children: ReactNode }) {
  const { state } = useDisplaySettings();
  const enabled = state.status === "ready" ? state.values.showAgents : false;
  const where = enabled ? listed : none;
  const workspaceGroups = useAgents({ where, orderBy: ["createdAt", "asc"], groupBy: byWorkspace });
  const parentGroups = useAgents({ where, orderBy: ["createdAt", "asc"], groupBy: byParent });
  const { isExpanded, toggle } = useExpansion();
  const structure = useMemo(() => {
    const workspaceKeyOf = new Map<string, string>();
    const parentOf = new Map<string, string>();
    const children = new Map<string, readonly AgentRef[]>();
    for (const group of parentGroups) {
      children.set(String(group.key), group.items);
      for (const child of group.items) parentOf.set(child.key, String(group.key));
    }
    const roots = new Map<string, readonly AgentRef[]>();
    for (const group of workspaceGroups) {
      for (const agent of group.items) workspaceKeyOf.set(agent.key, String(group.key));
    }
    for (const group of workspaceGroups) {
      const workspaceKey = String(group.key);
      roots.set(
        workspaceKey,
        group.items.filter((agent) => {
          const parent = parentOf.get(agent.key);
          return parent === undefined || workspaceKeyOf.get(parent) !== workspaceKey;
        }),
      );
    }
    return { roots, children };
  }, [workspaceGroups, parentGroups]);
  const openAgent = useCallback((reference: AgentRef) => navigation.openAgent(reference), [navigation]);
  const tree = useMemo<Tree | null>(
    () =>
      enabled
        ? { ...structure, isExpanded, toggle, openAgent, activeAgentKey: active.agent?.key ?? null }
        : null,
    [enabled, structure, isExpanded, toggle, openAgent, active.agent?.key],
  );
  return <TreeContext.Provider value={tree}>{children}</TreeContext.Provider>;
}

/** A workspace row that expands to its agents when Show agents is on; a plain row otherwise. */
export function TreeWorkspaceRow(props: ComponentProps<typeof WorkspaceRow>) {
  const tree = useContext(TreeContext);
  const key = props.reference.key;
  const roots = tree?.roots.get(key) ?? NO_AGENTS;
  // A lone agent is the workspace itself: the row lists its sub-agents, and has no tree without them.
  const lone = roots.length === 1 ? roots[0] : null;
  const agents = lone ? (tree?.children.get(lone.key) ?? NO_AGENTS).filter((child) => child.key !== lone.key) : roots;
  const ancestors = useMemo(() => (lone ? new Set([lone.key]) : EMPTY_PATH), [lone]);
  const metrics = useMemo(() => densityMetrics(props.settings), [props.settings]);
  if (!tree || agents.length === 0) return <WorkspaceRow {...props} />;
  const expanded = tree.isExpanded("workspaces", key);
  const padding = workspaceRowPadding(props, metrics);
  return (
    <View>
      <WorkspaceRow
        {...props}
        disclosure={{
          expanded,
          onToggle: () => tree.toggle("workspaces", key),
          labels: lone
            ? { expand: "tree.expandSubAgents", collapse: "tree.collapseSubAgents" }
            : { expand: "tree.expandAgents", collapse: "tree.collapseAgents" },
        }}
      />
      {expanded
        ? agents.map((agent) => (
            <AgentRow
              key={agent.key}
              reference={agent}
              paddingLeft={padding + TREE_STEP}
              ancestors={ancestors}
              theme={props.theme}
              metrics={metrics}
            />
          ))
        : null}
    </View>
  );
}

const EMPTY_PATH: ReadonlySet<string> = new Set();

function agentIndicator(agent: {
  status: PluginAgentSnapshot["status"];
  attentionReason: PluginAgentSnapshot["attentionReason"];
  requiresAttention: boolean;
}): WorkspaceIndicator {
  if (agent.attentionReason === "permission") return "needs_input";
  if (agent.status === "error" || agent.attentionReason === "error") return "failed";
  if (agent.status === "running" || agent.status === "initializing") return "running";
  if (agent.requiresAttention) return "attention";
  return "done";
}

/** Vertical padding of an agent row: tighter than a workspace row, which it hangs under. */
const AGENT_ROW_PADDING = 3;

/** One agent: status, title, last activity, and its sub-agents when expanded. Pressing it opens the agent. */
const AgentRow = memo(function AgentRow({
  reference,
  paddingLeft,
  ancestors,
  theme,
  metrics,
}: {
  reference: AgentRef;
  paddingLeft: number;
  /** Agent keys above this row, so a parent loop cannot recurse forever. */
  ancestors: ReadonlySet<string>;
  theme: PluginTheme;
  metrics: DensityMetrics;
}) {
  const t = useT();
  const tree = useContext(TreeContext);
  const now = useMinuteNow();
  const hover = useHoverState();
  const hovered = hover.hovered;
  const agent = useAgent(reference, (item) => ({
    title: item.title,
    status: item.status,
    attentionReason: item.attentionReason,
    requiresAttention: item.requiresAttention,
    lastActivityAt: item.lastActivityAt,
  }));
  const path = useMemo(() => new Set([...ancestors, reference.key]), [ancestors, reference.key]);
  if (!tree || !agent) return null;
  const subAgents = (tree.children.get(reference.key) ?? NO_AGENTS).filter((child) => !path.has(child.key));
  const expanded = subAgents.length > 0 && tree.isExpanded("agents", reference.key);
  const title = agent.title?.trim() || t("tree.untitled");
  const lastActivity = formatRelativeTime(agent.lastActivityAt, now, t);
  const active = tree.activeAgentKey === reference.key;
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
          paddingRight: 12,
          justifyContent: "center",
          backgroundColor: active ? theme.colors.surface2 : hovered ? rowHoverColor(theme) : "transparent",
        }}
      >
        {subAgents.length > 0 ? (
          <DisclosureButton
            disclosure={{
              expanded,
              onToggle: () => tree.toggle("agents", reference.key),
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
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ opacity: subAgents.length > 0 && Platform.OS === "web" && hovered ? 0 : 1 }}>
            <StatusIndicator indicator={agentIndicator(agent)} kind="directory" theme={theme} height={metrics.primaryLineHeight} />
          </View>
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              minWidth: 0,
              color: theme.colors.foreground,
              fontSize: metrics.secondaryFontSize + 1,
              lineHeight: metrics.primaryLineHeight,
              opacity: hovered || active ? 1 : TITLE_DIM,
            }}
          >
            {title}
          </Text>
          {lastActivity ? (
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
