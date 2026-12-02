import { z } from "zod";
import { FDX_AGENT_METADATA_KEYS } from "./fdx-contract";

export const WRAP_UP_TOOL = "wrap_up";
export const WRAP_UP_KIND = "fdx-wrap-up";
export const WRAP_UP_VERSION = 1;
/** Agent metadata key holding the latest wrap-up and what the user did with it. */
export const WRAP_UP_METADATA_KEY = FDX_AGENT_METADATA_KEYS.wrapUp;

const followUpSchema = z.object({
  title: z.string().min(1).max(120).describe("Short imperative title, e.g. 'Add retries to the sync job'"),
  detail: z.string().max(400).optional().describe("One or two sentences of why or what it involves"),
  prompt: z
    .string()
    .max(1200)
    .optional()
    .describe("Instructions you would follow if the user picks this item; sent back to you verbatim"),
});

const linkSchema = z.object({
  label: z.string().min(1).max(80).describe("e.g. 'PR #123' or 'Datadog dashboard'"),
  url: z.string().url(),
});

export const wrapUpInputSchema = z.object({
  headline: z
    .string()
    .min(1)
    .max(160)
    .describe("One sentence on what is now true that was not before. No 'I'."),
  done: z
    .array(z.string().min(1).max(240))
    .min(1)
    .max(8)
    .describe("What got delivered, one outcome per item. Outcomes, not file lists."),
  followUps: z
    .array(followUpSchema)
    .max(8)
    .default([])
    .describe("Worthwhile next steps you did not do. Leave empty when there are none; do not pad."),
  links: z.array(linkSchema).max(4).default([]).describe("PRs, MRs, dashboards, docs the user may open"),
  notes: z
    .string()
    .max(500)
    .optional()
    .describe("Caveats the user must know: what you could not verify, risks. Omit when there are none."),
  leftoverReason: z
    .string()
    .max(300)
    .optional()
    .describe("Only when uncommitted or unpushed work is left behind on purpose: why."),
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

export const wrapUpCardSchema = wrapUpInputSchema.extend(wrapUpReceiptSchema.shape);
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

/** Reads the tool input, which providers hand over as an object or a JSON string. */
export function parseWrapUpInput(input: unknown): WrapUpInput | null {
  let value = input;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const parsed = wrapUpInputSchema.safeParse(value);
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

export function followUpPrompt(items: WrapUpInput["followUps"]): string {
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

export function summaryMarkdown(card: WrapUpInput): string {
  const out = [`**${card.headline}**`, "", ...card.done.map((item) => `- ${item}`)];
  if (card.followUps.length > 0) {
    out.push("", "Follow-ups:", ...card.followUps.map((item) => `- [ ] ${item.title}`));
  }
  if (card.notes) out.push("", `Note: ${card.notes}`);
  if (card.links.length > 0) out.push("", ...card.links.map((link) => `- [${link.label}](${link.url})`));
  return out.join("\n");
}
