import type { CursorBackgroundJob, CursorBackgroundWork } from "../shared/background-work.js";

export interface BackgroundWorkUpdate {
  sessionId: string;
  agentId: string;
  workspaceId: string;
  jobs: CursorBackgroundJob[];
}

// Cursor's pinned local SDK passes resourceProviderOptions through to the
// executor. The background shell manager calls these methods for both native
// background launches and foreground shells it hands off to the background.
export function trackCursorBackgroundWork(publish: (jobs: CursorBackgroundJob[]) => void) {
  const jobs = new Map<string, CursorBackgroundJob>();
  let closed = false;
  function clear() {
    closed = true;
    if (jobs.size === 0) return;
    jobs.clear();
    publish([]);
  }
  return {
    get active() { return jobs.size > 0; },
    close: clear,
    registry: {
      upsertWork(work: {
        id: string;
        kind: string;
        state: string;
        metadata?: { title?: string; cwd?: string };
      }) {
        if (closed || !work.id || work.kind !== "shell" || work.state !== "running") return;
        const title = work.metadata?.title?.trim().slice(0, 240) || "Background shell";
        const cwd = work.metadata?.cwd;
        const previous = jobs.get(work.id);
        if (previous?.title === title && previous.cwd === cwd) return;
        jobs.set(work.id, { id: work.id, title, ...(cwd ? { cwd } : {}) });
        publish([...jobs.values()]);
      },
      clearWork(id: string) {
        if (jobs.delete(id)) publish([...jobs.values()]);
      },
      // The local SDK owns the run; this observer does not schedule follow-ups
      // from completion or output-pattern notifications.
      enqueue() {},
    },
  };
}

export function createBackgroundWorkInventory() {
  const sessions = new Map<string, BackgroundWorkUpdate>();
  const listeners = new Set<(snapshot: CursorBackgroundWork) => void>();
  function snapshot(): CursorBackgroundWork {
    const agents = new Map<string, CursorBackgroundWork[number]>();
    for (const { sessionId, agentId, workspaceId, jobs } of sessions.values()) {
      const key = `${workspaceId}/${agentId}`;
      let agent = agents.get(key);
      if (!agent) {
        agent = { agentId, workspaceId, jobs: [] };
        agents.set(key, agent);
      }
      for (const job of jobs) agent.jobs.push({ ...job, id: `${sessionId}/${job.id}` });
    }
    return [...agents.values()];
  }
  return {
    update(change: BackgroundWorkUpdate) {
      if (change.jobs.length > 0) sessions.set(change.sessionId, change);
      else if (!sessions.delete(change.sessionId)) return;
      const next = snapshot();
      for (const listener of listeners) listener(next);
    },
    subscribe(listener: (snapshot: CursorBackgroundWork) => void) {
      listeners.add(listener);
      listener(snapshot());
      return () => { listeners.delete(listener); };
    },
  };
}
