import type { PluginClientContext } from "@getpaseo/plugin/client";
import { createPill } from "./client/composer-pill";
import { messages } from "./client/i18n";
import { installAnnotations } from "./client/runtime";
import { NoterSettings } from "./client/settings-screen";
import { annotationSource } from "./client/source";

export default function contribute(client: PluginClientContext) {
  const removeSource = client.addAttachmentSource(annotationSource);
  const runtime = installAnnotations(client);
  const { AnnotationsPill, dispose } = createPill(client, runtime);
  const removePill = client.addComposerPillItem({
    id: "annotations", title: messages.message("source.title"), Component: AnnotationsPill,
  });
  const removeSettings = client.addSettingsScreen({
    id: "preferences", title: messages.message("noter.settings.title"), icon: "Settings", Component: NoterSettings,
  });
  const shortcuts = [
    ["quote.comment", "Mod+Shift+L", runtime.comment],
    ["quote.quick", "Mod+Alt+L", runtime.quick],
  ] as const;
  const removers = shortcuts.flatMap(([id, combo, run]) => [
    client.addAction({ id, title: messages.message(id), context: "agent", icon: "Quote",
      run: ({ agent }) => run(agent.id) }),
    client.addKeybinding({ action: id, combo }),
  ]);
  return () => {
    for (const remove of removers.reverse()) remove();
    removeSettings();
    removePill();
    dispose();
    runtime.dispose();
    removeSource();
  };
}
