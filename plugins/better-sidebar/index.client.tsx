import type { PluginClientContext } from "@getpaseo/plugin/client";
import { messages } from "./client/i18n";
import { BetterSidebarView } from "./client/sidebar-view";

export default function contribute(client: PluginClientContext) {
  return client.addSidebarView({
    id: "better-sidebar",
    title: messages.message("view.title"),
    description: messages.message("view.description"),
    Component: BetterSidebarView,
  });
}
