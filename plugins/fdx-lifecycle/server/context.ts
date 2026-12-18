import { readFile } from "node:fs/promises";
import path from "node:path";
import type { PluginHookContext } from "@getpaseo/plugin/server";
type PaseoApi = PluginHookContext["paseo"];
import {
  DEFAULT_FDX_STAGES,
  FDX_METADATA_KEYS,
  FDX_PROJECT_CONFIG_PATH,
  fdxProjectConfigSchema,
  buildDomainMetadataPatch,
  readFdxMetadata,
  type FdxProjectConfig,
} from "../shared/fdx-contract.js";

export interface WorkspaceEntry {
  id: string;
  projectId: string;
  projectRootPath: string;
  workspaceDirectory: string;
  name: string;
  title?: string | null;
  parentWorkspaceId?: string;
  metadata?: Record<string, unknown>;
}

export interface ProjectContext {
  workspaces: WorkspaceEntry[];
  config: FdxProjectConfig | null;
  /** Domains declared in `.paseo/fdx.json`; when present, the only accepted ids. */
  declaredDomains: { id: string; label: string; description?: string }[];
  /** Domains already assigned to workspaces of the project, most used first. */
  usedDomains: string[];
  stages: { id: string; label: string }[];
}

export const DOMAIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

async function readProjectConfig(dirs: string[]): Promise<FdxProjectConfig | null> {
  for (const dir of dirs) {
    try {
      const raw = await readFile(path.join(dir, FDX_PROJECT_CONFIG_PATH), "utf8");
      const parsed = fdxProjectConfigSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    } catch {
      // Missing or unreadable: try the next directory.
    }
  }
  return null;
}

async function listAll(paseo: PaseoApi, projectId: string): Promise<WorkspaceEntry[]> {
  const entries: WorkspaceEntry[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const result = await paseo.workspaces.list({ filter: { projectId }, page: { limit: 200, cursor } });
    entries.push(...(result.entries as unknown as WorkspaceEntry[]));
    const info = result.pageInfo as { nextCursor?: string | null; hasMore?: boolean } | undefined;
    if (!info?.nextCursor || info.hasMore === false) break;
    cursor = info.nextCursor;
  }
  return entries;
}

export async function findWorkspace(paseo: PaseoApi, workspaceId: string): Promise<WorkspaceEntry | null> {
  // `query` matches ids by substring; the daemon ignores `idPrefix`.
  const result = await paseo.workspaces.list({ filter: { query: workspaceId }, page: { limit: 50 } });
  const entries = result.entries as unknown as WorkspaceEntry[];
  return entries.find((entry) => entry.id === workspaceId) ?? null;
}

export function summarizeDomains(workspaces: WorkspaceEntry[]): string[] {
  const counts = new Map<string, number>();
  for (const workspace of workspaces) {
    const domain = readFdxMetadata(workspace.metadata).domain;
    if (domain) counts.set(domain, (counts.get(domain) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id]) => id);
}

export async function loadProjectContext(paseo: PaseoApi, workspace: WorkspaceEntry): Promise<ProjectContext> {
  const [workspaces, config] = await Promise.all([
    listAll(paseo, workspace.projectId),
    readProjectConfig([workspace.workspaceDirectory, workspace.projectRootPath]),
  ]);
  const declaredDomains = (config?.domains ?? []).map(({ id, label, description }) => ({ id, label, description }));
  const stages = (config?.stages ?? DEFAULT_FDX_STAGES).map(({ id, label }) => ({ id, label }));
  return { workspaces, config, declaredDomains, usedDomains: summarizeDomains(workspaces), stages };
}

/** The parent `fdx-sidebar` shows: `fdx.detached` and `fdx.parentWorkspaceId` override Paseo's own. */
export function effectiveParent(workspace: WorkspaceEntry): string | null {
  const fdx = readFdxMetadata(workspace.metadata);
  // This lookup only has the local host's workspaces.
  if (fdx.detached || fdx.parentHostId) return null;
  return fdx.parentWorkspaceId ?? workspace.parentWorkspaceId ?? null;
}

/** True when `targetId` is `ancestorId` or sits below it in the workspace tree. */
export function isWithin(targetId: string, ancestorId: string, workspaces: WorkspaceEntry[]): boolean {
  const byId = new Map(workspaces.map((workspace) => [workspace.id, workspace]));
  let current: string | null = targetId;
  for (let depth = 0; current && depth < 8; depth++) {
    if (current === ancestorId) return true;
    const entry = byId.get(current);
    current = entry ? effectiveParent(entry) : null;
  }
  return false;
}

export function domainList(context: Pick<ProjectContext, "declaredDomains" | "usedDomains">): string {
  if (context.declaredDomains.length > 0) {
    return context.declaredDomains
      .map((domain) => (domain.description ? `${domain.id} (${domain.description})` : domain.id))
      .join(", ");
  }
  return context.usedDomains.length > 0 ? context.usedDomains.join(", ") : "none yet";
}

export { FDX_METADATA_KEYS };

/**
 * A new child workspace starts in its parent's domain, as `derived`: the lowest source, so the
 * parent agent (with workspaceId), the child's agent, a workflow or the user can move it.
 */
export function inheritedDomainPatch(child: WorkspaceEntry, parent: WorkspaceEntry | null, at: string) {
  if (!parent || readFdxMetadata(child.metadata).domain) return null;
  const domain = readFdxMetadata(parent.metadata).domain;
  return domain ? buildDomainMetadataPatch({ domainId: domain, source: "derived", at }) : null;
}
