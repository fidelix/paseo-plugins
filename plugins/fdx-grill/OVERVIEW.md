FDX Grill gives Paseo agents a dedicated `grill_round` tool so grill rounds always render as structured interactive cards — where you pick options, add optional notes, and send ultra-compact answers or JSON back with your next prompt.

## How it works

- Registers the `grill_round` agent tool on interactive Paseo agents along with a focused system instruction telling agents to call `grill_round` **only** when actively grilling (running a grilling session, a `grilling` skill round, `/grill`, or a structured round of numbered Q1/Q2/... design-tree decisions with recommendations) — never during normal chat or status updates.
- Appends each completed `grill_round` call as a first-class plugin timeline card when the turn finishes (`agent.turn.after`) so it stays visible below the agent's reply even when Paseo's `Collapse turns` display mode folds tool calls.
- Includes an explicit `/grill [topic]` slash command and a **FDX Grill: Start grill round** Command Center item (`Cmd+K` / `Ctrl+K`) to start a grill round immediately in any agent chat.
- Select a row to answer immediately. Select it again to remove the choice and keep any note.
- Choose **Note** to add context or give a custom answer without selecting an option.
- Whatever you fill in automatically attaches to that agent's composer as a `Grill` resource attachment, riding along with your next prompt. You can also click **Send** directly from the card, **Insert in prompt**, or inspect and send from the `Grill · N/M` composer pill.
- Notifies you when a sub-agent asks a round, which Paseo does not announce. For other agents Paseo already says the agent finished, so you get one reminder if the round is still unanswered after 10 minutes. Mute them in **Settings > Notifications**.
- `Q2` in a reply jumps to that question (Paseo 0.23 or later, desktop and web).
- Supports two output formats switchable right in the card header or Settings:
  - **Compact** (default): `Q34 - A`, `Q35 - B (note)`, `Q36 - 30 days`
  - **JSON**: `{ "Q34": "A", "Q35": { "choice": "B", "note": "..." }, "Q36": "30 days" }`

## Setup

- Requires Paseo 0.20.0 or later on the daemon and the app.
- Works out of the box across Claude, Codex, Cursor SDK, and other Paseo providers.
- Open **Settings > Plugins > FDX Grill** to change default answer format, auto-collapse of completed questions, and auto-attach behavior.
- The interface is in English.

## Data access

- Injects the `grill_round` tool and a short grilling-only system prompt rule into interactive agents via `agent.open.before`.
- Uses `agent.turn.after` on the daemon to append the interactive card to the agent's timeline, and `agent.turn.before` to retire unanswered grill cards as `superseded` when you move the conversation on (messages from Paseo or other agents leave the round open), storing round status in `agent.metadata` (`fdxGrill.active`, `fdxGrill.submitted`).
- Stores preferences (`outputFormat`, `autoCollapseAnswered`, `autoAttachToPrompt`) per device via Paseo plugin settings.
- Contacts no external service outside Paseo and performs no background LLM calls.
