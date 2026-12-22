# CIR-014: Keep notes inside the chat on scroll

## Intent
Keep the prompt and its controls usable as the selected passage moves.

## Behavior
- GIVEN a note near the composer, WHEN scrolling leaves too little room below the selection, THEN the note flips above it.
- GIVEN an empty note, WHEN its anchor scrolls out of view, THEN it closes.

## Constraints and decision
Placement uses the chat viewport and composer branch rather than the window. Scrolling MUST NOT discard an in-progress draft or interrupt recording.

2026-12-21
