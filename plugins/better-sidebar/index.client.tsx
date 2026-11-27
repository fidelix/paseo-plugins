import type { PluginClientContext, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { AgentTreeProvider } from "./client/agent-tree";
import { messages } from "./client/i18n";
import { BetterSidebarView } from "./client/sidebar-view";

function BetterSidebar(props: PluginSidebarViewProps) {
  return (
    <AgentTreeProvider active={props.active} navigation={props.navigation}>
      <BetterSidebarView {...props} />
    </AgentTreeProvider>
  );
}

export default function contribute(client: PluginClientContext) {
  return client.addSidebarView({
    id: "better-sidebar",
    title: messages.message("view.title"),
    description: messages.message("view.description"),
    Component: BetterSidebar,
  });
}
