import type { PluginAttachmentItem } from "@getpaseo/plugin";
import { previewFromAgentText, previewFromAnnotation } from "./preview-plan.ts";
import type { Annotation } from "./store.ts";

export const UNDO_MS = 5000;

/** When a draft outlives its anchor, preserve the serialized quote and context.
 * A literal Comment: inside a code fence belongs to the quote. */
export function draftParts(text: string) {
  const fence = /^\[Note \d+\][^\n]*\n(\x60{3,})[^\n]*\n/.exec(text);
  const start = fence ? text.indexOf("\n" + fence[1], fence[0].length) : 0;
  const marker = /\nComment:[ \n]/g;
  marker.lastIndex = start < 0 ? text.length : start;
  const match = marker.exec(text);
  return match ? { body: text.slice(0, match.index), comment: text.slice(marker.lastIndex) }
    : { body: text, comment: "" };
}

export function rewriteDraft(text: string, comment: string) {
  const { body } = draftParts(text);
  return comment ? body + (comment.includes("\n") ? "\nComment:\n" : "\nComment: ") + comment : body;
}

export function popoverPlan(items: readonly PluginAttachmentItem[], source: string,
  lookup: (id: string) => Annotation | undefined, expiresAt = 0, now = Date.now()) {
  const rows = items.map(item => {
    const annotation = item.identifier === "¶" ? undefined : lookup(item.id);
    const label = source + " " + item.identifier;
    const data = annotation ? previewFromAnnotation(annotation, label)
      : previewFromAgentText(item.text ?? "", label) ?? { label, quote: item.title, code: false, comment: "" };
    const numbered = item.identifier !== "¶";
    if (numbered && !annotation) data.comment = draftParts(item.text).comment;
    return { item, annotation, numbered, ...data };
  });
  const undo = expiresAt > now;
  return { rows, undo, visible: rows.length > 0 || undo };
}
