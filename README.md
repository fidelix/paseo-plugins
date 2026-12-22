# paseo-plugins

Personal Paseo plugin monorepo. Each directory under `plugins/` is an
independent plugin with its own `paseo-plugin.json` manifest, `package.json`,
and git history (imported with history preserved).

Install one plugin from this repo with a `git:` source and its folder:

```bash
paseo plugin add git:fidelix/paseo-plugins:plugins/cursor-sdk
```

## Plugins

| Directory | Plugin ID | Description |
| --- | --- | --- |
| `plugins/cursor-sdk` | `cursor-sdk` | Cursor SDK: Cursor's coding agent through the official Cursor SDK, with the live model catalog, per-model reasoning effort, Fast mode, and automatic retry on rate limits |
| `plugins/fdx-sidebar` | `fdx-sidebar` | FDX Sidebar: project switcher, domains, 5-stage workspace track, Orca-style workspace hierarchy, and hover details across multiple hosts |
| `plugins/fdx-lifecycle` | `fdx-lifecycle` | Agents close their work with a card in the conversation: what got done, follow-ups to pick and send back, and Done, Archive |
| `plugins/fdx-grill` | `fdx-grill` | Compact decision tables with single-click choices, optional notes, a `/grill` trigger and compact or JSON answers attached to your next prompt |
| `plugins/fdx-noter` | `fdx-noter` | Fork of Annotate: select reply text, react or leave a typed or spoken note, and send it with your next message |

See each plugin's own README for setup, limitations, and parity notes.
