# FDX Lifecycle

Gives every agent a `wrap_up` tool. When an agent has finished its work end to end, it calls
`wrap_up` instead of writing a closing summary, and the conversation shows a card:

- a one-line headline of what is now true
- what got done
- possible follow-ups as a checklist; **Do N follow-ups** sends the picked ones back to the agent
- caveats and links (PRs, dashboards)
- **Done, Archive**, which archives the agent

Once the agent moves on (you send another prompt, or you sent follow-ups), the card collapses to
one line. Tap it to read it again.

## Install

```bash
paseo plugin add git:fidelix/paseo-plugins:plugins/fdx-lifecycle
```

## How agents learn to call it

The plugin attaches `wrap_up` to every agent that is not a background helper, through the
`agent.open.before` hook. The tool description says when to call it, so it works on every
provider. On providers other than Cursor the plugin also appends a short instruction to the
system prompt. Cursor's SDK only accepts a system prompt that replaces its own, so Cursor agents
rely on the tool description alone.

## Housekeeping guard

`wrap_up` runs `git status` in the agent's working directory first. It refuses, and tells the
agent what is left, when there are uncommitted changes or commits not pushed to the branch's
upstream. An agent that leaves work behind on purpose passes `leftoverReason`, which the card
shows as a warning. Outside a git repository the check is skipped.

## Data

The latest wrap-up and what you did with it live in the agent's metadata under `fdx.wrapUp`:

```ts
{ id: string; status: "ready" | "continued" | "superseded"; at: string /* ISO time */ }
```

`ready` keeps the card's buttons live. `continued` means you sent follow-ups from the card.
`superseded` means a new turn started some other way.

## Develop

```bash
npm install
npm run typecheck
npm test
paseo plugin install "$PWD"
```
