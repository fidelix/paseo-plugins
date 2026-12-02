# FDX Lifecycle

Lets agents report where their work stands, for the FDX Sidebar and for you:

- `set_workspace_context` tags the workspace with a domain and a stage
- `wrap_up` closes the work with a card in the conversation

## Domain and stage

Agents in a workspace get `set_workspace_context`. They call it once they know what the task is
about, and again when the stage changes:

- `domain`: the product or system area, as a kebab-case id (`billing`, `e2e-ci`). Agents are
  told the domains already in use in the project so they reuse them.
- `stage`: `ideation`, `implementation`, `review`, `ci` or `post`. `wrap_up` sets `post`.
- `stageDetail`: up to 24 characters shown beside the stage, like `CI 3/4`.
- `workspaceId`: lets an agent classify a workspace below its own, for example to put a
  sub-task in another domain.

Values land in the workspace's `fdx.*` metadata, as defined by the contract in
`plugins/fdx-sidebar/shared/metadata-keys.ts` (copied here as `shared/fdx-contract.ts`; a test
fails when the two differ). Agent writes use source `agent`, so they never overwrite a domain or
stage you set in the sidebar (`user`) or a workflow set (`workflow`).

A repository can declare its domains and stages in `.paseo/fdx.json`; agents then may only use
those ids. See the FDX Sidebar README for the format.

## Wrap-up

Every agent gets a `wrap_up` tool. When an agent has finished its work end to end, it calls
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

The latest wrap-up and what you did with it live in the agent's metadata under `fdx.wrapUp`
(`FDX_AGENT_METADATA_KEYS.wrapUp` in the contract):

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
