# FDX Lifecycle

Lets agents report where their work stands, for the FDX Sidebar and for you:

- `set_workspace_context` tags the workspace with a domain and a stage
- `wrap_up` closes the work with a card in the conversation

## Domain and stage

Agents in a workspace get `set_workspace_context`. They call it once they know what the task is
about:

- `domain`: the product or system area, as a kebab-case id (`billing`, `e2e-ci`). Agents are
  told the domains already in use in the project so they reuse them.
- `workspaceId`: lets an agent classify a workspace below its own, for example to put a
  sub-task in another domain.

Stage tracking (`stage` and `stageDetail`, plus `wrap_up` moving the workspace to `post`) is
optional and **off by default**. Enable **Track lifecycle stage** in **Settings > Plugins > FDX
Lifecycle** if you want agents to update the 5-stage progress bar (`ideation`, `implementation`,
`review`, `ci`, `post`).

A new child workspace starts in its parent's domain, with source `derived`, so the parent agent,
the child's agent, a workflow or you can move it.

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
- **Done, Archive**, which archives the agent; in a worktree with no other agent it archives the
  workspace, with **Archive agent** beside it to keep the worktree

Once the agent moves on (you send another prompt, or you sent follow-ups), the card collapses to
one line. Tap it to read it again.

Archiving a workspace warns you when an agent there has not finished the follow-ups you sent from its
card (Paseo 0.22 or later). You can still archive anyway. Scheduled and automatic archiving also stops
at the warning.

## Install

```bash
paseo plugin add git:fidelix/paseo-plugins:plugins/fdx-lifecycle
```

## How agents learn to call it

The plugin attaches its tools to every agent that is not a background helper, through the
`agent.open.before` hook. The rules for when to call each tool live in its description, and only
there. `wrap_up` may be called only when the task meets its definition of done: delivered and
verified, committed and pushed, and nothing waiting on the user (no question, decision, offer, or
open PR, MR or ticket for them to act on).

Claude Code defers MCP tools behind tool search and lists them by name only, so Claude agents also
get a one-line pointer to each tool in the system prompt. Other providers load the descriptions
upfront and get no system prompt. The tools are marked `alwaysLoad`; once Paseo supports it
(getpaseo/paseo#11802), Claude keeps the descriptions loaded too and the pointer can go.

## Git check

`wrap_up` checks git in the agent's working directory and in every repo it lists in `repos`. It
refuses while the agent's own changes are uncommitted or unpushed. Changes that were already there
when the agent was created are recorded then and left out. An agent the user told to leave changes
uncommitted passes `keepUncommitted` with the user's words, which the card shows. Outside a git
repository the check is skipped.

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
