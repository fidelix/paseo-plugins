import type { PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import type { WorkspaceRef } from "@getpaseo/plugin/client";
import { usePaseo, useWorkspace, useWorkspaces } from "@getpaseo/plugin/client";
import { Icon, TextInput, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { MaxHierarchyDepth } from "../shared/forest";
import { canReparentWorkspace, planArchiveWithDescendants } from "../shared/forest-engine";
import { EMPTY_FDX_METADATA } from "../shared/metadata-keys";
import { useLocalAgentSummaries } from "./agent-tree";
import { type Anchor, Dropdown } from "./dropdown";
import { useWorkspaceActions } from "./extension-api";
import { Button } from "./group-editor";
import {
  archiveWorkspacePromoteChildren,
  archiveWorkspaceWithDescendants,
  detachLocalSubAgents,
  isWorkspaceNodeRunning,
  setWorkspaceParentMetadata,
} from "./hierarchy-actions";
import { useT } from "./i18n";
import { canMarkRead, canMarkUnread, markRead, markUnread, readStateAvailable } from "./read-state";
import {
  type SidebarForestNode,
  type SidebarProjectForest,
  buildExtensionContext,
} from "./use-project-forest";

export type WorkspaceMenuPage = "menu" | "rename" | "labels" | "set-parent" | "archive";

interface MenuTarget {
  title: string;
  name: string;
  directory: string;
  branch: string | null;
  hostId: string;
  pinned: boolean;
  labels: readonly string[];
  indicator: PluginWorkspaceSnapshot["indicator"];
}

function selectTarget(workspace: PluginWorkspaceSnapshot): MenuTarget {
  return {
    title: workspace.title ?? workspace.name,
    name: workspace.name,
    directory: workspace.directory,
    branch: workspace.branch,
    hostId: workspace.hostId,
    pinned: workspace.pinnedAt !== null,
    labels: workspace.labels,
    indicator: workspace.indicator,
  };
}

function sameTarget(left: MenuTarget | null, right: MenuTarget | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.title === right.title &&
    left.name === right.name &&
    left.directory === right.directory &&
    left.branch === right.branch &&
    left.hostId === right.hostId &&
    left.pinned === right.pinned &&
    left.indicator === right.indicator &&
    left.labels.join("\n") === right.labels.join("\n")
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const byLabel = (workspace: PluginWorkspaceSnapshot) => workspace.labels;

const EMPTY_EXTENSION_CTX = {
  workspaceKey: "",
  workspaceId: "",
  hostId: "",
  projectKey: "",
  projectName: "",
  title: "",
  branch: null,
  pinned: false,
  metadata: {},
  fdx: EMPTY_FDX_METADATA,
  depth: 0,
  parentWorkspaceKey: null,
  descendantCount: 0,
  localAgentCount: 0,
};

export function MenuItem({
  label,
  icon,
  onPress,
  theme,
  disabled = false,
  trailing,
  role = "button",
  checked,
  danger = false,
  iconColor,
}: {
  label: string;
  icon: string | null;
  onPress(): void;
  theme: PluginTheme;
  disabled?: boolean;
  trailing?: ReactNode;
  role?: "button" | "checkbox";
  checked?: boolean;
  /** Danger color for destructive actions. */
  danger?: boolean;
  /** Overrides the leading icon color. */
  iconColor?: string;
}) {
  const color = danger ? theme.colors.statusDanger : theme.colors.foreground;
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={role === "checkbox" ? { checked, disabled } : { disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        minHeight: 36,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 10,
        borderRadius: 8,
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
        opacity: disabled ? 0.5 : 1,
      })}
    >
      {icon ? (
        <View style={{ width: 18, alignItems: "center" }}>
          <Icon name={icon} color={iconColor ?? (danger ? color : theme.colors.foregroundMuted)} size={14} />
        </View>
      ) : null}
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color, fontSize: 13, lineHeight: 18 }}>
        {label}
      </Text>
      {trailing}
    </Pressable>
  );
}

