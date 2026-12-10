import type { PluginClientContext } from "@getpaseo/plugin/client";
import { LifecycleSettingsScreen } from "./client/settings-screen";
import { transformWrapUpCall } from "./client/transform";
import { WrapUpCardView } from "./client/wrap-up-card";
import { WRAP_UP_KIND, WRAP_UP_VERSION, wrapUpCardSchema } from "./shared/wrap-up";

export default function contribute(client: PluginClientContext) {
  const offTransform = client.addTimelineTransformer({
    id: "wrap-up",
    query: { itemType: "tool_call" },
    transform: transformWrapUpCall,
  });
  const offRenderer = client.addTimelineRenderer({
    kind: WRAP_UP_KIND,
    version: WRAP_UP_VERSION,
    schema: wrapUpCardSchema,
    Component: WrapUpCardView,
  });
  const offSettings = client.addSettingsScreen({
    id: "preferences",
    title: "FDX Lifecycle",
    icon: "CheckCheck",
    Component: LifecycleSettingsScreen,
  });
  return () => {
    offSettings();
    offTransform();
    offRenderer();
  };
}
