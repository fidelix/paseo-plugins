import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  GRILL_CARD_KIND,
  GRILL_CARD_VERSION,
  grillAnswersAttachmentSource,
  grillCardSchema,
} from "./shared/contract";
import { GrillComposerPill } from "./client/composer-pill";
import { GrillCardView } from "./client/grill-card";
import { addQuestionLinks } from "./client/question-links";
import { GrillSettingsScreen } from "./client/settings-screen";
import { transformGrillToolCall } from "./client/transform";
import { sendGrillPrompt } from "./client/trigger";

export default function contribute(client: PluginClientContext) {
  const offTransform = client.addTimelineTransformer({
    id: "grill-round",
    query: { itemType: "tool_call" },
    transform: transformGrillToolCall,
  });

  const offRenderer = client.addTimelineRenderer({
    kind: GRILL_CARD_KIND,
    version: GRILL_CARD_VERSION,
    schema: grillCardSchema,
    Component: GrillCardView,
  });

  const offAttachment = client.addAttachmentSource(grillAnswersAttachmentSource);

  const offSlash = client.addSlashCommand
    ? client.addSlashCommand({
        name: "grill",
        description: "Start an interactive grill round with numbered questions and recommendations",
        argumentHint: "[topic or focus]",
        context: "agent",
        async onSubmit({ args, agent, paseo }) {
          await sendGrillPrompt(paseo, agent.id, agent.status, args);
        },
      })
    : () => {};

  const offCommand = client.addCommandCenterItem
    ? client.addCommandCenterItem({
        id: "start-grill",
        title: "FDX Grill: Start grill round",
        icon: "ListChecks",
        keywords: ["grill", "questions", "rodada", "perguntas", "fdx-grill"],
        context: "agent",
        async onSelect({ agent, paseo }) {
          const [composer] = client.composers({ agentId: agent.id });
          if (composer) {
            const draft = composer.prompt.trim();
            if (draft) {
              composer.setPrompt("");
              await sendGrillPrompt(paseo, agent.id, agent.status, draft);
              return;
            }
            const cmd = "/grill ";
            composer.setPrompt(cmd);
            try {
              await composer.focus({ selection: { start: cmd.length, end: cmd.length } });
            } catch {
              // Ignore focus failures on compact screens.
            }
            return;
          }
          await sendGrillPrompt(paseo, agent.id, agent.status);
        },
      })
    : () => {};

  const offPill = client.addComposerPillItem
    ? client.addComposerPillItem({
        id: "grill-answers",
        title: "Grill answers",
        Component: GrillComposerPill,
      })
    : () => {};

  const offSettings = client.addSettingsScreen({
    id: "preferences",
    title: "FDX Grill",
    icon: "ListChecks",
    Component: GrillSettingsScreen,
  });

  const offLinks = addQuestionLinks(client);

  return () => {
    offLinks();
    offSettings();
    offPill();
    offCommand();
    offSlash();
    offAttachment();
    offRenderer();
    offTransform();
  };
}
