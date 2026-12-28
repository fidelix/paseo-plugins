import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import { onFirstRound, requestQuestionFocus } from "./store";

/** Long enough for a mounted card to answer; a card scrolled far away is not mounted. */
const FOCUS_REPLY_MS = 300;

/**
 * Makes `Q2` in a reply jump to that question. Paseo matches text across the whole host, so the links
 * appear only once this session has shown a round. Needs Paseo 0.23; native has no scroll target.
 */
export function addQuestionLinks(client: PluginClientContext): () => void {
  if (Platform.OS !== "web" || !client.addMarkdownMatcher) return () => {};
  let remove = () => {};
  const stop = onFirstRound(() => {
    remove = client.addMarkdownMatcher({
      id: "question",
      pattern: /\bQ\d{1,3}\b/,
      style: { underline: true },
      async onPress(press) {
        if (press.context !== "agent") return;
        const reply = requestQuestionFocus(press.agent.id, press.match.text);
        if (!reply) return;
        await new Promise((resolve) => setTimeout(resolve, FOCUS_REPLY_MS));
        // Paseo shows a thrown message as a toast.
        if (!reply()) throw new Error(`Scroll to the grill card to load ${press.match.text}, then try again.`);
      },
    });
  });
  return () => {
    stop();
    remove();
  };
}
