import type { PluginServerContext } from "@getpaseo/plugin/server";
import { searchGrillAnswersRpc } from "./shared/contract";
import { handleTurnAfter, handleTurnBefore } from "./server/hooks";

export default function contribute(server: PluginServerContext) {
  server.handle(searchGrillAnswersRpc, async () => ({ items: [] }));
  const offTurnBefore = server.addHook("agent.turn.before", handleTurnBefore);
  const offTurnAfter = server.addHook("agent.turn.after", handleTurnAfter);

  return () => {
    offTurnAfter();
    offTurnBefore();
  };
}
