# Better Sidebar

A Paseo sidebar view that puts projects in groups, nests sub-agent workspaces under the workspace that started them, lists the agents waiting on you, and shows status, pull requests, checks, diff stats, and services on every row, across all your hosts.

<sub>Forked from [Sidebar+](https://github.com/finly/paseo-sidebar-plus) by finly, with ideas from [Project groups](https://github.com/topar12/paseo-project-groups), [Recent projects](https://github.com/gengjiawen/paseo-recent-projects), and [Needs you](https://github.com/multiplehats/paseo-needs-you). Better Sidebar reworks how layout and workspace data are stored and fetched, so it keeps working when you connect more than one host.</sub>

![Better Sidebar grouped by project, with Pinned, status, pull requests, checks, and services](assets/01-hero.png)

## Get started

Requires Paseo 0.18.0 or later on the daemon and the app.

1. Turn on **Enable plugins** in **Settings > Plugins**.
2. Install it:

   ```bash
   paseo plugin add fidelix/fidelix-paseo-plugins --path plugins/better-sidebar
   ```

3. Choose **Better Sidebar** in **Settings > Sidebar**. Pick the default view there to switch back.

## Multiple hosts

Paseo renders a sidebar view once for all connected hosts but binds it to one host's copy of the plugin, the first by server id. Plugin settings with host scope live on that host only. In Sidebar+, that meant groups, project order, colors, and display preferences came from whichever host happened to own the view: when it disconnected, the view moved to another host and showed a different or empty layout, edits made in the meantime landed on the wrong daemon, and everything flipped back when the first host returned.

Better Sidebar keeps each of those documents on the device, where Paseo stores them by plugin id regardless of host, and mirrors them to whichever host currently owns the view. Each copy carries an `updatedAt` stamp and the newer one wins, so a host that takes over receives your layout instead of replacing it, and edits from another device still arrive through the host.

It also follows each host's workspace feed (pull requests, checks, services) on its own, retrying with backoff when a feed fails. Before, one host connecting or dropping restarted every host's feed and blanked that data across the whole list.

The same project on several hosts shares one heading, one group, and one order, using the project key Paseo itself uses to join hosts. Settings saved under the old host-qualified keys are read as the shared key, so a project does not jump to a different place the moment its second host connects. Host tags sit on each workspace row instead, with a color per host; ungrouped projects still cluster by host.

## Features

- Groups and subgroups (one level deep) with a color and a Lucide icon or emoji. Colors for groups, projects, Pinned, and host tags come from the palette or a custom color picker with a hex field (and the system color dialog on desktop and web). Drag groups, subgroups, projects, and pinned workspaces to reorder them; long-press first on touch.
- Workspaces started by another workspace's agent are listed under that workspace, one indent level per generation. Turn it off with **Nest sub-agent workspaces** in Display preferences.
- The list is a tree: the arrow left of a workspace shows its agents, and the arrow left of an agent shows the sub-agents it started. A sub-agent running in another workspace is listed in both places, under its parent agent (with the workspace it runs in) and in its own workspace. Press an agent to open it. Turn it off with **Show agents under workspaces**.
- A Needs you section above Pinned lists agents on any connected host that wait on you: a permission prompt, a failed turn, or a last message that asks a question, hands you a step, or offers to do more. Press an entry to open the agent, or dismiss it until the agent says something new. Agents idle for more than 14 days and sub-agents (unless blocked on a permission) are left out. Turn it off with **Show Needs you** in Display preferences.
- Group by project, status, or label, with a Pinned section in every mode.
- Rows show status, branch, project, pull request number and state, checks, diff stats, running services with ports, labels, and last activity. Each field can go on line 2 or 3, or be hidden.
- Search by title, branch, project, label, or host, and filter by host, project, or label. Hide the search bar with **Show search bar** in Display preferences.
- Jump to current and Jump to latest pills bring the open or most recently prompted workspace back into view, expanding collapsed groups on the way.
- Sections can start collapsed by default. Collapsed groups and projects show a count and the most urgent status.
- Bulk archive from a project, with quick picks for done, merged, and idle workspaces. Running, needs-input, pinned, open, and open-PR workspaces start unselected.
- UI in English, Chinese (Simplified), Japanese, Korean, Spanish, French, Portuguese (Brazil), Russian, and Arabic.

![Collapsed groups and projects with counts and status dots](assets/02-collapsed.png)

![Display preferences](assets/04-display-preferences.png)

## What is stored where

Groups, project order, heading colors and icons, display preferences, manual workspace and Pinned order, and Needs you dismissals are saved on each device and mirrored to the host that owns the view, so your devices share them. Filters and collapsed state stay on the device. To fill Needs you, the plugin reads the last part of each candidate agent's timeline from its host. It contacts no service outside Paseo.

## Development

```bash
npm install
npm run typecheck
paseo plugin install "$PWD" --id better-sidebar
paseo plugin reload better-sidebar
```

## License

[MIT](LICENSE)
