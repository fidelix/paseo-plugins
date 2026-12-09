import { z } from "zod";
import type { GrillCardData, GrillOption, GrillQuestion } from "./contract";

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HR_RE = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const ROUND_HEADING_RE = /^ {0,3}#{1,4}\s+(.+?)\s*$/;
const GRILL_HEADING_HINT_RE = /\bgrill\b|\brodada\b|\bround\b|\bperguntas\b|\bquestions\b/i;

/**
 * Matches a grill question header line outside fenced code blocks.
 * Supports all real-world formats seen across grilling skills and agents:
 * - `❓ **Q1** - **Title**: body`
 * - `❓ **Q1 - Title**: body`
 * - `❓ **Q26 — Title?** body`
 * - `### ❓ **Q1** — Title`
 * - `**❓ Q1** - Title: body`
 * - `❓ Q1: **Title** — body`
 * And (only when >= 2 questions + recommendation marker exist in the message):
 * - `**Q1** - **Title**: body`
 * - `### Q1 — Title`
 */
const EMOJI_QUESTION_RE =
  /^(?: {0,3}#{1,4}\s+)?(?:\*\*\s*)?(?:❓|❔)\s*(?:\*\*)?\s*(Q\d+[a-z]?(?:\.\d+)?)\b(.*)$/i;

const BARE_QUESTION_RE =
  /^(?: {0,3}#{1,4}\s+)?\*\*(Q\d+[a-z]?(?:\.\d+)?)\b(.*)$/i;

/**
 * Matches a recommendation line starting with ➡️, →, or bold Recommendation/Recomendação label.
 */
const RECOMMENDATION_RE =
  /^ {0,3}(?:➡️|➡|→|👉|\*\*(?:Recommendation|Recommended|Recomendação|Recomendo)\s*:?\*\*)\s*(.*)$/i;

/**
 * Matches option bullets like:
 * - `- (a) Text`, `* (a) Text`, `(a) Text`
 * - `- **A)** Text`, `**A)** Text`, `A) Text`
 * - `- **A.** Text`, `- **A:** Text`, `- **A** — Text`, `- **A** - Text`
 * - `- **Option A**: Text`, `- **Opção A** — Text`, `Option A: Text`
 */
const OPTION_LINE_RE =
  /^ {0,3}(?:[-*•]\s+)?(?:\*\*)?(?:(?:Option|Opção|Opcao)\s+)?(?:\(([A-Ha-h])\)|([A-Ha-h])\)|([A-Ha-h])(?:\*\*)\s*[:—–-]|([A-Ha-h])\.\s+(?=\S)|([A-Ha-h])\s*[—–:]\s+(?=\S))(?:\*\*)?\s*[:—–-]?\s*(.+)$/;

const structuredBlockSchema = z.object({
  round: z.union([z.string(), z.number()]).optional(),
  title: z.string().optional(),
  questions: z
    .array(
      z.object({
        id: z.string().min(1),
        title: z.string().default(""),
        body: z.string().default(""),
        options: z
          .array(
            z.object({
              key: z.string().min(1),
              label: z.string().min(1),
            }),
          )
          .default([]),
        recommendedOption: z.string().nullable().optional(),
        recommendation: z.string().default(""),
      }),
    )
    .min(1),
});

interface LineMeta {
  readonly text: string;
  readonly inFence: boolean;
  readonly fenceStart: boolean;
  readonly fenceInfo: string;
}

function scanLines(raw: string): LineMeta[] {
  const rawLines = raw.replace(/\r\n/g, "\n").split("\n");
  const out: LineMeta[] = [];
  let fenceChar: string | null = null;
  let fenceLen = 0;

  for (const line of rawLines) {
    const match = FENCE_RE.exec(line);
    if (!fenceChar && match) {
      fenceChar = match[1][0];
      fenceLen = match[1].length;
      out.push({ text: line, inFence: true, fenceStart: true, fenceInfo: match[2].trim().toLowerCase() });
      continue;
    }
    if (fenceChar) {
      const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}\\s*$`);
      const closing = closeRe.test(line);
      out.push({ text: line, inFence: true, fenceStart: false, fenceInfo: "" });
      if (closing) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }
    out.push({ text: line, inFence: false, fenceStart: false, fenceInfo: "" });
  }
  return out;
}

/** Deterministic fast 32-bit FNV-1a hash in base36, pure JS (works in client + server). */
function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function normalizeQuestionId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "Q1";
  const match = /^q(\d+)([a-z]?(?:\.\d+)?)$/i.exec(trimmed);
  if (!match) return trimmed.toUpperCase();
  return `Q${match[1]}${match[2].toLowerCase()}`;
}

/**
 * Stable identity for a round across streaming chunks.
 * Uses `messageId` whenever Paseo provides one; otherwise hashes ONLY the first question's ID
 * and normalized title prefix so appending Q2..Qn while streaming never resets Q1 drafts.
 */
export function computeRoundId(questions: readonly GrillQuestion[], messageId?: string): string {
  if (messageId && messageId.trim().length > 0) return `msg:${messageId.trim()}`;
  const first = questions[0];
  if (!first) return "round:empty";
  const seed = `${first.id}:${first.title.trim().toLowerCase().slice(0, 64)}`;
  return `q:${first.id}:${fnv1a(seed)}`;
}

function stripOuterBold(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("**") && trimmed.endsWith("**") && trimmed.length > 4) {
    const inner = trimmed.slice(2, -2);
    if (!inner.includes("**")) return inner.trim();
  }
  return trimmed;
}

/**
 * Splits the tail of a question header line (everything after `Q<n>`) into `{ title, bodyFirstLine }`.
 */
function splitQuestionHeaderRest(rest: string): { title: string; bodyFirstLine: string } {
  // Trim leading closing bold marker (`**Q1**`) and separator (`-`, `—`, `–`, `:`, `·`)
  let s = rest.trim();
  if (s.startsWith("**")) s = s.slice(2).trim();
  s = s.replace(/^[-—–:·.]\s*/, "").trim();

  if (!s) return { title: "", bodyFirstLine: "" };

  // Pattern A: `**Title**: body` or `**Title?** body` or `**Title** — body` or `**Title**`
  if (s.startsWith("**")) {
    const closeIdx = s.indexOf("**", 2);
    if (closeIdx > 2) {
      const rawTitle = s.slice(2, closeIdx).trim();
      let after = s.slice(closeIdx + 2).trim();
      after = after.replace(/^[:—–-]\s*/, "").trim();
      const title = rawTitle.replace(/:\s*$/, "").trim();
      return { title, bodyFirstLine: after };
    }
    // Streaming incomplete bold title: `**Title being typ`
    return { title: s.slice(2).trim(), bodyFirstLine: "" };
  }

  // Pattern B: `Title**: body` (from `**Q1 - Title**: body` where opening `**` was before `Q1`)
  const strayBoldClose = s.indexOf("**");
  if (strayBoldClose > 0) {
    const rawTitle = s.slice(0, strayBoldClose).trim().replace(/:\s*$/, "").trim();
    let after = s.slice(strayBoldClose + 2).trim();
    after = after.replace(/^[:—–-]\s*/, "").trim();
    return { title: rawTitle, bodyFirstLine: after };
  }

  // Pattern C: `Title? body` (question mark terminates title)
  const qMarkIdx = s.indexOf("?");
  if (qMarkIdx > 0 && qMarkIdx < 140) {
    const title = s.slice(0, qMarkIdx + 1).trim();
    const after = s.slice(qMarkIdx + 1).trim();
    return { title: stripOuterBold(title), bodyFirstLine: after };
  }

  // Pattern D: `Title: body` (colon terminates short title)
  const colonIdx = s.indexOf(":");
  if (colonIdx > 0 && colonIdx < 110) {
    const title = s.slice(0, colonIdx).trim();
    const after = s.slice(colonIdx + 1).trim();
    return { title: stripOuterBold(title), bodyFirstLine: after };
  }

  // Pattern E: whole line is the title
  return { title: stripOuterBold(s), bodyFirstLine: "" };
}

/**
 * Extracts sequential lettered choices (A, B, C...) from a question's body lines.
 * Requires at least 2 sequential letters starting at `A` to avoid false positives.
 */
export function extractOptions(bodyMarkdown: string): { body: string; options: GrillOption[] } {
  const lines = scanLines(bodyMarkdown);
  interface Candidate {
    readonly startLine: number;
    readonly endLine: number;
    readonly key: string;
    readonly label: string;
  }

  const candidates: Candidate[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.inFence) {
      i++;
      continue;
    }
    const match = OPTION_LINE_RE.exec(line.text);
    if (!match) {
      i++;
      continue;
    }
    const letter = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? "").toUpperCase();
    let firstText = match[6].trim();
    if (!letter || !firstText) {
      i++;
      continue;
    }
    // Fix unbalanced bold markers when the source wrote `**(A) Recommended:** text`
    // (the leading `**` before `(A)` was consumed by OPTION_LINE_RE, leaving an orphan `**`).
    const boldMarkers = firstText.match(/\*\*/g)?.length ?? 0;
    if (boldMarkers % 2 === 1) {
      firstText = `**${firstText}`;
    }
    // Collect indented continuation lines that belong to this option
    const parts = [firstText];
    let end = i;
    let j = i + 1;
    while (j < lines.length) {
      const next = lines[j];
      if (next.inFence) break;
      if (next.text.trim() === "") break;
      if (OPTION_LINE_RE.test(next.text) || RECOMMENDATION_RE.test(next.text) || HR_RE.test(next.text)) break;
      if (/^(?: {2,}|\t)\S/.test(next.text)) {
        parts.push(next.text.trim());
        end = j;
        j++;
        continue;
      }
      break;
    }
    candidates.push({ startLine: i, endLine: end, key: letter, label: parts.join(" ").replace(/;\s*$/, "") });
    i = end + 1;
  }

  // Find the longest sequential run starting from 'A' with at least 2 options.
  let bestRun: Candidate[] = [];
  for (let start = 0; start < candidates.length; start++) {
    if (candidates[start].key !== "A") continue;
    const run: Candidate[] = [candidates[start]];
    let expectedCode = "B".charCodeAt(0);
    for (let k = start + 1; k < candidates.length; k++) {
      // Allow at most 1 blank line between consecutive options
      const gapLines = lines.slice(run[run.length - 1].endLine + 1, candidates[k].startLine);
      const onlyBlank = gapLines.every((l) => l.text.trim() === "");
      if (!onlyBlank) break;
      if (candidates[k].key.charCodeAt(0) !== expectedCode) break;
      run.push(candidates[k]);
      expectedCode++;
    }
    if (run.length >= 2 && run.length > bestRun.length) {
      bestRun = run;
    }
  }

  if (bestRun.length < 2) {
    return { body: bodyMarkdown.trim(), options: [] };
  }

  const removeStart = bestRun[0].startLine;
  const removeEnd = bestRun[bestRun.length - 1].endLine;
  const remaining = lines
    .filter((_, idx) => idx < removeStart || idx > removeEnd)
    .map((l) => l.text)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  // Remove a trailing intro colon like "As opções:" or "Options:" if nothing remains after it
  const cleanedBody = remaining.replace(/(?:^|\n)(?:As\s+opções|Opções|Options|Choices)\s*:\s*$/i, "").trim();

  return {
    body: cleanedBody,
    options: bestRun.map((c) => ({ key: c.key, label: c.label })),
  };
}

/**
 * Detects if a recommendation clearly picks one of the available option keys (e.g. "A", "B").
 * Returns `null` when the recommendation combines multiple options (e.g. `(a) e (b)`, `A + B`).
 */
export function detectRecommendedOption(
  recommendation: string,
  options: readonly GrillOption[],
): string | null {
  if (options.length === 0) return null;
  const validKeys = new Set(options.map((o) => o.key.toUpperCase()));
  const text = recommendation.trim();

  if (text) {
    // Reject multi-option combinations such as `(a) e (b)`, `A and B`, `A + B`, `(a) ou (b)`.
    const multiOptionRe =
      /^(?:\*\*)?(?:(?:Option|Opção|Opcao)\s+)?(?:\([A-Ha-h]\)|[A-Ha-h])(?:\*\*)?\s*(?:\+|&|,|\be\b|\band\b|\bou\b|\bor\b)\s*(?:\*\*)?(?:(?:Option|Opção|Opcao)\s+)?(?:\([A-Ha-h]\)|[A-Ha-h])(?![A-Za-z0-9])/i;
    if (multiOptionRe.test(text)) return null;

    const patterns = [
      // Starts with `(a)`, `**A**`, `A)`, `A.`, `A —`, `A:`, `A,`
      /^(?:\*\*)?(?:(?:Option|Opção|Opcao)\s+)?(?:\(([A-Ha-h])\)|([A-Ha-h])(?:\*\*)?(?:\)|\.|,|:|—|–|\s|$))/i,
      // Starts with "Recomendo (a)", "Recommend option B", "**Recomendo a opção A**", "Go with (b)"
      /^(?:\*\*)?(?:Recomendo|Recomendação|Recommend|Recommended|Go\s+with|Pick|Choose|Use|Ficar\s+com|Escolher)(?:\*\*)?\s+(?:a\s+)?(?:(?:option|opção|opcao)\s+)?(?:\*\*)?(?:\(([A-Ha-h])\)|([A-Ha-h])(?:\*\*)?(?:\)|\.|,|:|—|–|\s|$))/i,
    ];

    for (const re of patterns) {
      const match = re.exec(text);
      const key = (match?.[1] ?? match?.[2])?.toUpperCase();
      if (key && validKeys.has(key)) return key;
    }
    return null;
  }

  // Fallback when there is no `➡️` block: check if exactly one option explicitly tags itself recommended.
  const tagged = options.filter((o) =>
    /^(?:\*\*)?\s*(?:\(?(?:Recommended|Recomendad[ao])\)?)\b/i.test(o.label.trim()),
  );
  return tagged.length === 1 ? tagged[0].key.toUpperCase() : null;
}

/**
 * Tries parsing an explicit fenced ```grill or ```fdx-grill JSON block.
 */
function tryParseStructuredBlock(raw: string, streaming: boolean, messageId?: string): GrillCardData | null {
  const lines = scanLines(raw);
  let blockStart = -1;
  let blockEnd = -1;

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].fenceStart && (lines[i].fenceInfo === "grill" || lines[i].fenceInfo === "fdx-grill")) {
      blockStart = i;
      for (let j = i + 1; j < lines.length; j++) {
        if (!lines[j].inFence) break;
        if (FENCE_RE.test(lines[j].text) && lines[j].text.trim().startsWith("```") && j > i) {
          blockEnd = j;
          break;
        }
      }
      break;
    }
  }

  if (blockStart < 0 || blockEnd < 0) return null;
  const jsonText = lines
    .slice(blockStart + 1, blockEnd)
    .map((l) => l.text)
    .join("\n")
    .trim();

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const checked = structuredBlockSchema.safeParse(parsedJson);
  if (!checked.success) return null;

  const questions: GrillQuestion[] = checked.data.questions.map((q) => {
    const options = q.options.map((o) => ({ key: o.key.trim().toUpperCase(), label: o.label.trim() }));
    const recommendedOption =
      q.recommendedOption !== undefined
        ? q.recommendedOption?.trim().toUpperCase() ?? null
        : detectRecommendedOption(q.recommendation, options);
    return {
      id: normalizeQuestionId(q.id),
      title: q.title.trim(),
      body: q.body.trim(),
      options,
      recommendedOption,
      recommendation: q.recommendation.trim(),
    };
  });

  const intro = lines
    .slice(0, blockStart)
    .map((l) => l.text)
    .join("\n")
    .trim();
  const outro = lines
    .slice(blockEnd + 1)
    .map((l) => l.text)
    .join("\n")
    .trim();

  const roundLabel =
    checked.data.title?.trim() ||
    (checked.data.round !== undefined ? `Grill · Round ${checked.data.round}` : null);

  return {
    roundId: computeRoundId(questions, messageId),
    roundLabel,
    intro,
    questions,
    outro,
    rawMarkdown: raw,
    streaming,
  };
}

