import type { PluginServerContext } from "@getpaseo/plugin/server";
import { saveImage } from "./server/images";
import { reportFocus, search } from "./server/search";
import { transcribe } from "./server/transcribe";
import { reportFocusRpc, saveImageRpc, searchRpc, transcribeRpc } from "./shared/contracts";
import { DEFAULT_PREFS, noterSettings, prefsWatch } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(noterSettings);
  server.handle(searchRpc, search);
  server.handle(reportFocusRpc, reportFocus);
  server.handle(transcribeRpc, transcribe);
  server.handle(saveImageRpc, saveImage);
  server.handle(prefsWatch, (_input, { push }) => {
    type State = Awaited<ReturnType<typeof settings.read>>;
    let changed = false;
    const send = (state: State) => push(state.status === "ready" ? state.values : DEFAULT_PREFS);
    const stop = settings.subscribe((state) => {
      changed = true;
      return send(state);
    });
    void settings.read().then((state) => (changed ? undefined : send(state)));
    return stop;
  });
  return () => {};
}
