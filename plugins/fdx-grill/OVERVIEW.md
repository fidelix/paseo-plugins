FDX Grill gives Paseo agents a dedicated `grill_round` tool so grill rounds always render as structured interactive cards — where you check off agreed recommendations, pick options, type inline notes, and send ultra-compact answers or JSON back with your next prompt.

## How it works

- Registers the `grill_round` agent tool on interactive Paseo agents along with a focused system instruction telling agents to call `grill_round` **only** when actively grilling (running a grilling session, a `grilling` skill round, `/grill`, or a structured round of numbered Q1/Q2/... design-tree decisions with recommendations) — never during normal chat or status updates.
- Appends each completed `grill_round` call as a first-class plugin timeline card when the turn finishes (`agent.turn.after`) so it stays visible below the agent's reply even when Paseo's `Collapse turns` display mode folds tool calls.
- Includes an explicit `/grill [topic]` slash command and a **FDX Grill: Start grill round** Command Center item (`Cmd+K` / `Ctrl+K`) to start a grill round immediately in any agent chat.
- Checking a question's checkbox (or picking an option) gives it a calm completed appearance and optionally compacts it to a single green summary row so remaining questions stand out.
- Every open question includes an inline observation input so you can type caveats or custom answers without opening a modal.
- Whatever you fill in automatically attaches to that agent's composer as a `Grill` resource attachment, riding along with your next prompt. You can also click **Send** directly from the card, **Insert in prompt**, or inspect and send from the `Grill · N/M` composer pill.
- Supports two output formats switchable right in the card header or Settings:
  - **Compact** (default): `Q34 - A`, `Q35 - B (note)`, `Q36 - OK`
  - **JSON**: `{ "Q34": "A", "Q35": { "choice": "B", "note": "..." }, "Q36": "agree" }`

## Setup

- Requires Paseo 0.20.0 or later on the daemon and the app.
- Works out of the box across Claude, Codex, Cursor SDK, and other Paseo providers.
- Open **Settings > Plugins > FDX Grill** to change default answer format, auto-collapse of completed questions, and auto-attach behavior.
- Available in English and Portuguese (Brazil).

## Data access

- Injects the `grill_round` tool and a short grilling-only system prompt rule into interactive agents via `agent.open.before`.
- Uses `agent.turn.after` on the daemon to append the interactive card to the agent's timeline, and `agent.turn.before` to retire unanswered grill cards as `superseded` when the conversation moves on, storing round status in `agent.metadata` (`fdxGrill.active`, `fdxGrill.submitted`).
- Stores preferences (`outputFormat`, `autoCollapseAnswered`, `autoAttachToPrompt`) per device via Paseo plugin settings.
- Contacts no external service outside Paseo and performs no background LLM calls.
