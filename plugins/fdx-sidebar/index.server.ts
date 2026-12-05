import type { PluginServerContext } from "@getpaseo/plugin/server";
import { migrateLegacyHostSettingsSync } from "./server/migrate-legacy";
import { appearanceSettings } from "./shared/appearance";
import { displaySettings } from "./shared/display-settings";
import { domainSettings } from "./shared/domains";
import { projectShortcutSettings } from "./shared/focus";
import { groupsSettings } from "./shared/groups";
import { hierarchySettings } from "./shared/hierarchy";
import { dismissalSettings } from "./shared/needs-you";
import { pinnedOrderSettings } from "./shared/pinned-order";
import { workspaceOrderSettings } from "./shared/workspace-order";

export default function contribute(server: PluginServerContext) {
  // Migrate host-scoped settings from legacy `better-sidebar` before registering settings schemas.
  migrateLegacyHostSettingsSync();

  server.registerSettings(groupsSettings.host);
  server.registerSettings(appearanceSettings.host);
  server.registerSettings(displaySettings.host);
  server.registerSettings(workspaceOrderSettings.host);
  server.registerSettings(pinnedOrderSettings.host);
  server.registerSettings(dismissalSettings.host);
  server.registerSettings(hierarchySettings.host);
  server.registerSettings(domainSettings.host);
  server.registerSettings(projectShortcutSettings.host);
  return () => {};
}
