Better Sidebar is a sidebar view where you create groups for your projects, or group workspaces by status or label. Workspaces started by another workspace's agent are listed under it. Workspace rows show agent status and can include branch, pull request, checks, and service details.

It is built for setups with more than one host: your layout stays the same when the host that owns the view disconnects, and each host's pull request and check data loads independently.

## Setup

- Requires Paseo 0.18.0 or later on the daemon and the app.
- After installing, choose **Better Sidebar** in **Settings > Sidebar**. Pick the default sidebar there to switch back.
- Select the sliders button at the top of the view to open **Display preferences**. Change row fields, text size, row height, indentation, and sub-agent nesting there.
- Available in English, Chinese (Simplified), Japanese, Korean, Spanish, French, Portuguese (Brazil), Russian, and Arabic.

## Organize

- Put projects in groups, one subgroup level deep, each with a color and an icon or emoji. Pick a palette color or any custom color; host tags take custom colors too.
- Reorder groups, subgroups, projects, and Pinned workspaces by dragging, or drag a project into another group. On touch, long-press first.
- Workspaces started by a sub-agent sit under the workspace whose agent started them.
- Drag a workspace onto another to nest it there, or between rows to move it. Between rows, drag sideways to pick the nesting level.
- Nested rows show line 1 only, unless **Full details on nested rows** is on.
- Expand a workspace to see its agents, and an agent to see the sub-agents it started. A workspace with a single agent expands straight to that agent's sub-agents. A sub-agent that runs in another workspace is listed under its parent agent and in its own workspace.
- Collapsed groups show a count, and collapsed projects a status dot when work needs attention or is running. Workspace counts on project headings are an option. Sections can start collapsed by default.
- Group by project, status, or label. The same project on several hosts shares one heading. Sort by name, last activity, or creation date, or drag workspaces into a manual order.
- Project and label sections show their first 6 workspaces, and hide ones idle for over 30 days, behind a Show more row. Both limits are in Display preferences. The open workspace always shows, and searching or filtering lifts the limits.
- Shift+click selects a range of workspaces and Cmd+click (Ctrl off macOS) adds one, as in Paseo's sidebar. Archive them or mark them read or unread from the bar that appears; Escape leaves selection.
- A workspace's ⋯ menu marks it read (when it is ready to review or failed) or unread (when it is done).

## Needs you

- A section above Pinned lists agents on any connected host that are blocked on you, as Paseo reports it: a question asked through the provider's ask tool, a plan waiting for approval, another permission prompt, or a failed turn. Nothing is guessed from what agents write.
- Each entry shows the kind, the agent title, and the question, the plan's first line, the command or file a tool wants, or the error. Press it to open the agent.
- Dismiss an entry to hide it until the agent asks something new or fails again. Dismissals are shared across your devices.
- Failures older than 14 days, and sub-agent failures, are left out. Turn the section off in Display preferences.

## Workspace rows

- Status: running, needs input, attention, done, or failed.
- Line 1 shows the title, and last activity when that option is on.
- Branch, project, pull request, checks, diff stats, running services, and labels can each go on line 2 or line 3, or be hidden.
- Other plugins' row badges show at the end of line 2.
- Press a pull request with a link to open it in your browser.
- Empty lines collapse, so simple workspaces stay one line tall.
- On desktop and web, hovering a row shows Archive (press twice to confirm) and the actions menu, plus a card with the details the row does not already show, such as the path, review decision, and failing checks.

## Find and act

- Search matches title, branch, project, label, and host. Filter by host, project, or label. The search bar can be hidden in Display preferences.
- Jump to current and Jump to latest bring the open or most recently prompted workspace back into view.
- The workspace menu copies the path or branch, renames, pins, edits labels, and archives with a confirm step.
- The project menu starts a workspace, copies the path, sets a color and icon, moves the project to a group, bulk-archives workspaces, and opens Paseo's project settings to rename or remove the project.

## Data access

- Reads workspaces, projects, and hosts from your connected Paseo hosts, including pull request, checks, and service details.
- Reads agents and the last part of their timelines to find the ones waiting on you.
- Changes a workspace (rename, pin, labels, archive) only when you choose that action.
- Groups, project order, heading colors and icons, display preferences, manual workspace and Pinned order, workspace nesting set by dragging, and Needs you dismissals are saved on the device and mirrored to the Paseo host that owns the view, which shares them with your other devices.
- Filters and collapsed state are saved on each device.
- Contacts no service outside Paseo. Pull request links open in your browser.

Based on Sidebar+ by finly (MIT). Needs you section inspired by Needs you by Chris Jayden (MIT).
