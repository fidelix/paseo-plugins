# CIR-010: Native Copy on selected replies

## Intent
Keep the desktop Copy menu usable while annotating.

## Behavior
- GIVEN a selected reply and an open note, WHEN the user right-clicks or Control-clicks the passage, THEN Copy targets the passage and the draft stays open.
- GIVEN a selection in the note field, WHEN the user right-clicks it, THEN the field retains its own menu.

## Constraints
The plugin MUST NOT suppress the native menu or write to the clipboard on right-click.

## Decision
Restore the saved range on context press, before Electron builds its menu. Waiting until release is too late. Skip click-away and selection evaluation for this gesture.

## Date
2026-12-21
