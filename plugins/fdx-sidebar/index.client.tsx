import type { PluginClientContext, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { AgentTreeProvider } from "./client/agent-tree";
import { ensureFdxSidebarApi } from "./client/extension-api";
import { messages } from "./client/i18n";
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
  return client.addSidebarView({
    id: "fdx-sidebar",
    title: messages.message("view.title"),
    description: messages.message("view.description"),
    Component: FdxSidebar,
  });
}
