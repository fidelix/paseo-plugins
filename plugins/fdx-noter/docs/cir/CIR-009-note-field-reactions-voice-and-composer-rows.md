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
- In the Paseo 0.22.1 web app with `agent-browser`, on a host pair where both hosts run the plugin: selection opens a 300 px field on one line that widens to 360 px and grows to four lines as you type; Enter adds a note; the hidden thumb appears on hover and saves a reaction on an empty field; a label from the menu tags a typed note; notes survive a reload; the composer list shows four rows and scrolls; the tray stays hidden when Paseo collapses five notes into a summary line. Alt+digit on web switches workspaces, as documented.
- Transcription: the server handler returned the spoken sentence for WAV and WebM/Opus audio against the configured OpenAI-compatible service.