/** Two-line selectable row for the compact Archive popover (matching the Dropdown menu language). */
function ArchiveChoiceRow({
  icon,
  label,
  detail,
  count,
  danger = false,
  disabled = false,
  onPress,
  theme,
}: {
  icon: string;
  label: string;
  detail: string;
  count?: number;
  danger?: boolean;
  disabled?: boolean;
  onPress(): void;
  theme: PluginTheme;
}) {
  const accent = danger && !disabled ? theme.colors.statusDanger : theme.colors.foreground;
  const iconColor = danger && !disabled ? theme.colors.statusDanger : theme.colors.foregroundMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${detail}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 8,
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
        opacity: disabled ? 0.45 : 1,
      })}
    >
      <View style={{ width: 18, alignItems: "center" }}>
        <Icon name={icon} color={iconColor} size={15} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text numberOfLines={1} style={{ color: accent, fontSize: 13, lineHeight: 17, fontWeight: "500" }}>
          {label}
        </Text>
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 15 }}>
          {detail}
        </Text>
      </View>
      {count !== undefined ? (
        <Text
          style={{
            color: danger && !disabled ? theme.colors.statusDanger : theme.colors.foregroundMuted,
            fontSize: 11,
            lineHeight: 15,
            fontWeight: "600",
            fontVariant: ["tabular-nums"],
            paddingLeft: 4,
          }}
        >
          {count}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** Modal title back button (‹), as on the labels page. */
export function BackButton({ onPress, theme }: { onPress(): void; theme: PluginTheme }) {
  const t = useT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("common.back")}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        width: 24,
        height: 24,
        borderRadius: 6,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
      })}
    >
      <Icon name="ChevronLeft" color={theme.colors.foreground} size={16} />
    </Pressable>
  );
}

const inputStyle = (theme: PluginTheme) => ({
  flex: 1,
  minHeight: 34,
  paddingHorizontal: 10,
  borderRadius: 8,
  borderWidth: 1,
  borderColor: theme.colors.border,
  backgroundColor: theme.colors.surface1,
  color: theme.colors.foreground,
  fontSize: 13,
});

/**
 * A workspace's ⋯ actions menu:
 * - Core actions: copy path, copy branch, rename, mark read/unread, pin, labels
 * - Extension API v1 registered actions (including dogfooded Orca hierarchy actions:
 *   `Set parent…`, `Detach to root`, `Reset parent to automatic`, `Detach local subagents`)
 * - Safe archiving (`Archive only this (promote N children)` vs `Archive with descendants (N)`)
 */
