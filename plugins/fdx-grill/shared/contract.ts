import { defineAttachmentSource, defineRpc, defineSettings, PluginAttachmentSearchPayloadSchema } from "@getpaseo/plugin";
import { z } from "zod";

export const GRILL_CARD_KIND = "grill-round";
export const GRILL_CARD_VERSION = 1;

export const GRILL_ATTACHMENT_SOURCE_ID = "grill-answers";
export const GRILL_ATTACHMENT_URL = "https://paseo.sh/plugins/fdx-grill";

export const GRILL_ACTIVE_METADATA_KEY = "fdxGrill.active";
export const GRILL_SUBMITTED_METADATA_KEY = "fdxGrill.submitted";

export const grillOutputFormatSchema = z.enum(["compact", "json"]);
export type GrillOutputFormat = z.output<typeof grillOutputFormatSchema>;

export const grillOptionSchema = z.object({
  /** Normalized short key such as "A", "B", "C". */
  key: z.string().min(1),
  /** Original markdown text for the option (without the leading bullet/letter prefix). */
  label: z.string().min(1),
});
export type GrillOption = z.output<typeof grillOptionSchema>;

export const grillQuestionSchema = z.object({
  /** Normalized question identifier such as "Q1", "Q34", "Q1a". */
  id: z.string().min(1),
  /** Short bold heading of the question. */
  title: z.string(),
  /** Remaining question context/body markdown (excluding extracted options and recommendation). */
  body: z.string(),
  /** Extracted multiple-choice options when at least 2 sequential choices (A, B, ...) exist. */
  options: z.array(grillOptionSchema),
  /** Recommended option key (e.g. "A") when the recommendation clearly selects one of `options`. */
  recommendedOption: z.string().nullable(),
  /** Recommended answer markdown (from the `➡️` block), or empty string if absent. */
  recommendation: z.string(),
  /** Optional inter-question callout/note preserved right before or after this question. */
  callout: z.string().optional(),
});
export type GrillQuestion = z.output<typeof grillQuestionSchema>;

export const grillCardSchema = z.object({
  /** Stable identifier for this round (messageId when available, else first-question fingerprint). */
  roundId: z.string().min(1),
  /** Optional heading immediately before the questions (e.g. "Grill · rodada 1"). */
  roundLabel: z.string().nullable(),
  /** Prose before the grill round, rendered with Paseo Markdown. */
  intro: z.string(),
  /** Parsed questions in appearance order. */
  questions: z.array(grillQuestionSchema).min(1),
  /** Prose after the last question, rendered with Paseo Markdown. */
  outro: z.string(),
  /** Raw source assistant message for the Raw toggle fallback. */
  rawMarkdown: z.string(),
  /** True while the assistant message is still streaming. */
  streaming: z.boolean(),
});
export type GrillCardData = z.output<typeof grillCardSchema>;

export const grillSettings = defineSettings({
  id: "preferences",
  scope: "device",
  version: 1,
  schema: z.object({
    outputFormat: grillOutputFormatSchema.default("compact"),
    autoCollapseAnswered: z.boolean().default(true),
    autoAttachToPrompt: z.boolean().default(true),
  }),
});
export type GrillPreferences = z.output<typeof grillSettings.schema>;

export const searchGrillAnswersRpc = defineRpc({
  name: "grill.search_attachments",
  input: z.object({ query: z.string() }),
  output: PluginAttachmentSearchPayloadSchema,
});

export const grillAnswersAttachmentSource = defineAttachmentSource({
  id: GRILL_ATTACHMENT_SOURCE_ID,
  title: "Grill answers",
  icon: "ListChecks",
  pickerTitle: "Grill answers",
  searchPlaceholder: "Answers attach automatically when you check items in a grill round",
  search: searchGrillAnswersRpc,
});

export interface ActiveGrillMeta {
  readonly roundId: string;
  readonly questionCount: number;
  readonly at: string;
}

export interface SubmittedRoundMeta {
  readonly status: "submitted" | "superseded";
  readonly at: string;
  readonly answeredCount?: number;
  readonly totalCount?: number;
  readonly preview?: string;
}

export function readActiveGrill(
  metadata: Readonly<Record<string, unknown>> | null | undefined,
): ActiveGrillMeta | null {
  const raw = metadata?.[GRILL_ACTIVE_METADATA_KEY];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.roundId !== "string" || typeof record.at !== "string") return null;
  return {
    roundId: record.roundId,
    questionCount: typeof record.questionCount === "number" ? record.questionCount : 0,
    at: record.at,
  };
}

export function readSubmittedRound(
  metadata: Readonly<Record<string, unknown>> | null | undefined,
  roundId: string,
): SubmittedRoundMeta | null {
  const raw = metadata?.[GRILL_SUBMITTED_METADATA_KEY];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entry = (raw as Record<string, unknown>)[roundId];
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const record = entry as Record<string, unknown>;
  if (record.status !== "submitted" && record.status !== "superseded") return null;
  if (typeof record.at !== "string") return null;
  return {
    status: record.status,
    at: record.at,
    answeredCount: typeof record.answeredCount === "number" ? record.answeredCount : undefined,
    totalCount: typeof record.totalCount === "number" ? record.totalCount : undefined,
    preview: typeof record.preview === "string" ? record.preview : undefined,
  };
}
