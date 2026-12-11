import { z } from "zod";
import { type FdxDomainConfig, type FdxSource, fdxDomainConfigSchema } from "./metadata-keys";
import { defineSyncedSettings, syncStamp } from "./synced-settings";

/**
 * Synced (shared across devices) domains per project, keyed by the shared project key that joins one
 * project across hosts. A workspace's domain lives in its own `fdx.domain` metadata, on its host; this
 * document only names, orders, and styles domains, and holds the branch prefixes that place workspaces
 * nobody assigned.
 */
export const domainSettings = defineSyncedSettings({
  id: "domains",
  version: 1,
  schema: z.object({
    projects: z
      .record(z.string(), z.object({ domains: z.array(fdxDomainConfigSchema).default([]) }))
      .default({}),
    updatedAt: syncStamp,
  }),
});

export type DomainSettingsState = z.output<typeof domainSettings.device.schema>;
export const EMPTY_DOMAIN_SETTINGS: DomainSettingsState = domainSettings.device.schema.parse({});

export type Domain = FdxDomainConfig;

/** "billing-api" → "Billing api", for a domain an agent set that has no saved name. */
export function humanizeDomainId(id: string): string {
  const words = id.replace(/[-_.]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : id;
}

/** A url-safe id for a new domain named `label`, unique among `taken`. */
export function domainIdFor(label: string, taken: ReadonlySet<string>): string {
  const base =
    label
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "domain";
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
  return id;
}

/**
 * A project's domains in display order: saved ones first, in saved order, then ids that workspaces carry in
 * `fdx.domain` but nobody saved (alphabetical, named from the id).
 */
export function projectDomains(saved: readonly Domain[], usedIds: Iterable<string>): Domain[] {
  const known = new Set(saved.map((domain) => domain.id));
  const extra = [...new Set(usedIds)]
    .filter((id) => !known.has(id))
    .sort((a, b) => a.localeCompare(b))
    .map((id): Domain => ({ id, label: humanizeDomainId(id) }));
  return [...saved, ...extra];
}

/**
 * The domain a workspace sits in: its `fdx.domain`, else none if the user explicitly cleared it
 * (`domainSource === "user"`), else the first saved domain whose branch prefix matches the branch,
 * else none (Unassigned, at the top of the project).
 */
export function resolveDomainId(
  assigned: string | null,
  branch: string | null,
  domains: readonly Domain[],
  domainSource?: FdxSource | null,
): string | null {
  if (assigned) return assigned;
  if (domainSource === "user") return null;
  if (!branch) return null;
  const lower = branch.toLowerCase();
  for (const domain of domains) {
    if (domain.branchPrefixes?.some((prefix) => prefix && lower.startsWith(prefix.toLowerCase()))) return domain.id;
  }
  return null;
}

/**
 * Keeps only domain (and Unassigned) sections that currently contain at least one workspace root,
 * automatically hiding empty domains from the sidebar while preserving stale-only domains.
 */
export function visibleDomainSections<Section extends { readonly roots: readonly unknown[] }>(
  sections: readonly Section[],
): Section[] {
  return sections.filter((section) => section.roots.length > 0);
}
