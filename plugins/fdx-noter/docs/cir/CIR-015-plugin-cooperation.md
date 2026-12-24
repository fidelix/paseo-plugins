# CIR-015: Notes on FDX Grill questions

## Intent
Let another plugin's row be quoted, and let a plugin that sends past the composer take the waiting notes along.

## Behavior
- GIVEN a row part marked `data-annotatable="true"`, WHEN text in it is selected, THEN the note field opens as on a reply.
- GIVEN `data-annotatable-section`, WHEN the note is sent, THEN the agent reads it as `Section:`, whatever the quote length.
- GIVEN waiting notes, WHEN Grill sends its answers, THEN the notes go as attachments of the same message and are pinned to its ID.
- GIVEN that send fails, THEN the notes return to the composer.

## Constraints and decision
Extends [ADR-017](../adr/ADR-017-timeline-plugin-rows-and-multi-root-anchoring.md): `assistant-message` still wins, and unmarked rows behave as before. A selection across two marked parts opens no note, but can be copied. The bridge is `globalThis.__fdxNoterBridge_v1.take(agentId, messageId)`; both plugins MUST work without the other.

2026-12-22
