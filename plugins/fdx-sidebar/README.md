# FDX Sidebar

A Paseo sidebar view built for multi-host agent workflows: project switcher, domains, 5-stage workspace lifecycle track, Orca-style workspace hierarchy, local agent drawers, and hover details across all your connected hosts.

<sub>Originally forked from [Sidebar+](https://github.com/finly/paseo-sidebar-plus) by finly, with ideas from [Project groups](https://github.com/topar12/paseo-project-groups), [Recent projects](https://github.com/gengjiawen/paseo-recent-projects), and [Needs you](https://github.com/multiplehats/paseo-needs-you).</sub>

![FDX Sidebar in Project mode with Needs you, Pinned, Project Switcher, Domains, nested child workspaces, and 2-line rows](assets/01-hero.png)

## Get started

Requires Paseo app 0.21.0+ and daemon 0.18.0+. Archive inspection requires a 0.22+ host and a compatible app.

1. Turn on **Enable plugins** in **Settings > Plugins**.
2. Install it:

   ```bash
   paseo plugin add git:fidelix/paseo-plugins:plugins/fdx-sidebar
   ```

3. Choose **FDX Sidebar** in **Settings > Sidebar**. Pick the default view there to switch back.

To remove a project shortcut, right-click or long-press its icon and choose **Unpin**. For the current project, you can also choose **Unpin** from the **⋯** menu. Your workspaces stay open.

## Display preferences

In **Display preferences**, drag a field before or after another field, or drop it on **Line 2** or **Line 3** to append it. Click to hide a field. Right-click or tap to choose a line or use the arrows to reorder fields. Undo the last change within five seconds or restore fields from **Hidden**. Search **More settings** for additional controls.

## Triage and shortcuts

Use **Ungrouped** to view families across projects in one list. **Priority** puts requests for input first. **Last status change** brings recent transitions to the top even after a long run. Pinned rows and saved manual positions keep their order. Turn off **Manual order** for fully automatic sorting. Workspaces without a project appear under **No project**.

The Command Center offers four actions while FDX Sidebar is mounted. Rebind them in **Settings > Shortcuts**. Mod is Command on macOS and Ctrl elsewhere.

| Shortcut | Action |
| --- | --- |
| Mod+Alt+Shift+L | Locate the active workspace |
| Mod+Alt+Shift+F | Focus sidebar search |
| Mod+Alt+Shift+C | Collapse sidebar sections |
| Mod+Alt+Shift+N | Open the next listed Needs you agent |

The hover card counts live background tasks separately from human requests. If the host blocks an archive with warnings, such as uncommitted changes, the workspace row shows them and offers **Archive anyway**. Progress also shows in the row. This can delete uncommitted changes. New warnings require confirmation. Retrying a project archive targets only failed items. When the host reports a retained folder, the sidebar shows the host, path and reason. Press the path to copy it.

## Upgrading from `better-sidebar`

When `fdx-sidebar` boots for the first time on a host that previously ran `better-sidebar`, it runs a one-time, non-destructive migration:

- Host-scoped settings (`display.json`, `groups.json`, `hierarchy.json`, `pinned-order.json`, `workspace-order.json`, `appearance.json`, `needs-you.json`) are copied from `<paseoHome>/plugin-settings/better-sidebar/` to `<paseoHome>/plugin-settings/fdx-sidebar/` if missing. The original `better-sidebar` directory is untouched.
- Legacy manual parent/detach overrides in `hierarchy.json` are migrated once into Paseo `workspace.metadata` (`fdx.parentWorkspaceId` and `fdx.detached: true`) without overwriting any existing `fdx.*` metadata.
- Device-only UI state (local filter selection and collapsed state) starts fresh under the new plugin id.

## Multiple hosts

Paseo renders a sidebar view once for all connected hosts but binds it to one host's copy of the plugin, the first by server id. Plugin settings with host scope live on that host only. FDX Sidebar keeps each synced document on the device, where Paseo stores them by plugin id regardless of host, and mirrors them to whichever host currently owns the view. Each copy carries an `updatedAt` stamp and the newer one wins, so a host that takes over receives your layout instead of replacing it, and edits from another device still arrive through the host.

It also follows each host's workspace feed (pull requests, checks, services, and `workspace.metadata`) on its own, retrying with backoff when a feed fails.

The same project on several hosts shares one heading, one group, and one order, using the project key Paseo itself uses to join hosts. Settings saved under old host-qualified keys are read as the shared key, so a project does not jump to a different place when a second host connects.

## Metadata contract

FDX Sidebar reads flat top-level `fdx.*` keys from Paseo `workspace.metadata` (delivered live through each host's workspace descriptor stream) and `fdx.wrapUp` from `agent.metadata` (delivered on Paseo agent snapshots). Companion plugins such as `fdx-lifecycle`, hooks, and external workflow engines (for example Mastra) write these same keys via `setMetadata(patch)`. Setting a key to `null` removes it.

Canonical definitions live in [`shared/metadata-keys.ts`](shared/metadata-keys.ts).

### Workspace metadata (`workspace.metadata`)

| Key | Type | Written by | Description |
| --- | --- | --- | --- |
| `fdx.domain` | `string` | `fdx-sidebar` (user), `fdx-lifecycle`, workflows | Domain id (for example `"billing"` or an id declared in `.paseo/fdx.json`). Unassigned when absent. |
| `fdx.domainSource` | `FdxSource` | Writer of `fdx.domain` | Precedence source for `fdx.domain`. |
| `fdx.domainSetAt` | `string` (ISO-8601) | Writer of `fdx.domain` | Timestamp of the latest `fdx.domain` update. |
| `fdx.stage` | `string` | `fdx-sidebar` (user), `fdx-lifecycle`, workflows | Stage id on the Metro track. Defaults: `ideation`, `implementation`, `review`, `ci`, `post` (or custom ids from `.paseo/fdx.json`). |
| `fdx.stageDetail` | `string` (<= 24 chars) | Writer of `fdx.stage` | Optional short status note shown beside the stage (for example `"CI 3/4"` or `"Awaiting QA"`). |
| `fdx.stageSource` | `FdxSource` | Writer of `fdx.stage` | Precedence source for `fdx.stage`. |
| `fdx.stageSetAt` | `string` (ISO-8601) | Writer of `fdx.stage` | Timestamp of the latest `fdx.stage` update. |
| `fdx.parentWorkspaceId` | `string` | `fdx-sidebar`, workflows | Explicit parent workspace id on the same host. Overrides Paseo's native `parentWorkspace`. |
| `fdx.detached` | `boolean` | `fdx-sidebar` | When `true`, keeps the workspace at root even if Paseo reports a native `parentWorkspace`. |

### Agent metadata (`agent.metadata`)

| Key | Type | Written by | Description |
| --- | --- | --- | --- |
| `fdx.wrapUp` | `{ id: string, status: "ready" \| "continued" \| "superseded", at: string }` | `fdx-lifecycle` | Latest wrap-up state on the agent. `ready` = active wrap-up card waiting on the user (sidebar signal for "ready to archive"); `continued` = user sent follow-ups from the card; `superseded` = another agent turn started. |

### Source precedence ladder

Writes to `fdx.domain` and `fdx.stage` follow a strict precedence order so automated classifiers never overwrite intentional agent, workflow, or user choices:

```text
user (5) > workflow (4) > agent (3) > auto (2) > derived (1)
```

- `user`: direct manual user action in the sidebar UI (drag-and-drop, menu, domain/stage picker).
- `workflow`: deterministic external workflow, hook, or Mastra pipeline.
- `agent`: explicit agent tool call (`set_workspace_context` in `fdx-lifecycle`).
- `auto`: background heuristic or LLM fallback classifier (`fdx-lifecycle`).
- `derived`: deterministic git/PR/CI fallback computed locally by `fdx-sidebar` when no explicit stage is set.

A writer may overwrite an existing value only when `priority(incoming) >= priority(current)` (`canOverwriteFdxSource` in `shared/metadata-keys.ts`).

### Workspace parenting resolution

For any workspace, `fdx-sidebar` resolves its parent in this order:

1. If `fdx.detached === true`, the workspace is a root (ignores native `parentWorkspace`).
2. Else if `fdx.parentWorkspaceId` points to an active workspace on the same host, use that workspace as parent.
3. Else fall back to Paseo's native `parentWorkspace`.

Hierarchy depth defaults to 3 total levels (`Root -> Child -> Grandchild`) and is configurable to 4 in Display preferences. Deeper chains clamp at the maximum depth.

### Optional repository config (`.paseo/fdx.json`)

Repositories may optionally check in `.paseo/fdx.json` to define project domains and custom stages for both `fdx-sidebar` and `fdx-lifecycle`:

```json
{
  "version": 1,
  "domains": [
    {
      "id": "billing",
      "label": "Billing",
      "description": "Invoices, subscriptions, and payment webhooks",
      "color": "#f59e0b",
      "pathPatterns": ["packages/billing/**"],
      "branchPrefixes": ["billing/"]
    }
  ],
  "stages": [
    { "id": "ideation", "label": "Ideation", "shortLabel": "Ideation" },
    { "id": "implementation", "label": "Implementation", "shortLabel": "Impl" },
    { "id": "review", "label": "Review", "shortLabel": "Review" },
    { "id": "ci", "label": "CI & QA", "shortLabel": "CI" },
    { "id": "post", "label": "Post", "shortLabel": "Post" }
  ]
}
```

## Extension API v1

Companion Paseo plugins can contribute declarative row metadata, hover-card / mobile-sheet sections, workspace `⋯` menu actions, and expandable drawers via the idempotent singleton registry at `globalThis[Symbol.for("fdx.sidebar.api.v1")]` (see [`shared/extension-api.ts`](shared/extension-api.ts)):

- `registerWorkspaceMeta(provider)` — declarative pills on workspace row line 2.
- `registerHoverCardSection(provider)` — declarative `keyValue`, `text`, `badgeList`, `callout`, and `actions` blocks rendered identically in the desktop/web Hover Card and mobile long-press sheet.
- `registerWorkspaceAction(action)` — action items in the workspace `⋯` menu.
- `registerWorkspaceDrawer(drawer)` — expandable drawers below a workspace row.
- `notifyChange()` — triggers a sidebar re-render when external reactive plugin state updates.

## What is stored where

Groups, project order, heading colors and icons, display preferences, manual workspace and Pinned order, and Needs you dismissals are saved on each device and mirrored to the host that owns the view, so your devices share them. Workspace domain, stage, and parenting overrides live in Paseo `workspace.metadata` on each workspace's host; wrap-up state (`fdx.wrapUp`) lives in Paseo `agent.metadata` written by `fdx-lifecycle`. Filters and collapsed state stay on the device. Needs you reads pending FDX Grill rounds from agent metadata (`fdxGrill.active` and `fdxGrill.submitted`) and fetches native pending requests or last errors from the host. FDX Sidebar performs zero background LLM calls and contacts no service outside Paseo.

## Development

```bash
npm install
npm run typecheck
paseo plugin install "$PWD" --id fdx-sidebar
paseo plugin reload fdx-sidebar
```

## License

[MIT](LICENSE)
