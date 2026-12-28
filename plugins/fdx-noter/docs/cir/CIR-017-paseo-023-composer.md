# CIR-017: Notes work with the Paseo 0.23 message box

## Intent
Keep the notes list readable and notes sending correctly in Paseo 0.23, while still supporting older apps.

## Cause
Paseo 0.23 replaced the message box's `<textarea>` with a rich-text element. Noter looked only for a textarea. Without one it took its colors from the surrounding box, which inherits black, so notes were black on the dark themes. It also stopped adding the line that keeps notes-only messages in the chat (CIR-016).

## Behavior
- GIVEN Paseo 0.23 in a dark or light theme, WHEN a note is added, THEN its text uses the message box's text color.
- GIVEN notes and an empty message box, WHEN the user sends or queues, THEN CIR-016 applies as before.
- GIVEN a message box holding only a file or command pill, THEN it does not count as empty.
- GIVEN an anchor whose text color is too close to its background, THEN Noter uses a readable default.

## Dictation
The transcription request now follows Paseo 0.23's rules. A speech server chosen in the settings no longer receives the host's own OpenAI key, a compatible server may have no key, and OpenAI's retiring models are replaced by `gpt-transcribe`.

Not covered: iOS and Android.

2026-12-28