function splitLeadingHeading(introLines: string[]): { intro: string; roundLabel: string | null } {
  const trimmed = [...introLines];
  while (trimmed.length > 0 && (trimmed[trimmed.length - 1].trim() === "" || HR_RE.test(trimmed[trimmed.length - 1]))) {
    trimmed.pop();
  }
  if (trimmed.length === 0) return { intro: "", roundLabel: null };

  const last = trimmed[trimmed.length - 1];
  const headingMatch = ROUND_HEADING_RE.exec(last);
  if (headingMatch && GRILL_HEADING_HINT_RE.test(headingMatch[1])) {
    trimmed.pop();
    while (trimmed.length > 0 && trimmed[trimmed.length - 1].trim() === "") trimmed.pop();
    return { intro: trimmed.join("\n").trim(), roundLabel: headingMatch[1].trim() };
  }
  return { intro: trimmed.join("\n").trim(), roundLabel: null };
}

/**
 * Separates trailing outro prose after the last question's recommendation.
 */
function splitTrailingOutro(
  recLines: string[],
  streaming: boolean,
): { recommendation: string; outro: string } {
  if (recLines.length === 0) return { recommendation: "", outro: "" };

  // Explicit horizontal rule after the recommendation clearly starts outro text
  const hrIndex = recLines.findIndex((line) => HR_RE.test(line));
  if (hrIndex >= 0) {
    return {
      recommendation: recLines.slice(0, hrIndex).join("\n").trim(),
      outro: recLines.slice(hrIndex + 1).join("\n").trim(),
    };
  }

  // If there's a blank line followed by a closing paragraph after the recommendation,
  // separate it as outro prose (unless the block after the blank line continues a list or blockquote).
  if (!streaming) {
    let blankIdx = -1;
    for (let i = 1; i < recLines.length; i++) {
      if (recLines[i].trim() === "") {
        blankIdx = i;
        break;
      }
    }
    if (blankIdx > 0) {
      const beforeLast = recLines[blankIdx - 1]?.trim() ?? "";
      const tailLines = recLines.slice(blankIdx + 1);
      const firstTail = tailLines.find((line) => line.trim().length > 0)?.trim() ?? "";
      const continuesList =
        /^[-*•]\s+/.test(beforeLast) && /^[-*•]\s+/.test(firstTail);
      const isCalloutQuote = firstTail.startsWith(">");
      if (firstTail.length > 0 && !continuesList && !isCalloutQuote) {
        return {
          recommendation: recLines.slice(0, blankIdx).join("\n").trim(),
          outro: tailLines.join("\n").trim(),
        };
      }
    }
  }

  return { recommendation: recLines.join("\n").trim(), outro: "" };
}

