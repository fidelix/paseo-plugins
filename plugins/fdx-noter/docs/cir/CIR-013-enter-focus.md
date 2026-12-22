# CIR-013: Return to the prompt on Enter

## Intent
Resume typing a prompt immediately after confirming a note.

## Behavior
- GIVEN a new or edited note, WHEN Enter confirms it successfully, THEN focus returns to that agent's composer, regardless of the optional focus setting.
- GIVEN active dictation, WHEN Enter is pressed, THEN wait for transcription and save before moving focus.

## Constraints and decision
Shift+Enter MUST keep inserting a newline. Errors MUST NOT move focus to the composer. Other submission methods retain their existing focus policy.

2026-12-21
