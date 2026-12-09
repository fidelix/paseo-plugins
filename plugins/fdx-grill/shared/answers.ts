import type { PluginAttachmentItem } from "@getpaseo/plugin";
import {
  GRILL_ATTACHMENT_URL,
  type GrillCardData,
  type GrillOutputFormat,
  type GrillQuestion,
} from "./contract";

export interface QuestionAnswer {
  /** User checked the Agree checkbox (accepting the recommendation). */
  readonly agreed: boolean;
  /** Selected option key (e.g. "A", "B", "C") when the question has multiple-choice options. */
  readonly choice: string | null;
  /** Free-form inline observation or custom response. */
  readonly note: string;
}

export type RoundAnswers = Readonly<Record<string, QuestionAnswer>>;

export const EMPTY_ANSWER: QuestionAnswer = {
  agreed: false,
  choice: null,
  note: "",
};

export function getAnswer(answers: RoundAnswers, questionId: string): QuestionAnswer {
  return answers[questionId] ?? EMPTY_ANSWER;
}

export function isQuestionAnswered(answer: QuestionAnswer | undefined): boolean {
  if (!answer) return false;
  return answer.agreed || answer.choice !== null || answer.note.trim().length > 0;
}

export function countAnswered(questions: readonly GrillQuestion[], answers: RoundAnswers): number {
  let count = 0;
  for (const question of questions) {
    if (isQuestionAnswered(answers[question.id])) count++;
  }
  return count;
}

/**
 * Toggles the "Agree with recommendation" checkbox for a question.
 * - If already agreed (or has a choice selected with no note overriding intent), unchecking clears choice + agreed while preserving any typed note.
 * - Checking sets `agreed: true` and selects `question.recommendedOption` when present.
 */
export function toggleQuestionAgree(question: GrillQuestion, current: QuestionAnswer): QuestionAnswer {
  const currentlyChecked = current.agreed || current.choice !== null;
  if (currentlyChecked) {
    return { ...current, agreed: false, choice: null };
  }
  return {
    ...current,
    agreed: true,
    choice: question.recommendedOption ?? null,
  };
}

/**
 * Selects (or toggles off) a multiple-choice option pill (e.g. "A", "B").
 * Preserves any inline note the user wrote.
 */
export function selectQuestionChoice(
  question: GrillQuestion,
  current: QuestionAnswer,
  optionKey: string,
): QuestionAnswer {
  const normalized = optionKey.toUpperCase();
  if (current.choice === normalized) {
    return { ...current, choice: null, agreed: false };
  }
  const matchesRec = question.recommendedOption?.toUpperCase() === normalized;
  return {
    ...current,
    choice: normalized,
    agreed: matchesRec,
  };
}

/** Updates the inline note without disturbing checked/choice state. */
export function setQuestionNote(current: QuestionAnswer, note: string): QuestionAnswer {
  return { ...current, note };
}

/**
 * Marks every currently unanswered question as agreed (selecting its recommended option if available).
 * Never overwrites questions the user has already answered with a choice or inline note.
 */
export function acceptRemainingQuestions(
  questions: readonly GrillQuestion[],
  current: RoundAnswers,
): RoundAnswers {
  const next: Record<string, QuestionAnswer> = { ...current };
  for (const q of questions) {
    const existing = getAnswer(current, q.id);
    if (isQuestionAnswered(existing)) continue;
    next[q.id] = {
      agreed: true,
      choice: q.recommendedOption ?? null,
      note: "",
    };
  }
  return next;
}

/**
 * Short display badge for a completed question row (e.g. "A", "B", "OK", "Obs").
 */
export function answerSummaryChip(
  answer: QuestionAnswer,
  labels: { readonly agreed: string; readonly noteOnly: string },
): string | null {
  const hasNote = answer.note.trim().length > 0;
  if (answer.choice) return hasNote ? `${answer.choice} + obs` : answer.choice;
  if (answer.agreed) return hasNote ? `${labels.agreed} + obs` : labels.agreed;
  if (hasNote) return labels.noteOnly;
  return null;
}

/**
 * Formats all answered questions into an ultra-compact agent-friendly payload.
 * - `"compact"`: `Q34 - A`, `Q35 - B`, `Q36 - OK`, `Q37 - A (note)`, `Q38 - custom note`
 * - `"json"`: `{ "Q34": "A", "Q35": "B", "Q36": "agree", "Q37": { "choice": "A", "note": "..." } }`
 */
export function formatGrillAnswers(
  questions: readonly GrillQuestion[],
  answers: RoundAnswers,
  format: GrillOutputFormat,
): string {
  const entries = questions
    .map((question) => ({ question, answer: getAnswer(answers, question.id) }))
    .filter(({ answer }) => isQuestionAnswered(answer));

  if (entries.length === 0) return "";

  if (format === "json") {
    const payload: Record<string, string | { choice?: string; agree?: boolean; note: string }> = {};
    for (const { question, answer } of entries) {
      const note = answer.note.trim();
      if (answer.choice) {
        payload[question.id] = note ? { choice: answer.choice, note } : answer.choice;
      } else if (answer.agreed) {
        payload[question.id] = note ? { agree: true, note } : "agree";
      } else if (note) {
        payload[question.id] = note;
      }
    }
    return JSON.stringify(payload, null, 2);
  }

  const lines: string[] = [];
  for (const { question, answer } of entries) {
    const note = answer.note.trim().replace(/\s*\n+\s*/g, " ");
    if (answer.choice) {
      lines.push(note ? `${question.id} - ${answer.choice} (${note})` : `${question.id} - ${answer.choice}`);
    } else if (answer.agreed) {
      lines.push(note ? `${question.id} - OK (${note})` : `${question.id} - OK`);
    } else if (note) {
      lines.push(`${question.id} - ${note}`);
    }
  }
  return lines.join("\n");
}

/** Compact one-line preview of answered question IDs, e.g. `Q34 - A · Q35 - B · +2`. */
export function formatShortPreview(
  questions: readonly GrillQuestion[],
  answers: RoundAnswers,
  maxItems = 3,
): string {
  const tokens: string[] = [];
  for (const q of questions) {
    const a = getAnswer(answers, q.id);
    if (!isQuestionAnswered(a)) continue;
    if (a.choice) tokens.push(`${q.id}: ${a.choice}`);
    else if (a.agreed) tokens.push(`${q.id}: OK`);
    else tokens.push(`${q.id}: obs`);
  }
  if (tokens.length <= maxItems) return tokens.join(" · ");
  return `${tokens.slice(0, maxItems).join(" · ")} · +${tokens.length - maxItems}`;
}

export function attachmentIdForRound(roundId: string): string {
  return `grill:${roundId}`;
}

export function buildGrillAttachmentItem(
  round: Pick<GrillCardData, "roundId" | "questions">,
  answers: RoundAnswers,
  format: GrillOutputFormat,
): PluginAttachmentItem | null {
  const text = formatGrillAnswers(round.questions, answers, format);
  if (!text) return null;
  const answered = countAnswered(round.questions, answers);
  const total = round.questions.length;
  const preview = formatShortPreview(round.questions, answers, 3);

  return {
    id: attachmentIdForRound(round.roundId),
    identifier: "Grill",
    title: `${answered}/${total} (${preview})`,
    subtitle: format === "json" ? "JSON" : "Compact",
    url: GRILL_ATTACHMENT_URL,
    text,
    resourceType: "grill_answers",
  };
}
