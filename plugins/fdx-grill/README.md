# FDX Grill

Enriches grill rounds in Paseo conversations with fast, scannable interactive cards:

- **1-click agree checkboxes** that turn answered questions into calm completed rows
- **Clickable option pills (`A`, `B`, `C`)** auto-extracted from `(a)/(b)` or `A)/B)` choices, highlighting the recommended option
- **Inline observation inputs** right inside each question for quick caveats or custom answers
- **Automatic next-prompt attachment**: filled answers sync live to a `Grill` attachment in the composer so your next prompt carries them automatically (plus direct **Send** and **Insert in prompt** buttons and a `Grill · N/M` composer pill)
- **Ultra-compact or JSON output**:
  - Compact: `Q34 - A`, `Q35 - B (note)`, `Q36 - OK`
  - JSON: `{ "Q34": "A", "Q35": { "choice": "B", "note": "..." }, "Q36": "agree" }`

## Triggering a round

- **Automatic**: renders whenever an assistant message uses standard grilling rounds (`❓ **Q1** - **Title**: ... ➡️ recommendation`) or fenced ```` ```grill ```` JSON blocks, including while streaming.
- **Explicit**: run `/grill [topic]` in any agent composer, or open Command Center (`Cmd+K` / `Ctrl+K`) and run **FDX Grill: Start grill round**.

## Develop

```bash
npm install
npm run typecheck
npm test
paseo plugin install "$PWD"
```
