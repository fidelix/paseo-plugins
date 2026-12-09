FDX Grill turns numbered grill rounds in agent conversations into fast, interactive cards where you check off recommendations, pick options, type inline notes, and send ultra-compact answers or JSON with your next prompt.

## How it works

- Detects grill rounds automatically in assistant messages (including live streaming), supporting standard `❓ **Q1** - **Title**: ... ➡️ recommendation` Markdown rounds as well as fenced ```` ```grill ```` JSON blocks.
- Includes an explicit `/grill [topic]` slash command and a **FDX Grill: Start grill round** Command Center item (`Cmd+K` / `Ctrl+K`) to trigger a formatted grill round in any agent chat.
- Extracts multiple-choice options (`(a)`/`(b)`/`(c)`, `A)`/`B)`, `- **A** —`, `Option A`) into clickable option pills and highlights the recommended option when detected.
- Checking a question's checkbox (or picking an option) gives it a calm completed appearance and optionally compacts it to a single green summary row so remaining questions stand out.
- Every open question includes an inline observation input so you can type caveats or custom answers without opening a modal.
- Whatever you fill in automatically attaches to that agent's composer as a `Grill` resource attachment, riding along with your next prompt. You can also click **Send** directly from the card, **Insert in prompt**, or inspect and send from the `Grill · N/M` composer pill.
- Supports two output formats switchable right in the card header or Settings:
  - **Compact** (default): `Q34 - A`, `Q35 - B (note)`, `Q36 - OK`
  - **JSON**: `{ "Q34": "A", "Q35": { "choice": "B", "note": "..." }, "Q36": "agree" }`

## Setup

- Requires Paseo 0.20.0 or later on the daemon and the app.
- Works out of the box with no extra agent prompts or tools.
- Open **Settings > Plugins > FDX Grill** to change default answer format, auto-collapse of completed questions, and auto-attach behavior.
- Available in English and Portuguese (Brazil).

## Data access

- Reads assistant timeline messages on the client to recognize and render grill rounds.
- Uses `agent.turn.before` and `agent.turn.after` hooks on the daemon to mark active and completed grill rounds in `agent.metadata` (`fdxGrill.active`, `fdxGrill.submitted`).
- Stores preferences (`outputFormat`, `autoCollapseAnswered`, `autoAttachToPrompt`) per device via Paseo plugin settings.
- Contacts no external service outside Paseo and performs no background LLM calls.
