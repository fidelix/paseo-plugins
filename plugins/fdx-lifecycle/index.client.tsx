import type { PluginClientContext } from "@getpaseo/plugin/client";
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
  return () => {
    offTransform();
    offRenderer();
  };
}
