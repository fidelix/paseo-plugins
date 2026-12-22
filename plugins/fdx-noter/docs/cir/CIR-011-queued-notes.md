# CIR-011: Keep queued notes visible

## Intent
Show the notes sent with a queued message even when the agent was busy for several minutes.

## Behavior
- GIVEN a queued note, WHEN dispatch happens after 112 seconds and the plugin has reloaded, THEN its message retains the original note even if another quote has the same title.
- GIVEN a withdrawn message, WHEN its chips return, THEN its notes are available in the composer again.

## Constraints and decision
The plugin MUST NOT change the prompt or dispatch messages. Use queue IDs instead of extending approximate title matching (ADR-020).

2026-12-21
