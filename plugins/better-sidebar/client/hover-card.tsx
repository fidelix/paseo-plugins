import type { PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import { type WorkspaceRef, openExternalUrl, useHosts, useWorkspace } from "@getpaseo/plugin/client";
import { copyText, useToast } from "@getpaseo/plugin/client/ui";
import { type RefObject, useEffect, useMemo } from "react";
import type { View } from "react-native";
import type { DisplaySettings, RowField } from "../shared/display-settings";
import { type Translate, useT } from "./i18n";
import { formatRelativeTime, useMinuteNow } from "./snapshot-fields";
import { type InfoCardRow, hideInfoCard, showInfoCard } from "./web";
import { type WorkspaceDescriptor, useWorkspaceDescriptor } from "./workspace-descriptors";

/** What the row already shows, so the card leaves it out. */
export interface RowShows {
  /** Row fields on line 2 or 3 (none on a simplified nested row). */
  readonly fields: ReadonlySet<RowField>;
  readonly host: boolean;
  /** A project heading or the row itself names the project. */
  readonly project: boolean;
}

interface CardFields {
  readonly label: string;
  readonly name: string;
  readonly title: string | null;
  readonly branch: string | null;
  readonly project: string;
  readonly directory: string;
  readonly hostId: string;
  readonly indicator: PluginWorkspaceSnapshot["indicator"];
  readonly indicatorLabel: string | null;
  readonly createdAt: string | null;
  readonly lastPromptAt: string | null;
  readonly labels: string;
  readonly additions: number;
  readonly deletions: number;
}

function selectCard(titleSource: DisplaySettings["title"]) {
  return (workspace: PluginWorkspaceSnapshot): CardFields => ({
    label:
      titleSource === "name"
        ? workspace.name
        : titleSource === "branch"
          ? (workspace.branch ?? workspace.title ?? workspace.name)
          : (workspace.title ?? workspace.name),
    name: workspace.name,
    title: workspace.title,
    branch: workspace.branch,
    project: workspace.projectDisplayName,
    directory: workspace.directory,
    hostId: workspace.hostId,
    indicator: workspace.indicator,
    indicatorLabel: workspace.indicatorLabel,
    createdAt: workspace.createdAt,
    lastPromptAt: workspace.lastPromptAt,
    labels: workspace.labels.join(", "),
    additions: workspace.diffStat?.additions ?? 0,
    deletions: workspace.diffStat?.deletions ?? 0,
  });
}

const STATUS_TEXT = {
  needs_input: "statusSection.needsInput",
  failed: "statusSection.failed",
  running: "statusSection.working",
  attention: "statusSection.readyToReview",
  done: "statusSection.done",
} as const satisfies Record<PluginWorkspaceSnapshot["indicator"], string>;

type PullRequest = NonNullable<NonNullable<WorkspaceDescriptor["githubRuntime"]>["pullRequest"]>;

function checksSummary(pr: PullRequest, t: Translate): string | null {
  const checks = pr.checks ?? [];
  if (checks.length === 0) return null;
  const count = (status: string) => checks.filter((check) => check.status === status).length;
  const parts = [
    { count: count("failure"), text: (n: number) => t("card.checksFailed", { count: n }) },
    { count: count("pending"), text: (n: number) => t("card.checksPending", { count: n }) },
    { count: count("success"), text: (n: number) => t("card.checksPassed", { count: n }) },
  ];
  return parts
    .filter((part) => part.count > 0)
    .map((part) => part.text(part.count))
    .join(" · ");
}

function buildRows(
  fields: CardFields,
  descriptor: WorkspaceDescriptor | null,
  shows: RowShows,
  settings: DisplaySettings,
  hostLabel: string,
  now: number,
  theme: PluginTheme,
  t: Translate,
  copy: (value: string) => void,
): InfoCardRow[] {
  const rows: InfoCardRow[] = [];
  rows.push({ icon: "status", label: t("card.status"), value: fields.indicatorLabel ?? t(STATUS_TEXT[fields.indicator]) });
  if (fields.label !== fields.name && settings.title !== "name") rows.push({ icon: "name", label: t("card.name"), value: fields.name });
  if (!shows.fields.has("diffStats") && (fields.additions > 0 || fields.deletions > 0)) {
    rows.push({
      icon: "diff",
      label: t("fields.diffStats"),
      value: `+${fields.additions} −${fields.deletions}`,
      parts: [
        ...(fields.additions > 0 ? [{ text: `+${fields.additions}`, color: theme.colors.statusSuccess }] : []),
        ...(fields.deletions > 0 ? [{ text: `−${fields.deletions}`, color: theme.colors.statusDanger }] : []),
      ],
    });
  }
  if (!shows.host) rows.push({ icon: "server", label: t("filter.host"), value: hostLabel });
  if (!shows.project && fields.project) rows.push({ icon: "project", label: t("fields.project"), value: fields.project });
  const branch = fields.branch;
  if (branch && !shows.fields.has("branch") && settings.title !== "branch") {
    rows.push({ icon: "branch", label: t("card.copyBranch"), value: branch, copy: () => copy(branch) });
  }
  rows.push({ icon: "folder", label: t("card.copyPath"), value: fields.directory, copy: () => copy(fields.directory) });
  if (!shows.fields.has("services")) {
    const services = (descriptor?.scripts ?? [])
      .filter((script) => script.type === "service" && script.lifecycle === "running")
      .map((script) => (script.port !== null ? `${script.scriptName}:${script.port}` : script.scriptName));
    if (services.length > 0) rows.push({ icon: "services", label: t("fields.services"), value: services.join(", ") });
  }
  if (!shows.fields.has("labels") && fields.labels) rows.push({ icon: "labels", label: t("fields.labels"), value: fields.labels });
  if (!settings.showLastActivity && fields.lastPromptAt) {
    const text = formatRelativeTime(fields.lastPromptAt, now, t);
    if (text) rows.push({ icon: "activity", label: t("card.lastActivity"), value: text });
  }
  if (fields.createdAt) {
    const text = formatRelativeTime(fields.createdAt, now, t);
    if (text) rows.push({ icon: "created", label: t("card.created"), value: text });
  }
  const pr = descriptor?.githubRuntime?.pullRequest;
  if (pr) {
    const number = pr.number !== undefined ? `#${pr.number} ` : "";
    const base = pr.baseRefName ? ` → ${pr.baseRefName}` : "";
    rows.push({
      icon: "pullRequest",
      label: t("fields.pullRequest"),
      value: `${shows.fields.has("pullRequest") ? pr.title : `${number}${pr.title}`}${base}`,
      onPress: pr.url ? () => void openExternalUrl(pr.url) : undefined,
      divided: true,
    });
    if (pr.reviewDecision) {
      rows.push({
        icon: "review",
        label: t("card.review"),
        value: t(`card.reviewDecision.${pr.reviewDecision}`),
        color:
          pr.reviewDecision === "approved"
            ? theme.colors.statusSuccess
            : pr.reviewDecision === "changes_requested"
              ? theme.colors.statusDanger
              : undefined,
      });
    }
    if (pr.mergeable === "CONFLICTING") {
      rows.push({ icon: "alert", label: t("card.merge"), value: t("card.conflicts"), color: theme.colors.statusDanger });
    }
    const checks = checksSummary(pr, t);
    if (checks) {
      const failing = (pr.checks ?? []).filter((check) => check.status === "failure");
      rows.push({
        icon: "checks",
        label: t("fields.checks"),
        value: checks,
        color: failing.length > 0 ? theme.colors.statusDanger : undefined,
      });
      for (const check of failing.slice(0, 3)) {
        const url = check.url;
        rows.push({
          icon: "failed",
          label: check.name,
          value: check.name,
          color: theme.colors.statusDanger,
          onPress: url ? () => void openExternalUrl(url) : undefined,
        });
      }
    }
  }
  return rows;
}

/**
 * Web and desktop: while mounted (the row is hovered), shows the workspace's details beside the sidebar, leaving out
 * what the row already shows. Renders nothing itself.
 */
export function WorkspaceHoverCard({
  reference,
  anchor,
  shows,
  settings,
  theme,
}: {
  reference: WorkspaceRef;
  anchor: RefObject<View | null>;
  shows: RowShows;
  settings: DisplaySettings;
  theme: PluginTheme;
}) {
  const t = useT();
  const toast = useToast();
  const now = useMinuteNow();
  const select = useMemo(() => selectCard(settings.title), [settings.title]);
  const fields = useWorkspace(reference, select);
  const descriptor = useWorkspaceDescriptor(reference);
  const hosts = useHosts();
  const hostLabel = hosts.find((host) => host.serverId === reference.hostId)?.label ?? reference.hostId;
  const owner = useMemo(() => ({}), []);
  useEffect(() => {
    if (!fields) return;
    const copy = (value: string) =>
      void copyText(value).catch((failure: unknown) =>
        toast.show(failure instanceof Error ? failure.message : String(failure), { variant: "error" }),
      );
    showInfoCard(
      owner,
      anchor.current,
      { title: fields.label, rows: buildRows(fields, descriptor, shows, settings, hostLabel, now, theme, t, copy) },
      {
        background: theme.colors.surface1,
        border: theme.colors.border,
        foreground: theme.colors.foreground,
        muted: theme.colors.foregroundMuted,
      },
    );
  }, [owner, anchor, fields, descriptor, shows, settings, hostLabel, now, theme, t, toast]);
  useEffect(() => () => hideInfoCard(owner), [owner]);
  return null;
}
