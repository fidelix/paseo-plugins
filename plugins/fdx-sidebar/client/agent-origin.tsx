import { type AgentRef, type WorkspaceRef, useAgent, useWorkspace } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Text } from "react-native";
import { usePaseoHostAppearance, paseoHostColor } from "./host-appearance";

interface OriginProps {
  parent: AgentRef;
  workspaceKey: string;
  hostId: string;
  theme: PluginTheme;
  reveal: boolean;
}

function OriginName({ workspace, theme }: { workspace: WorkspaceRef; theme: PluginTheme }) {
  const title = useWorkspace(workspace, (item) => item.title || item.name);
  if (!title) return null;
  return (
    <Text
      numberOfLines={1}
      style={{ maxWidth: "36%", color: theme.colors.foregroundMuted, fontSize: theme.fontSize?.sm ?? 11 }}
    >
      ↳ {title}
    </Text>
  );
}

// Subscribe only on visible subagent rows. Parent refs may point to an offline host.
export function AgentOrigin({ parent, workspaceKey, hostId, theme, reveal }: OriginProps) {
  const origin = useAgent(parent, (agent) => agent.workspace);
  const host = usePaseoHostAppearance()?.get(parent.hostId);
  if (origin?.key === workspaceKey) return null;
  return (
    <>
      {parent.hostId !== hostId ? (
        <Icon
          name={host?.icon ?? "Server"}
          size={12}
          color={host ? paseoHostColor(host, theme) : theme.colors.foregroundMuted}
        />
      ) : null}
      {origin && reveal ? <OriginName workspace={origin} theme={theme} /> : null}
    </>
  );
}
