import { z } from "zod";
import { FDX_AGENT_METADATA_KEYS } from "./fdx-contract";

export const WRAP_UP_TOOL = "wrap_up";
export const WRAP_UP_KIND = "fdx-wrap-up";
export const WRAP_UP_VERSION = 1;
/** Agent metadata key holding the latest wrap-up and what the user did with it. */
export const WRAP_UP_METADATA_KEY = FDX_AGENT_METADATA_KEYS.wrapUp;

const followUpSchema = z.object({
  title: z.string().min(1).max(70),
  detail: z.string().max(140).optional().describe("Why, in one sentence."),
  prompt: z.string().max(1200).optional().describe("What you would do if picked; sent back to you."),
});

const linkSchema = z.object({
  label: z.string().min(1).max(40),
  url: z.string().url(),
});

/** What the agent may send. The limits keep the card short; the tool rejects longer input. */
export const wrapUpInputSchema = z.object({
  headline: z.string().min(1).max(90).describe("What is now true."),
  done: z.array(z.string().min(1).max(110)).min(1).max(5).describe("Delivered outcomes, not steps or files."),
  followUps: z.array(followUpSchema).max(4).default([]).describe("Optional new work beyond the task."),
  links: z.array(linkSchema).max(3).default([]).describe("PRs, dashboards."),
  notes: z.string().max(160).optional().describe("A known limitation of what you delivered."),
  repos: z
    .array(z.string().min(1))
    .max(6)
    .default([])
    .describe("Other repos or worktrees you changed, as absolute paths."),
  keepUncommitted: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("Quote the user's words telling you to leave changes uncommitted."),
});
export type WrapUpInput = z.output<typeof wrapUpInputSchema>;

export const gitStateSchema = z.object({
  branch: z.string().nullable(),
  upstream: z.string().nullable(),
  ahead: z.number().int(),
  dirty: z.number().int(),
});
export type GitState = z.output<typeof gitStateSchema>;

/** What the server appends to the tool result so the card can find its id and git facts. */
export const wrapUpReceiptSchema = z.object({
  id: z.string().min(1),
  git: gitStateSchema.nullable(),
});
export type WrapUpReceipt = z.output<typeof wrapUpReceiptSchema>;

/** What the card renders. Lenient on lengths so cards recorded under older limits still show. */
export const wrapUpCardSchema = z.object({
  headline: z.string().min(1),
  done: z.array(z.string()).min(1),
  followUps: z
    .array(z.object({ title: z.string(), detail: z.string().optional(), prompt: z.string().optional() }))
    .default([]),
  links: z.array(z.object({ label: z.string(), url: z.string() })).default([]),
  notes: z.string().optional(),
  keepUncommitted: z.string().optional(),
  /** Older cards; kept so they still render. */
  leftoverReason: z.string().optional(),
  ...wrapUpReceiptSchema.shape,
});
export type WrapUpCard = z.output<typeof wrapUpCardSchema>;

export const wrapUpStatusSchema = z.enum(["ready", "continued", "superseded"]);
export const wrapUpStateSchema = z.object({
  id: z.string(),
  status: wrapUpStatusSchema,
  at: z.string(),
});
export type WrapUpState = z.output<typeof wrapUpStateSchema>;

const RECEIPT_PATTERN = /<fdx-wrap-up>(\{.*?\})<\/fdx-wrap-up>/s;

export function encodeReceipt(receipt: WrapUpReceipt): string {
  return `<fdx-wrap-up>${JSON.stringify(receipt)}</fdx-wrap-up>`;
}

/** Finds the receipt anywhere in a tool output, whatever shape the provider gave it. */
export function findReceipt(output: unknown, depth = 0): WrapUpReceipt | null {
  if (depth > 6 || output == null) return null;
  if (typeof output === "string") {
    const match = RECEIPT_PATTERN.exec(output);
    if (!match) return null;
    try {
      const parsed = wrapUpReceiptSchema.safeParse(JSON.parse(match[1]));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }
  if (Array.isArray(output)) {
    for (const entry of output) {
      const found = findReceipt(entry, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof output === "object") {
    for (const value of Object.values(output)) {
      const found = findReceipt(value, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/** Reads a recorded tool input, which providers hand over as an object or a JSON string. */
export function parseWrapUpInput(input: unknown): Omit<WrapUpCard, "id" | "git"> | null {
  let value = input;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const parsed = wrapUpCardSchema.omit({ id: true, git: true }).safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** `mcp__paseo__wrap_up`, `paseo.wrap_up`, `wrap_up`: the prefix depends on the provider. */
export function isWrapUpToolName(name: string): boolean {
  return name === WRAP_UP_TOOL || /[^a-z0-9]wrap_up$/.test(name);
}

export function readWrapUpState(metadata: Readonly<Record<string, unknown>> | null | undefined) {
  const parsed = wrapUpStateSchema.safeParse(metadata?.[WRAP_UP_METADATA_KEY]);
  return parsed.success ? parsed.data : null;
}

export function followUpPrompt(items: WrapUpCard["followUps"]): string {
  const lines = items.map((item, index) => {
    const parts = [`${index + 1}. ${item.title}`];
    if (item.detail) parts.push(`   ${item.detail}`);
    if (item.prompt) parts.push(`   ${item.prompt.replace(/\n/g, "\n   ")}`);
    return parts.join("\n");
  });
  const noun = items.length === 1 ? "this follow-up" : "these follow-ups";
  return [
    `Go ahead with ${noun} from your wrap-up:`,
    "",
    ...lines,
    "",
    `Call ${WRAP_UP_TOOL} again when ${items.length === 1 ? "it is" : "they are"} done.`,
  ].join("\n");
}

export function summaryMarkdown(card: WrapUpCard): string {
  const out = [`**${card.headline}**`, "", ...card.done.map((item) => `- ${item}`)];
  if (card.followUps.length > 0) {
    out.push("", "Follow-ups:", ...card.followUps.map((item) => `- [ ] ${item.title}`));
  }
  if (card.notes) out.push("", `Note: ${card.notes}`);
  if (card.links.length > 0) out.push("", ...card.links.map((link) => `- [${link.label}](${link.url})`));
  return out.join("\n");
}
