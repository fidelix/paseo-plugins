# CIR-009: Note field, reactions, dictation and notes in the composer

- Date: 2026-12-20
- Decision: [ADR-019](../adr/ADR-019-note-field-labels-dictation-and-composer-rows.md)

## Intent

Make a note in one step from a selection, react with a thumb, tag with a label, talk instead of typing, and see every note in the message box before sending.

## Expected behavior

- GIVEN "Open the note field right away" is on, WHEN the user selects reply text with the mouse, THEN a one-line note field opens below the selection with focus. Enter adds the note, Escape closes it, Cmd+C with nothing selected in the field copies the selected reply text.
- GIVEN the option is off, WHEN the user selects text, THEN the bar shows; typing a character opens the field with that character, Space opens it and starts dictation.
- GIVEN the field is empty, WHEN the user presses a thumb or Alt+digit, THEN the note is saved with that label at once. With text, images or dictation in progress the label only tags the note.
- GIVEN the thumbs, WHEN the pointer is over the thumb, THEN the other thumb appears beside it with an opacity and transform transition.
- GIVEN dictation is on, WHEN the user presses Space in an empty field or the mic, THEN recording starts; Space again, a pause or typing stops it and the transcript is appended. Nothing heard shows "Didn't hear anything." The meter causes no layout.
- GIVEN auto-save is on, WHEN a dictation produces text, THEN the note saves after a 1.8 s countdown that any key cancels; a click away saves a started note.
- GIVEN "move the cursor to the message box" is on, WHEN a note is added, THEN the composer gets focus.
- GIVEN an image is pasted into the field, THEN it is saved on the daemon and listed; the note sends `Image: <path>`.
- GIVEN notes in a desktop or web composer with "list notes" on, THEN a list above the text shows number, label, passage and comment, with edit, jump and remove on hover; the tray is hidden when it holds only those notes.
- Highlights and badges use green for thumbs up, red for thumbs down, violet for other labels.

## Constraints

- No Paseo node is modified; the list is a node of ours placed before the tray.
- All Paseo selectors stay in `client/dom/host.ts`.
- Labels are edited in the plugin settings as `emoji text | instruction`, up to ten.

## Verification

- `npm run typecheck`, `npm test` (unit tests for labels, agent format, draft rules).
- A headless Chrome harness drove the real client runtime against a page with Paseo 0.22.1's composer and chat markup and a mock plugin client: selection, Enter, Alt+digits, thumb hover, label tag, image paste, dictation with a fake microphone (0 layouts during 1 s of recording), auto-save, focus move, click-away, bar mode with type-to-start, composer list, edit from a row, and a mixed tray.