/**
 * Parses an assistant message into a `GrillCardData` if it contains a grill round, else `null`.
 * Pure, synchronous, deterministic, and safe to call on every streaming update.
 */
export function parseGrillMessage(
  rawText: string,
  options?: { streaming?: boolean; messageId?: string },
): GrillCardData | null {
  const streaming = options?.streaming ?? false;
  const messageId = options?.messageId;

  if (!rawText || rawText.trim().length < 8) return null;

  // 1. Check for explicit ```grill / ```fdx-grill JSON block first
  const structured = tryParseStructuredBlock(rawText, streaming, messageId);
  if (structured) return structured;

  const lines = scanLines(rawText);

  interface HeaderHit {
    readonly lineIndex: number;
    readonly id: string;
    readonly rest: string;
    readonly hasEmoji: boolean;
  }

  const emojiHits: HeaderHit[] = [];
  const bareHits: HeaderHit[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.inFence) continue;

    const em = EMOJI_QUESTION_RE.exec(line.text);
    if (em) {
      emojiHits.push({ lineIndex: i, id: normalizeQuestionId(em[1]), rest: em[2] ?? "", hasEmoji: true });
      continue;
    }

    const bm = BARE_QUESTION_RE.exec(line.text);
    if (bm) {
      bareHits.push({ lineIndex: i, id: normalizeQuestionId(bm[1]), rest: bm[2] ?? "", hasEmoji: false });
    }
  }

  let hits: HeaderHit[];
  if (emojiHits.length > 0) {
    hits = emojiHits;
  } else if (bareHits.length >= 2) {
    // Only accept bare `**Q1**` without ❓ if the message also contains at least one recommendation arrow
    const hasRecMarker = lines.some((l, idx) => !l.inFence && idx > bareHits[0].lineIndex && RECOMMENDATION_RE.test(l.text));
    if (!hasRecMarker) return null;
    hits = bareHits;
  } else {
    return null;
  }

  // Require at least one non-empty title or body, or at least one recommendation marker on non-streaming messages
  const { intro, roundLabel } = splitLeadingHeading(lines.slice(0, hits[0].lineIndex).map((l) => l.text));

  const questions: GrillQuestion[] = [];
  let outro = "";

  for (let h = 0; h < hits.length; h++) {
    const hit = hits[h];
    const isLast = h === hits.length - 1;
    const nextStart = isLast ? lines.length : hits[h + 1].lineIndex;
    const blockLines = lines.slice(hit.lineIndex + 1, nextStart);

    // Strip trailing horizontal rules and blank lines separating questions
    let endIdx = blockLines.length;
    while (endIdx > 0 && (blockLines[endIdx - 1].text.trim() === "" || HR_RE.test(blockLines[endIdx - 1].text))) {
      endIdx--;
    }
    const contentLines = blockLines.slice(0, endIdx);

    // Find recommendation marker inside this question block (outside fences)
    let recStart = -1;
    for (let j = 0; j < contentLines.length; j++) {
      if (!contentLines[j].inFence && RECOMMENDATION_RE.test(contentLines[j].text)) {
        recStart = j;
        break;
      }
    }

    const { title, bodyFirstLine } = splitQuestionHeaderRest(hit.rest);
    const bodyParts: string[] = [];
    if (bodyFirstLine) bodyParts.push(bodyFirstLine);

    let recommendation = "";
    let callout: string | undefined;

    if (recStart >= 0) {
      for (let j = 0; j < recStart; j++) {
        bodyParts.push(contentLines[j].text);
      }
      const firstRecMatch = RECOMMENDATION_RE.exec(contentLines[recStart].text);
      const recRawLines = [firstRecMatch ? firstRecMatch[1] : "", ...contentLines.slice(recStart + 1).map((l) => l.text)];

      if (isLast) {
        const split = splitTrailingOutro(recRawLines, streaming);
        recommendation = split.recommendation;
        outro = split.outro;
      } else {
        // Check if a blockquote callout (e.g. `> 🧠 From Hindsight memory...`) sits between this rec and next question
        let quoteIdx = -1;
        for (let k = 1; k < recRawLines.length; k++) {
          if (recRawLines[k].trim().startsWith(">") && recRawLines[k - 1].trim() === "") {
            quoteIdx = k;
            break;
          }
        }
        if (quoteIdx > 0) {
          recommendation = recRawLines.slice(0, quoteIdx).join("\n").trim();
          callout = recRawLines.slice(quoteIdx).join("\n").trim();
        } else {
          recommendation = recRawLines.join("\n").trim();
        }
      }
    } else {
      for (const line of contentLines) {
        bodyParts.push(line.text);
      }
    }

    const rawBody = bodyParts.join("\n").trim();
    const { body, options } = extractOptions(rawBody);
    const recommendedOption = detectRecommendedOption(recommendation, options);

    questions.push({
      id: hit.id,
      title: title || hit.id,
      body,
      options,
      recommendedOption,
      recommendation,
      ...(callout ? { callout } : {}),
    });
  }

  // Deduplicate accidental duplicate IDs cleanly (preserve first exact ID; append suffix only if duplicated)
  const seenIds = new Map<string, number>();
  const normalizedQuestions = questions.map((q) => {
    const count = seenIds.get(q.id) ?? 0;
    seenIds.set(q.id, count + 1);
    return count === 0 ? q : { ...q, id: `${q.id}_${count + 1}` };
  });

  // Final sanity check on non-streaming messages: avoid hijacking a random single-emoji mention with no content
  if (!streaming && normalizedQuestions.length === 1) {
    const only = normalizedQuestions[0];
    if (!only.recommendation && !only.body && only.options.length === 0) return null;
  }

  return {
    roundId: computeRoundId(normalizedQuestions, messageId),
    roundLabel,
    intro,
    questions: normalizedQuestions,
    outro,
    rawMarkdown: rawText,
    streaming,
  };
}
