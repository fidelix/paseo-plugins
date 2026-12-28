FDX Sidebar is a sidebar view for organizing workspaces across your Paseo hosts with a project switcher, domains, a 5-stage workspace track, workspace hierarchy, local agent drawers, and hover details.

It is built for setups with more than one host: your layout stays the same when the host that owns the view disconnects, each host's pull request and check data loads independently, and the same project across hosts (including stray worktree directories registered as standalone projects) merges into one entry.

## Setup

- Requires Paseo app 0.21.0+ and daemon 0.18.0+. Archive inspection requires a 0.22+ host and a compatible app.
- After installing, choose **FDX Sidebar** in **Settings > Sidebar**. Pick the default sidebar there to switch back.
- Select the sliders button at the top of the view to open **Display preferences** and adjust grouping, row fields, text size, row height, indentation, stage track, and hierarchy depth.
- Available in English, Chinese (Simplified), Japanese, Korean, Spanish, French, Portuguese (Brazil), Russian, and Arabic.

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

## Project mode and domains

- **Project mode** (default) shows one project at a time through a project switcher with shortcut tiles, grouping workspaces by **domain**.
- Domains can be created, edited, reordered, and matched by branch prefix or `fdx.domain` workspace metadata (for example from a companion plugin such as `fdx-lifecycle` or `.paseo/fdx.json`). Empty domains hide automatically and reappear as soon as a workspace belongs to them.
- **Pinned** workspaces stay visible above the project switcher across projects.
- You can also switch grouping to **Project** (all projects with custom groups and one subgroup level), **Status**, **Label**, or **Ungrouped**.

## Workspace hierarchy and agents

- Workspaces started by a sub-agent nest automatically under their parent workspace, up to 3 levels deep by default (configurable to 4).
- When the parent runs on another host, the child shows its host icon beside the title. If the parent is unavailable, the child stays visible at the top level until the parent returns.
- Drag a workspace onto another to nest it, or between rows to reorder and choose nesting depth. Use the workspace menu to set a parent, detach to root, or reset to automatic parenting.
- Expand a workspace to view its local agents and sub-agents, or detach local sub-agents.
- Archiving a workspace with nested children lets you either archive only that workspace (promoting its children to root) or archive non-running workspaces in the subtree across hosts while keeping running workspaces alive.
- Nested rows show line 1 only by default, unless **Full details on nested rows** is enabled.

## Needs you

- A section above Pinned lists agents on any connected host that are waiting on you, based only on Paseo state: a question prompt, an unanswered FDX Grill round, a plan awaiting approval, a permission request, or a failed turn.
- With Paseo 0.23 or later, an icon in the sidebar footer shows how many agents need you and opens the list, whichever sidebar view you use. Hide it in **Settings > Sidebar**.
- An active grill on a visible agent (including a sub-agent) marks its workspace as needing input until you submit or continue the conversation. Dismissing the entry only hides that round from Needs you.
- Each entry shows the kind, agent title, and prompt or error summary. Press it to open the agent, or dismiss it until the agent asks again or fails again.
- Failures older than 14 days and sub-agent failures are excluded. Turn the section off in Display preferences.

## Workspace rows and actions

- In **Display preferences**, drag a field before or after another field, or drop it on **Line 2** or **Line 3** to append it. Click to hide a field. Right-click or tap to choose a line or use the arrows to reorder fields. Undo the last change within five seconds or restore fields from **Hidden**. Search **More settings** for additional controls.
- Default rows use a compact two-line layout: line 1 shows the status dot, title, and last activity; line 2 shows host tag, pull request, checks, services, labels, and other plugins' row badges. An optional 5-stage **Lifecycle progress bar** (Ideation, Implementation, Review, CI, Post) is hidden by default. Enable it in Display preferences.
- Branch, project, pull request, checks, diff stats, running services, labels, and plugin badges can each be placed on line 2 or line 3, or hidden. Empty lines collapse.
- On desktop and web, hovering a row shows quick Archive and actions buttons, plus a hover card with details not shown on the row (path, branch, diff stats, review decision, failing checks, and stage). Right-click opens context menus on rows, headers, and hover cards.
- **Jump to active** brings the open workspace back into view (switching project and expanding collapsed parents if needed).
- Shift+click selects a range of workspaces and Cmd+click (Ctrl off macOS) adds one for bulk archive or read/unread updates.
- The project menu starts a workspace, copies the path, edits appearance, moves the project to a group, opens bulk archive, and links to Paseo's project settings.

## Data access

- On its first start, copies missing `*.json` settings files from `<paseoHome>/plugin-settings/better-sidebar/` to `<paseoHome>/plugin-settings/fdx-sidebar/`, if you used Better Sidebar on that host. It never changes the originals or replaces existing FDX Sidebar settings.
- Reads workspaces, projects, hosts, pull request, checks, service details, and `workspace.metadata` (`fdx.*`) from your connected Paseo hosts.
- Reads agents, `agent.metadata` (`fdx.wrapUp`, `fdxGrill.active`, `fdxGrill.submitted`), and recent timeline items to populate the agent drawer and Needs you.
- Modifies a workspace or agent (rename, pin, labels, parenting/domain/stage metadata, detach, archive, read state) only when you invoke that action.
- Groups, project order, domains, project shortcuts, heading appearance, display preferences, manual workspace and Pinned order, and Needs you dismissals are saved on each device and mirrored to the host that owns the view so your devices share them.
- Filters, focused project, and collapsed state stay on each device.
- Contacts no external service outside Paseo. Pull request links open in your browser.
- Performs no background LLM calls.

Based on Sidebar+ by finly (MIT). Needs you section inspired by Needs you by Chris Jayden (MIT).
