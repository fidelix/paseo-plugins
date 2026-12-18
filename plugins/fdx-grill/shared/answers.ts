import type { PluginAttachmentItem } from "@getpaseo/plugin";
import {
  GRILL_ATTACHMENT_URL,
  type GrillCardData,
  type GrillOutputFormat,
  type GrillQuestion,
} from "./contract";

export interface QuestionAnswer {
  /** Selected option key (e.g. "A", "B", "C") when the question has multiple-choice options. */
  readonly choice: string | null;
  /** Free-form inline observation or custom response. */
  readonly note: string;
}

export type RoundAnswers = Readonly<Record<string, QuestionAnswer>>;

export const EMPTY_ANSWER: QuestionAnswer = {
  choice: null,
  note: "",
};

export function getAnswer(answers: RoundAnswers, questionId: string): QuestionAnswer {
  return answers[questionId] ?? EMPTY_ANSWER;
}

export function isQuestionAnswered(answer: QuestionAnswer | undefined): boolean {
  if (!answer) return false;
  return answer.choice !== null || answer.note.trim().length > 0;
}

export function countAnswered(questions: readonly GrillQuestion[], answers: RoundAnswers): number {
  let count = 0;
  for (const question of questions) {
    if (isQuestionAnswered(answers[question.id])) count++;
  }
  return count;
}

/** A choice is an answer, regardless of the recommendation. Preserve an optional note. */
export function selectQuestionChoice(
  question: GrillQuestion,
  current: QuestionAnswer,
  optionKey: string,
): QuestionAnswer {
  const choice = question.options.find(o => o.key.toUpperCase() === optionKey.toUpperCase());
  if (!choice) return current;
  return { ...current, choice: current.choice === choice.key ? null : choice.key };
}

/** Updates the inline note without disturbing choice state. */
export function setQuestionNote(current: QuestionAnswer, note: string): QuestionAnswer {
  return { ...current, note };
}

export function answerSummaryChip(answer: QuestionAnswer): string | null {
  const note = answer.note.trim();
  if (answer.choice) return note ? `${answer.choice} + note` : answer.choice;
  return note ? "Note" : null;
}

/**
 * Formats all answered questions into an ultra-compact agent-friendly payload.
 * - `"compact"`: `Q34 - A`, `Q35 - B`, `Q36 - 30 days`, `Q37 - A (note)`, `Q38 - custom note`
 * - `"json"`: `{ "Q34": "A", "Q35": "B", "Q36": "30 days", "Q37": { "choice": "A", "note": "..." } }`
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
    const payload: Record<string, string | { choice: string; note: string }> = {};
    for (const { question, answer } of entries) {
      const note = answer.note.trim();
      if (answer.choice) {
        payload[question.id] = note ? { choice: answer.choice, note } : answer.choice;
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
    else tokens.push(`${q.id}: note`);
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
