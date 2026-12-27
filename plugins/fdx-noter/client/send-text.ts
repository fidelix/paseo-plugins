/**
 * Paseo drops a queued message from the chat when its text is empty, and any
 * such message on reload. A message made only of notes therefore gets one short
 * line of text as it is sent. No DOM here, so it runs under `node --test`.
 */

type Phrase = (count: number) => string;

/** Counts past this are never recognized as ours; no message holds so many notes. */
const MAX_NOTES = 200;

/** Whether `text` is the line `phrase` writes, for any number of notes. */
export function isNotesText(text: string, phrase: Phrase): boolean {
  const value = text.trim();
  const count = Number(/\d+/.exec(value)?.[0] ?? 1);
  return value !== "" && count <= MAX_NOTES && value === phrase(count);
}

/** The line to send, or null when the user wrote something or there are no notes. */
export function notesText(text: string, notes: number, phrase: Phrase): string | null {
  if (notes < 1 || (text.trim() && !isNotesText(text, phrase))) return null;
  return phrase(notes);
}
