import type { PluginButtonContentProps, PluginClientContext } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";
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

function labels(count: number) {
  return {
    title: `${count} Cursor background ${count === 1 ? "job" : "jobs"}`,
    label: `Background (${count})`,
  };
}

function addPill(client: PluginClientContext, agentId: string, workspaceId: string, initial: CursorBackgroundJob[]) {
  let jobs = initial;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const snapshot = () => jobs;
  const pill = client.addComposerPill({
    id: "background-work",
    agentId,
    workspaceId,
    button: {
      ...labels(jobs.length),
      icon: "Activity",
      behavior: {
        kind: "popover",
        Content(props) {
          return <JobList {...props} jobs={useSyncExternalStore(subscribe, snapshot, snapshot)} />;
        },
      },
    },
  });
  return {
    update(next: CursorBackgroundJob[]) {
      const countChanged = jobs.length !== next.length;
      jobs = next;
      // Replacing the behavior would close an open popover on every update.
      if (countChanged) pill.update(labels(jobs.length));
      for (const listener of listeners) listener();
    },
    remove: pill.remove,
  };
}

export function registerBackgroundWork(client: PluginClientContext) {
  const pills = new Map<string, ReturnType<typeof addPill>>();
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
      const existing = pills.get(key);
      if (existing) existing.update(jobs);
      else pills.set(key, addPill(client, agentId, workspaceId, jobs));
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
