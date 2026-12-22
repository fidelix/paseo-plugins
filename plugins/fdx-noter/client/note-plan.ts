import { sameLabel, type NoteLabel } from "../shared/labels.ts";
import { normalizeComment } from "./edit-plan.ts";

/** What the note field holds. No DOM here, so it runs under `node --test`. */
export interface NoteDraft {
  comment: string;
  label: NoteLabel | null;
  images: readonly string[];
}

export const MAX_IMAGES = 4;

/** Flip away from the composer or header, then constrain tall selections to the chat. */
export function noteTop(anchor: { top: number; bottom: number }, height: number,
  bounds: { top: number; bottom: number }, prefer: "above" | "below", gap: number): number {
  const min = bounds.top + gap;
  const max = bounds.bottom - height - gap;
  const above = anchor.top - height - gap;
  const below = anchor.bottom + gap;
  const useAbove = prefer === "above" ? above >= min || below > max : below > max && above >= min;
  return Math.max(min, Math.min(max, useAbove ? above : below));
}

export function toggleLabel(current: NoteLabel | null, pressed: NoteLabel): NoteLabel | null {
  return sameLabel(current, pressed) ? null : pressed;
}

export function hasContent(draft: NoteDraft): boolean {
  return normalizeComment(draft.comment) !== "" || draft.label !== null || draft.images.length > 0;
}

export function isDraftDirty(original: NoteDraft, draft: NoteDraft): boolean {
  return (
    normalizeComment(original.comment) !== normalizeComment(draft.comment) ||
    !sameLabel(original.label, draft.label) ||
    original.images.length !== draft.images.length ||
    original.images.some((image, index) => draft.images[index] !== image)
  );
}

/**
 * A label pressed on a new note with nothing else in it is a reaction: it
 * saves at once. With text, images or dictation going on, it only tags.
 */
export function labelPressSaves(mode: "card" | "edit", draft: NoteDraft, busy: boolean): boolean {
  return mode === "card" && !busy && normalizeComment(draft.comment) === "" && draft.images.length === 0 && draft.label !== null;
}

/** Joins dictated text onto what is already typed. */
export function appendDictation(current: string, dictated: string): string {
  const text = dictated.trim();
  if (!text) return current;
  if (!current.trim()) return text;
  return /\s$/.test(current) ? current + text : `${current} ${text}`;
}

/** What a click outside the field does with a draft. */
export function clickAway(dirty: boolean, autoSave: boolean): "close" | "keep" | "save" {
  if (!dirty) return "close";
  return autoSave ? "save" : "keep";
}
