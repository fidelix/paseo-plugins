# FDX Grill

Turns grill rounds in Paseo conversations into deterministic, interactive cards via a dedicated `grill_round` agent tool:

- **Native `grill_round` agent tool + strict grilling-only instruction**: agents call `grill_round` with a Zod-validated schema whenever they are actively grilling (never during normal chat), eliminating fragile Markdown regex parsing and agent formatting drift.
- **1-click agree checkboxes** that turn answered questions into calm completed rows
- **Clickable option pills (`A`, `B`, `C`)** with the recommended option highlighted
- **Inline observation inputs** right inside each question for quick caveats or custom answers
- **Automatic next-prompt attachment**: filled answers sync live to a `Grill` attachment in the composer so your next prompt carries them automatically (plus direct **Send** and **Insert in prompt** buttons and a `Grill · N/M` composer pill)
- **Ultra-compact or JSON output**:
  - Compact: `Q34 - A`, `Q35 - B (note)`, `Q36 - OK`
  - JSON: `{ "Q34": "A", "Q35": { "choice": "B", "note": "..." }, "Q36": "agree" }`

## Triggering a round

- **Natural grilling**: whenever you ask an agent to grill you (or invoke a `grilling` skill), the injected system prompt tells it to call `grill_round` instead of writing Markdown prose.
- **Explicit**: run `/grill [topic]` in any agent composer, or open Command Center (`Cmd+K` / `Ctrl+K`) and run **FDX Grill: Start grill round**.

## Develop

```bash
npm install
npm run typecheck
npm test
paseo plugin install "$PWD"
```