export function WorkspaceActionsMenu({
  reference,
  initialPage = "menu",
  forest,
  maxDepth,
  anchor,
  onClose,
  theme,
}: {
  reference: WorkspaceRef | null;
  initialPage?: WorkspaceMenuPage;
  forest: SidebarProjectForest;
  maxDepth: MaxHierarchyDepth;
  /** The ⋯ button the menu drops from. */
  anchor: Anchor | null;
  onClose(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const paseo = usePaseo();
  const toast = useToast();
  const localAgentSummaries = useLocalAgentSummaries();

  // A hook needs a ref every render; the snapshot of an unknown ref is null.
  const target = useWorkspace(reference ?? "", selectTarget, sameTarget);
  const forestNode: SidebarForestNode | null = reference
    ? (forest.nodeByKey.get(reference.key) ?? null)
    : null;
  const extensionCtx = useMemo(
    () => (forestNode ? buildExtensionContext(forestNode) : EMPTY_EXTENSION_CTX),
    [forestNode],
  );
  const registeredActions = useWorkspaceActions(extensionCtx);

  const [page, setPage] = useState<WorkspaceMenuPage>(initialPage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [parentQuery, setParentQuery] = useState("");

  useEffect(() => {
    setPage(initialPage);
    setBusy(false);
    setError(null);
    setQuery("");
    setParentQuery("");
  }, [reference, initialPage]);

  // Labels already in use on this workspace's host; the SDK has no label catalog.
  const labelGroups = useWorkspaces({
    where: (workspace) => workspace.hostId === target?.hostId,
    groupBy: byLabel,
  });
  const knownLabels = useMemo(() => {
    const names = new Set(labelGroups.map((group) => group.key));
    for (const label of target?.labels ?? []) names.add(label);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [labelGroups, target?.labels]);

  // Eligible same-host parent candidates (preventing cycles and exceeding maxDepth).
  const eligibleParents = useMemo(() => {
    if (!reference || !forestNode) return [];
    const needle = parentQuery.trim().toLowerCase();
    const candidates: SidebarForestNode[] = [];
    for (const candidate of forest.nodeByKey.values()) {
      if (candidate.workspace.key === reference.key) continue;
      if (candidate.workspace.key === forestNode.parentKey) continue;
      if (!canReparentWorkspace(forest, reference.key, candidate.workspace.key, maxDepth)) continue;
      if (
        needle &&
        !candidate.workspace.title.toLowerCase().includes(needle) &&
        !candidate.workspace.projectName.toLowerCase().includes(needle) &&
        !(candidate.workspace.branch ?? "").toLowerCase().includes(needle)
      ) {
        continue;
      }
      candidates.push(candidate);
    }
    return candidates.sort((a, b) => {
      // Same project candidates appear first.
      const aSame = a.workspace.projectKey === forestNode.workspace.projectKey ? 0 : 1;
      const bSame = b.workspace.projectKey === forestNode.workspace.projectKey ? 0 : 1;
      if (aSame !== bSame) return aSame - bSame;
      return a.workspace.title.localeCompare(b.workspace.title);
    });
  }, [reference, forestNode, forest, maxDepth, parentQuery]);

  const attachedSubAgents = reference
    ? (localAgentSummaries.get(reference.key)?.attachedSubAgents ?? [])
    : [];
  const descendantCount = forestNode?.descendantCount ?? 0;
  const archivePlan = useMemo(
    () =>
      forestNode && descendantCount > 0
        ? planArchiveWithDescendants(forestNode, (candidate) =>
            isWorkspaceNodeRunning(candidate, localAgentSummaries),
          )
        : null,
    [forestNode, descendantCount, localAgentSummaries],
  );

  const open = reference !== null && target !== null;
  const readable = readStateAvailable();
  const handle = () => paseo.workspaces.ref(reference!);
  const goTo = (next: WorkspaceMenuPage) => {
    setError(null);
    setPage(next);
  };

  const run = async (action: () => Promise<unknown>, closeAfter: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      if (closeAfter) onClose();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  const copy = (text: string, message: string) =>
    void run(async () => {
      await copyText(text);
      toast.show(message, { variant: "success" });
    }, true);

  const saveTitle = () => {
    if (busy) return;
    const title = draft.trim();
    void run(() => handle().setTitle(title.length > 0 ? title : null), true);
  };

  const toggleLabel = (label: string) => {
    if (busy || !target) return;
    void run(() => handle().setLabel(label, { assigned: !target.labels.includes(label) }), false);
  };

  const createLabel = (name: string) => {
    if (busy) return;
    void run(async () => {
      await handle().setLabel(name, { assigned: true });
      setQuery("");
    }, false);
  };

  const chooseParent = (parent: SidebarForestNode) => {
    if (busy || !reference) return;
    void run(async () => {
      await setWorkspaceParentMetadata(paseo, reference, parent.workspace.id);
      toast.show(t("hierarchy.parentUpdated", { name: parent.workspace.title }), { variant: "success" });
    }, true);
  };

  // Search filters the labels; a name with no exact (case-insensitive) match can be created.
  const search = query.trim();
  const needle = search.toLowerCase();
  const matches = needle ? knownLabels.filter((label) => label.toLowerCase().includes(needle)) : knownLabels;
  const exact = knownLabels.find((label) => label.toLowerCase() === needle) ?? null;
  const canCreate = search.length > 0 && exact === null;
  const submitQuery = () => {
    if (exact) toggleLabel(exact);
    else if (canCreate) createLabel(search);
  };

  const title =
    page === "rename"
      ? t("workspaceMenu.renameTitle")
      : page === "labels"
        ? t("workspaceMenu.labels")
        : page === "set-parent"
          ? t("hierarchy.setParentTitle")
          : page === "archive"
            ? t("workspaceMenu.archiveTitle")
            : undefined;

  return (
    <Dropdown
      open={open}
      anchor={anchor}
      onClose={onClose}
      title={title}
      onBack={page === "menu" || page === initialPage ? undefined : () => goTo("menu")}
      theme={theme}
    >
      {target && page === "menu" ? (
        <>
          <MenuItem
            label={t("common.copyPath")}
            icon="Copy"
            disabled={busy}
            onPress={() => copy(target.directory, t("common.copiedPath"))}
            theme={theme}
          />
          {target.branch ? (
            <MenuItem
              label={t("workspaceMenu.copyBranch")}
              icon="Copy"
              disabled={busy}
              onPress={() => copy(target.branch!, t("workspaceMenu.copiedBranch"))}
              theme={theme}
            />
          ) : null}
          <MenuItem
            label={t("workspaceMenu.rename")}
            icon="Pencil"
            disabled={busy}
            onPress={() => {
              setDraft(target.title);
              goTo("rename");
            }}
            theme={theme}
          />
          {readable && canMarkRead(target.indicator) ? (
            <MenuItem
              label={t("workspaceMenu.markRead")}
              icon="CircleCheck"
              disabled={busy}
              onPress={() => void run(() => markRead([{ hostId: target.hostId, id: reference!.id }]), true)}
              theme={theme}
            />
          ) : null}
          {readable && canMarkUnread(target.indicator) ? (
            <MenuItem
              label={t("workspaceMenu.markUnread")}
              icon="Circle"
              disabled={busy}
              onPress={() =>
                void run(async () => {
                  const [failure] = await markUnread([{ hostId: target.hostId, id: reference!.id }]);
                  if (failure) throw failure.error;
                }, true)
              }
              theme={theme}
            />
          ) : null}
          <MenuItem
            label={target.pinned ? t("workspaceMenu.unpin") : t("workspaceMenu.pin")}
            icon={target.pinned ? "PinOff" : "Pin"}
            disabled={busy}
            onPress={() => void run(() => handle().setPinned(!target.pinned), true)}
            theme={theme}
          />
          <MenuItem
            label={t("workspaceMenu.labels")}
            icon="Tag"
            disabled={busy}
            onPress={() => goTo("labels")}
            trailing={<Icon name="ChevronRight" color={theme.colors.foregroundMuted} size={14} />}
            theme={theme}
          />
          {forestNode && registeredActions.length > 0 ? (
            <>
              <View style={{ height: 1, backgroundColor: theme.colors.border, marginVertical: 4 }} />
              {registeredActions.map((action) => {
                const actionLabel =
                  typeof action.label === "function" ? action.label(extensionCtx) : action.label;
                const isSetParent = action.id === "fdx.hierarchy.setParent";
                return (
                  <MenuItem
                    key={action.id}
                    label={actionLabel}
                    icon={action.icon ?? null}
                    danger={action.destructive}
                    disabled={busy}
                    trailing={
                      isSetParent ? (
                        <Icon name="ChevronRight" color={theme.colors.foregroundMuted} size={14} />
                      ) : undefined
                    }
                    onPress={() => {
                      if (isSetParent) {
                        goTo("set-parent");
                        return;
                      }
                      void run(async () => {
                        await action.onSelect(extensionCtx);
                      }, true);
                    }}
                    theme={theme}
                  />
                );
              })}
            </>
          ) : null}
          <View style={{ height: 1, backgroundColor: theme.colors.border, marginVertical: 4 }} />
          <MenuItem
            label={t("workspaceMenu.archive")}
            icon="Archive"
            danger
            disabled={busy}
            trailing={<Icon name="ChevronRight" color={theme.colors.statusDanger} size={14} />}
            onPress={() => goTo("archive")}
            theme={theme}
          />
        </>
      ) : null}

      {target && page === "rename" ? (
        <View style={{ gap: 12, padding: 6 }}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={saveTitle}
            placeholder={target.name}
            placeholderTextColor={theme.colors.foregroundMuted}
            maxLength={200}
            autoFocus
            selectTextOnFocus
            accessibilityLabel={t("workspaceMenu.titleInput")}
            style={inputStyle(theme)}
          />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 }}>
            {t("workspaceMenu.renameHint")}
          </Text>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button label={t("common.back")} onPress={() => goTo("menu")} theme={theme} />
            <Button label={t("common.save")} tone="primary" disabled={busy} onPress={saveTitle} theme={theme} />
          </View>
        </View>
      ) : null}

      {target && page === "labels" ? (
        <>
          <View style={{ padding: 2, paddingBottom: 6 }}>
            <TextInput
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={submitQuery}
              placeholder={t("workspaceMenu.labelSearch")}
              placeholderTextColor={theme.colors.foregroundMuted}
              maxLength={64}
              autoFocus
              accessibilityLabel={t("workspaceMenu.labelSearch")}
              style={{ ...inputStyle(theme), paddingHorizontal: 9 }}
            />
          </View>
          {knownLabels.length === 0 && !canCreate ? (
            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: 13,
                lineHeight: 18,
                paddingHorizontal: 10,
                paddingVertical: 8,
              }}
            >
              {t("workspaceMenu.noLabels")}
            </Text>
          ) : null}
          {matches.map((label) => {
            const assigned = target.labels.includes(label);
            return (
              <MenuItem
                key={label}
                label={label}
                icon={assigned ? "SquareCheck" : "Square"}
                iconColor={assigned ? theme.colors.foreground : theme.colors.foregroundMuted}
                role="checkbox"
                checked={assigned}
                disabled={busy}
                onPress={() => toggleLabel(label)}
                theme={theme}
              />
            );
          })}
          {canCreate ? (
            <MenuItem
              label={t("workspaceMenu.createLabel", { name: search })}
              icon="Plus"
              disabled={busy}
              onPress={() => createLabel(search)}
              theme={theme}
            />
          ) : null}
        </>
      ) : null}

      {target && page === "set-parent" ? (
        <>
          <View style={{ padding: 2, paddingBottom: 6 }}>
            <TextInput
              value={parentQuery}
              onChangeText={setParentQuery}
              placeholder={t("hierarchy.setParentSearch")}
              placeholderTextColor={theme.colors.foregroundMuted}
              maxLength={80}
              autoFocus
              accessibilityLabel={t("hierarchy.setParentSearch")}
              style={{ ...inputStyle(theme), paddingHorizontal: 9 }}
            />
          </View>
          {eligibleParents.length === 0 ? (
            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: 13,
                lineHeight: 18,
                paddingHorizontal: 10,
                paddingVertical: 8,
              }}
            >
              {t("hierarchy.noEligibleParents")}
            </Text>
          ) : (
            <ScrollView style={{ maxHeight: 240 }}>
              {eligibleParents.map((candidate) => (
                <MenuItem
                  key={candidate.workspace.key}
                  label={candidate.workspace.title}
                  icon={
                    candidate.workspace.projectKey === forestNode?.workspace.projectKey
                      ? "CornerDownRight"
                      : "Square"
                  }
                  disabled={busy}
                  trailing={
                    candidate.workspace.projectKey !== forestNode?.workspace.projectKey ? (
                      <Text
                        numberOfLines={1}
                        style={{
                          color: theme.colors.foregroundMuted,
                          fontSize: 11,
                          maxWidth: 90,
                        }}
                      >
                        {candidate.workspace.projectName}
                      </Text>
                    ) : undefined
                  }
                  onPress={() => chooseParent(candidate)}
                  theme={theme}
                />
              ))}
            </ScrollView>
          )}
        </>
      ) : null}

      {target && page === "archive" ? (
        descendantCount > 0 && forestNode && archivePlan ? (
          <View style={{ gap: 2 }}>
            <ArchiveChoiceRow
              icon="Archive"
              label={t("hierarchy.archiveOnlyTitle")}
              detail={t("hierarchy.archiveKeepChildren", { count: descendantCount })}
              count={1}
              disabled={busy}
              onPress={() =>
                void run(
                  () => archiveWorkspacePromoteChildren(paseo, forestNode, attachedSubAgents),
                  true,
                )
              }
              theme={theme}
            />
            <ArchiveChoiceRow
              icon="Layers"
              label={
                archivePlan.skippedRunning.length > 0
                  ? t("hierarchy.archiveIdleTitle")
                  : t("hierarchy.archiveSubtreeTitle")
              }
              detail={
                archivePlan.toArchive.length === 0
                  ? t("hierarchy.archiveAllRunning")
                  : archivePlan.skippedRunning.length > 0
                    ? t("hierarchy.archiveRunningKept", { count: archivePlan.skippedRunning.length })
                    : t("hierarchy.archiveSubtreeAll", { count: archivePlan.toArchive.length })
              }
              count={archivePlan.toArchive.length > 0 ? archivePlan.toArchive.length : undefined}
              danger
              disabled={busy || archivePlan.toArchive.length === 0}
              onPress={() =>
                void run(async () => {
                  const outcome = await archiveWorkspaceWithDescendants(
                    paseo,
                    forestNode,
                    localAgentSummaries,
                  );
                  if (outcome.skippedRunning > 0) {
                    toast.show(
                      t("hierarchy.archiveSkippedRunningToast", {
                        archived: outcome.archived,
                        count: outcome.skippedRunning,
                      }),
                      { variant: "info" },
                    );
                  }
                }, true)
              }
              theme={theme}
            />
            {attachedSubAgents.length > 0 ? (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  marginTop: 4,
                  paddingTop: 6,
                  paddingBottom: 2,
                  paddingHorizontal: 10,
                  borderTopWidth: 1,
                  borderTopColor: theme.colors.border,
                }}
              >
                <Icon name="Unlink" color={theme.colors.foregroundMuted} size={11} />
                <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 14 }}>
                  {t("hierarchy.archiveDetachAgents", { count: attachedSubAgents.length })}
                </Text>
              </View>
            ) : null}
          </View>
        ) : (
          <View style={{ gap: 10, paddingHorizontal: 8, paddingTop: 4, paddingBottom: 6 }}>
            <View style={{ gap: 3 }}>
              <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 18, fontWeight: "500" }}>
                {target.title}
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 }}>
                {t("workspaceMenu.archiveHint")}
              </Text>
            </View>
            {attachedSubAgents.length > 0 ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon name="Unlink" color={theme.colors.foregroundMuted} size={11} />
                <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 14 }}>
                  {t("hierarchy.archiveDetachAgents", { count: attachedSubAgents.length })}
                </Text>
              </View>
            ) : null}
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
              <Button label={t("common.cancel")} onPress={onClose} theme={theme} />
              <Button
                label={t("workspaceMenu.archive")}
                tone="danger"
                disabled={busy}
                onPress={() =>
                  void run(async () => {
                    if (attachedSubAgents.length > 0) {
                      await detachLocalSubAgents(paseo, attachedSubAgents);
                    }
                    const result = await handle().archive();
                    if (result.error) throw new Error(result.error);
                  }, true)
                }
                theme={theme}
              />
            </View>
          </View>
        )
      ) : null}

      {error ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 12, marginTop: 6, paddingHorizontal: 10 }}>
          {error}
        </Text>
      ) : null}
    </Dropdown>
  );
}
