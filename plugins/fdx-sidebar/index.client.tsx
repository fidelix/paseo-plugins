import type { PluginClientContext, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { AgentTreeProvider } from "./client/agent-tree";
import { ensureFdxSidebarApi } from "./client/extension-api";
import { messages } from "./client/i18n";
import { NeedsYouIcon } from "./client/needs-you";
import { FdxSidebarView } from "./client/sidebar-view";

function FdxSidebar(props: PluginSidebarViewProps) {
  return (
    <AgentTreeProvider active={props.active} navigation={props.navigation}>
      <FdxSidebarView {...props} />
    </AgentTreeProvider>
  );
}

export default function contribute(client: PluginClientContext) {
  ensureFdxSidebarApi();
  const actions = [
    ["locate", "Locate active workspace", "LocateFixed", "Mod+Alt+Shift+L"],
    ["search", "Search sidebar", "Search", "Mod+Alt+Shift+F"],
    ["collapse", "Collapse sidebar sections", "ChevronsDownUp", "Mod+Alt+Shift+C"],
    ["next", "Next agent needing attention", "Bell", "Mod+Alt+Shift+N"],
  ] as const;
  const cleanup = actions.flatMap(([id, title, icon, combo]) => [
    client.addAction({ id, title, icon, context: "global" }),
    client.addCommandCenterItem({ id, action: id, keywords: ["FDX", "sidebar"] }),
    client.addKeybinding({ action: id, combo }),
  ]);
  cleanup.push(
    client.addSidebarView({
      id: "fdx-sidebar",
      title: messages.message("view.title"),
      description: messages.message("view.description"),
      Component: FdxSidebar,
    })
  );
  // Sidebar items can open an agent since Paseo 0.23, the first release with Markdown matchers.
  if ("addMarkdownMatcher" in client && "addSidebarFooterIcon" in client) {
    cleanup.push(client.addSidebarFooterIcon({ id: "needs-you", title: messages.message("needsYou.title"), Component: NeedsYouIcon }));
  }
  return () => cleanup.reverse().forEach((remove) => remove());
}
