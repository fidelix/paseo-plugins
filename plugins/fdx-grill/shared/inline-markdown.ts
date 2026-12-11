export type InlineToken =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "bold"; readonly children: readonly InlineToken[] }
  | { readonly kind: "italic"; readonly children: readonly InlineToken[] }
  | { readonly kind: "strike"; readonly text: string }
  | { readonly kind: "link"; readonly label: string; readonly url: string };

/**
 * Returns true when `markdown` is a single inline paragraph (bold, italic, inline code, links,
 * strike) that can be rendered compactly without `<Markdown>`'s tall chat-prose margins.
 * Multi-block structures (fenced code, headings, lists, blockquotes, tables, multiple paragraphs)
 * return false so callers fall back to `<Markdown>`.
 */
export function isSimpleInlineMarkdown(markdown: string): boolean {
  const trimmed = markdown.trim();
  if (!trimmed) return true;
  if (trimmed.includes("```")) return false;
  if (/\n\s*\n/.test(trimmed)) return false;
  if (/^(?:#{1,6}\s|>\s?|\|)/m.test(trimmed)) return false;
  if (/^\s*(?:[-*+]|\d+\.)\s/m.test(trimmed)) return false;
  if (/^\s*(?:---+|_{3,}|\*{3,})\s*$/m.test(trimmed)) return false;
  return true;
}

const INLINE_PATTERN =
  /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^\n]+?)\*\*|~~([^\n]+?)~~|\*(?!\s)([^\n*]+?)(?<!\s)\*/g;

/**
 * Parses simple inline markdown into structured tokens.
 * Backtick spans match first so underscores/stars inside identifiers (e.g. `client_credentials`)
 * are never misinterpreted as emphasis; bold/italic recursively parse nested inline code.
 */
export function parseInlineMarkdown(input: string, depth = 0): InlineToken[] {
  const text = depth === 0 ? input.trim() : input;
  if (!text) return [];
  if (depth >= 3) return [{ kind: "text", text }];

  const tokens: InlineToken[] = [];
  const regex = new RegExp(INLINE_PATTERN.source, "g");
  let cursor = 0;

  for (const match of text.matchAll(regex)) {
    const start = match.index ?? 0;
    if (start > cursor) {
      tokens.push({ kind: "text", text: text.slice(cursor, start) });
    }
    if (match[1] !== undefined) {
      tokens.push({ kind: "code", text: match[1] });
    } else if (match[2] !== undefined && match[3] !== undefined) {
      tokens.push({ kind: "link", label: match[2], url: match[3] });
    } else if (match[4] !== undefined) {
      tokens.push({ kind: "bold", children: parseInlineMarkdown(match[4], depth + 1) });
    } else if (match[5] !== undefined) {
      tokens.push({ kind: "strike", text: match[5] });
    } else if (match[6] !== undefined) {
      tokens.push({ kind: "italic", children: parseInlineMarkdown(match[6], depth + 1) });
    }
    cursor = start + match[0].length;
  }

  if (cursor < text.length) {
    tokens.push({ kind: "text", text: text.slice(cursor) });
  }
  return tokens;
}
