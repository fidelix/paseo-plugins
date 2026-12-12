import { z } from "zod";
import { defineSyncedSettings, syncStamp } from "./synced-settings";

/**
 * What an agent is blocked on, read only from what Paseo reports: a question asked through the provider's
 * ask tool or FDX Grill, a plan waiting for approval, any other permission prompt, or a failed turn.
 */
export type NeedKind = "question" | "plan" | "permission" | "failed";

/** One actionable request; `detail` is null when there is nothing more specific than the kind to show. */
export interface Need {
  readonly kind: NeedKind;
  readonly detail: string | null;
  readonly print: string;
}

/** Keep native prompts first. Reading or dismissing a grill does not answer it. */
export function resolveNeed(grillId: string | null | undefined, native: Need | null): Need | null {
  if (!grillId || (native && native.kind !== "failed")) return native;
  return { kind: "question", detail: "FDX Grill", print: `grill:${grillId}` };
}

/**
 * Dismissed entries by agent ref key, each tied to the fingerprint of what was dismissed, so the agent
 * comes back when it asks something new. Synced, so a dismissal on one device clears it on the others.
 */
export const dismissalSettings = defineSyncedSettings({
  id: "needs-you-dismissals",
  version: 1,
  schema: z.object({
    dismissed: z.record(z.string(), z.object({ print: z.string(), at: z.number() })).default({}),
    updatedAt: syncStamp,
  }),
});

export type Dismissals = z.output<typeof dismissalSettings.device.schema>;

const MAX_DISMISSALS = 300;

export function addDismissal(doc: Dismissals, key: string, print: string, at: number): Dismissals {
  const entries = Object.entries({ ...doc.dismissed, [key]: { print, at } });
  entries.sort(([, a], [, b]) => b.at - a.at);
  return { ...doc, dismissed: Object.fromEntries(entries.slice(0, MAX_DISMISSALS)) };
}

/** Permission request kinds as Paseo reports them. */
export type PermissionKind = "tool" | "plan" | "question" | "mode" | "other";

export function needKindOf(permission: PermissionKind | undefined): NeedKind {
  if (permission === "question") return "question";
  if (permission === "plan") return "plan";
  return "permission";
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/** The first line of a text, trimmed to `max` characters. */
export function firstLine(value: string, max = 240): string {
  const line = value.split("\n").find((entry) => entry.trim())?.trim() ?? "";
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/**
 * What a pending request is about: the question asked, the plan's first line, or the command or file a
 * tool wants. A tool's name says little: "Bash" only means something with the command it wants to run.
 */
export function requestDetail(request: {
  kind?: string;
  title?: string | null;
  description?: string | null;
  name?: string | null;
  input?: Record<string, unknown> | null;
}): string | null {
  const input = request.input ?? {};
  if (request.kind === "question" && Array.isArray(input.questions)) {
    const first = input.questions[0] as Record<string, unknown> | undefined;
    const question = text(first?.question);
    if (question) return firstLine(question);
  }
  if (request.kind === "plan") {
    const plan = text(input.plan);
    if (plan) return firstLine(plan.replace(/^#+\s*/gm, ""));
  }
  const target = text(input.command) ?? text(input.file_path);
  const detail = target ?? text(request.title) ?? text(request.description) ?? text(request.name);
  return detail ? firstLine(detail) : null;
}

/** A short stable id for a text, so a dismissal is tied to that exact request or error. */
export function fingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${value.length}-${(hash >>> 0).toString(36)}`;
}
