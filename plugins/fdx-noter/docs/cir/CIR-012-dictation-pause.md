# CIR-012: Configurable dictation pause

## Intent
Allow short thinking pauses without ending a note.

## Behavior
- GIVEN speech in either dictation mode, WHEN silence lasts for the configured duration (default 5 seconds), THEN recording stops and transcription proceeds.
- GIVEN a recording, WHEN Space is pressed, THEN recording stops immediately even if the note already contains text.

## Constraints and decision
The preference MUST NOT change the initial no-speech timeout, recording cap or auto-save. Use a single host setting for both modes and ignore repeated Space keydown events during recording.

2026-12-21
