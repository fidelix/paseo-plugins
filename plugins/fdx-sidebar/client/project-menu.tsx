import type { PluginTheme } from "@getpaseo/plugin";
import { type ProjectRef, useProject } from "@getpaseo/plugin/client";
import { copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { type Anchor, Dropdown } from "./dropdown";
import type { ProjectTarget } from "./move-project";
import { useT } from "./i18n";
import { MenuItem } from "./workspace-actions";

export interface ProjectMenuTarget extends ProjectTarget {
  /** Null when the project is not in Paseo's project list (no new workspace or path). */
  ref: ProjectRef | null;
}

function errorText(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

/** Items that need the project snapshot; rendered only when the ref is known. */
function ProjectItems({
  reference,
  busy,
  onNewWorkspace,
  onCopyPath,
  theme,
}: {
  reference: ProjectRef;
  busy: boolean;
  onNewWorkspace(reference: ProjectRef): void;
  onCopyPath(path: string): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const rootPath = useProject(reference, (project) => project.rootPath);
  return (
    <>
      <MenuItem
        label={t("common.newWorkspace")}
        icon="Plus"
        disabled={busy}
        onPress={() => onNewWorkspace(reference)}
        theme={theme}
      />
      <MenuItem
        label={t("common.copyPath")}
        icon="Copy"
        disabled={busy || !rootPath}
        onPress={() => rootPath && onCopyPath(rootPath)}
        theme={theme}
      />
    </>
  );
}

/**
 * A project's ⋯ actions: new workspace, copy path, Paseo's project settings (rename and remove; web and desktop), edit
 * (plugin icon and color), move to group, archive workspaces (bulk sheet). Open in new window and open in file manager
 * are not available to plugins.
 */
export function ProjectMenu({
  project,
  anchor,
  onNewWorkspace,
  onEdit,
  onMove,
  onArchiveMany,
  onOpenSettings,
  onDisplayPreferences,
  onNewDomain,
  onUnpin,
  onClose,
  theme,
}: {
  project: ProjectMenuTarget | null;
  /** The ⋯ button the menu drops from. */
  anchor: Anchor | null;
  onNewWorkspace(reference: ProjectRef): void;
  /** Opens Paseo's settings screen for the project; absent where a plugin cannot open it (native). */
  onOpenSettings?(reference: ProjectRef): void;
  onDisplayPreferences?(): void;
  /** Opens the plugin project appearance editor (icon and color). */
  onEdit(project: ProjectTarget): void;
  onMove(project: ProjectTarget): void;
  /** Opens the bulk archive sheet; nothing archives from the menu itself. */
  onArchiveMany(project: ProjectTarget): void;
  /** Project mode: opens the new domain editor for the project. Absent elsewhere. */
  onNewDomain?(project: ProjectTarget): void;
  onUnpin?(key: string): void;
  onClose(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settingsRef = project?.ref ?? null;

  useEffect(() => {
    setBusy(false);
    setError(null);
  }, [project?.key]);

  const copyPath = async (path: string) => {
    setBusy(true);
    setError(null);
    try {
      await copyText(path);
      toast.show(t("common.copiedPath"), { variant: "success" });
      onClose();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dropdown open={project !== null} anchor={anchor} onClose={onClose} theme={theme}>
        {project ? (
          <>
            {onUnpin ? (
              <MenuItem
                label={t("row.unpin", { name: project.title })}
                icon="PinOff"
                disabled={busy}
                onPress={() => {
                  onClose();
                  onUnpin(project.key);
                }}
                theme={theme}
              />
            ) : null}
            {project.ref ? (
              <ProjectItems
                reference={project.ref}
                busy={busy}
                onNewWorkspace={(reference) => {
                  onClose();
                  onNewWorkspace(reference);
                }}
                onCopyPath={(path) => void copyPath(path)}
                theme={theme}
              />
            ) : null}
            {settingsRef && onOpenSettings ? (
              <MenuItem
                label={t("projectMenu.projectSettings")}
                icon="Settings"
                disabled={busy}
                onPress={() => {
                  onClose();
                  onOpenSettings(settingsRef);
                }}
                theme={theme}
              />
            ) : null}
            {onDisplayPreferences ? (
              <MenuItem
                label={t("options.preferences")}
                icon="Monitor"
                disabled={busy}
                onPress={() => {
                  onClose();
                  onDisplayPreferences();
                }}
                theme={theme}
              />
            ) : null}
            {project.ref || onDisplayPreferences ? (
              <View style={{ height: 1, backgroundColor: theme.colors.border, marginVertical: 4 }} />
            ) : null}
            {onNewDomain ? (
              <MenuItem
                label={t("domains.new")}
                icon="Layers"
                disabled={busy}
                onPress={() => onNewDomain({ key: project.key, title: project.title })}
                theme={theme}
              />
            ) : null}
            <MenuItem
              label={t("projectMenu.editProject")}
              icon="Pencil"
              disabled={busy}
              onPress={() => onEdit({ key: project.key, title: project.title })}
              theme={theme}
            />
            <MenuItem
              label={t("common.moveToGroup")}
              icon="FolderInput"
              disabled={busy}
              onPress={() => onMove({ key: project.key, title: project.title })}
              theme={theme}
            />
            <View style={{ height: 1, backgroundColor: theme.colors.border, marginVertical: 4 }} />
            <MenuItem
              label={t("projectMenu.archiveWorkspaces")}
              icon="Archive"
              danger
              disabled={busy}
              onPress={() => onArchiveMany({ key: project.key, title: project.title })}
              theme={theme}
            />
          </>
        ) : null}
        {error ? (
          <Text style={{ color: theme.colors.statusDanger, fontSize: 12, marginTop: 6, paddingHorizontal: 10 }}>
            {error}
          </Text>
        ) : null}
    </Dropdown>
  );
}
