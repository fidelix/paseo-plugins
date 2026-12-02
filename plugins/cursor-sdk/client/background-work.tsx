import type { PluginButtonContentProps, PluginButtonRegistration, PluginClientContext } from "@getpaseo/plugin/client";
import { ScrollView, Text, View } from "react-native";
import { cursorBackgroundWork, type CursorBackgroundJob } from "../shared/background-work";

function JobList({ jobs, theme, layout }: PluginButtonContentProps & { jobs: CursorBackgroundJob[] }) {
  const padding = layout.compact ? 12 : 16;
  return (
    <View style={{ maxWidth: 360, padding, gap: 8 }}>
      <Text style={{ color: theme.colors.foreground, fontWeight: "600" }}>Cursor background work</Text>
      <ScrollView style={{ maxHeight: 240 }} contentContainerStyle={{ gap: 8 }}>
        {jobs.map((job) => (
          <View key={job.id}>
            <Text selectable style={{ color: theme.colors.foreground }}>{job.title}</Text>
            {job.cwd ? <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted }}>{job.cwd}</Text> : null}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

export function registerBackgroundWork(client: PluginClientContext) {
  const pills = new Map<string, PluginButtonRegistration>();
  function clear() {
    for (const pill of pills.values()) pill.remove();
    pills.clear();
  }
  const stop = client.subscribe(cursorBackgroundWork, {}, (snapshot) => {
    const present = new Set<string>();
    for (const { agentId, workspaceId, jobs } of snapshot) {
      if (jobs.length === 0) continue;
      const key = `${workspaceId}/${agentId}`;
      present.add(key);
      const button = {
        title: `${jobs.length} Cursor background ${jobs.length === 1 ? "job" : "jobs"}`,
        label: `Background (${jobs.length})`,
        icon: "Activity",
        behavior: {
          kind: "popover" as const,
          Content: (props: PluginButtonContentProps) => <JobList {...props} jobs={jobs} />,
        },
      };
      const existing = pills.get(key);
      if (existing) existing.update(button);
      else pills.set(key, client.addComposerPill({ id: "background-work", agentId, workspaceId, button }));
    }
    for (const [key, pill] of pills) {
      if (present.has(key)) continue;
      pill.remove();
      pills.delete(key);
    }
  }, { onClosed: clear });
  void stop.ready.catch(clear);
  return () => {
    stop();
    clear();
  };
}
