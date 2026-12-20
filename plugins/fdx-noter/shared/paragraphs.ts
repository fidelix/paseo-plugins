/**
 * Splits an assistant reply into paragraphs for the attachment picker. A blank
 * line ends a paragraph, except inside a fenced code block.
 */
export function splitParagraphs(markdown: string): string[] {
  const paragraphs: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    const text = current.join("\n").trim();
    if (text) paragraphs.push(text);
    current = [];
  };
  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1] ?? null;
    if (fence) {
      current.push(line);
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (marker) {
      fence = marker;
      current.push(line);
      continue;
    }
    if (line.trim() === "") flush();
    else current.push(line);
  }
  flush();
  return paragraphs;
}

/** A short stable id for a paragraph, so the picker toggles the same item. */
export function paragraphKey(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** Paseo inlines notifications to agents as `<paseo-…>` elements; they are not reply text. */
export function withoutPaseoMarkup(text: string): string {
  return text.replace(/<(paseo-[\w-]+)\b[^>]*\/>/g, "").replace(/<(paseo-[\w-]+)\b[^>]*>[\s\S]*?<\/\1>/g, "");
}

/** A fenced paragraph travels as code, keeping its fence; anything else as a quote. */
export function asQuote(paragraph: string): { quote: string; code: { language: string | null } | null } {
  const fence = /^(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)\n?\1\s*$/.exec(paragraph.trim());
  if (!fence) return { quote: paragraph, code: null };
  return { quote: fence[3]!, code: { language: fence[2]!.trim() || null } };
}
