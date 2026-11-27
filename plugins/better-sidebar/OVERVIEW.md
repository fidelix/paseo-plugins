Better Sidebar is a sidebar view where you create groups for your projects, or group workspaces by status or label. Workspaces started by another workspace's agent are listed under it. Workspace rows show agent status and can include branch, pull request, checks, and service details.

It is built for setups with more than one host: your layout stays the same when the host that owns the view disconnects, and each host's pull request and check data loads independently.

## Setup

- Requires Paseo 0.18.0 or later on the daemon and the app.
- After installing, choose **Better Sidebar** in **Settings > Sidebar**. Pick the default sidebar there to switch back.
- Select the sliders button at the top of the view to open **Display preferences**. Change row fields, text size, row height, indentation, and sub-agent nesting there.
- Available in English, Chinese (Simplified), Japanese, Korean, Spanish, French, Portuguese (Brazil), Russian, and Arabic.

## Organize

- Put projects in groups, one subgroup level deep, each with a color and an icon or emoji.
- Reorder groups, subgroups, projects, and Pinned workspaces by dragging, or drag a project into another group. On touch, long-press first.
- Workspaces started by a sub-agent sit under the workspace whose agent started them.
- Collapsed groups and projects show a count, plus a status dot when work needs attention or is running. Sections can start collapsed by default.
- Group by project, status, or label. Sort by name, last activity, or creation date, or drag workspaces into a manual order.

## Workspace rows

- Status: running, needs input, attention, done, or failed.
- Line 1 shows the title, and last activity when that option is on.
- Branch, project, pull request, checks, diff stats, running services, and labels can each go on line 2 or line 3, or be hidden.
- Press a pull request with a link to open it in your browser.
- Empty lines collapse, so simple workspaces stay one line tall.

## Find and act

- Search matches title, branch, project, label, and host. Filter by host, project, or label.
- Jump to current and Jump to latest bring the open or most recently prompted workspace back into view.
- The workspace menu copies the path or branch, renames, pins, edits labels, and archives with a confirm step.
- The project menu starts a workspace, copies the path, sets a color and icon, moves the project to a group, and bulk-archives workspaces.

## Data access

- Reads workspaces, projects, and hosts from your connected Paseo hosts, including pull request, checks, and service details.
- Changes a workspace (rename, pin, labels, archive) only when you choose that action.
- Groups, project order, heading colors and icons, display preferences, and manual workspace and Pinned order are saved on the device and mirrored to the Paseo host that owns the view, which shares them with your other devices.
- Filters and collapsed state are saved on each device.
- Contacts no service outside Paseo. Pull request links open in your browser.

Based on Sidebar+ by finly (MIT).
