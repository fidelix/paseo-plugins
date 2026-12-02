import { execFile } from "node:child_process";
import type { GitState } from "../shared/wrap-up.js";

function git(cwd: string, args: string[], signal?: AbortSignal): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, signal, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      resolve(error ? null : stdout.trim());
    });
  });
}

export interface GitReport {
  state: GitState;
  dirtyFiles: string[];
}

/** Null outside a git work tree. */
export async function readGitState(cwd: string, signal?: AbortSignal): Promise<GitReport | null> {
  if ((await git(cwd, ["rev-parse", "--is-inside-work-tree"], signal)) !== "true") return null;
  const [status, branch, upstream] = await Promise.all([
    git(cwd, ["status", "--porcelain"], signal),
    git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"], signal),
    git(cwd, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], signal),
  ]);
  const dirtyFiles = (status ?? "").split("\n").filter(Boolean);
  const ahead = upstream ? Number(await git(cwd, ["rev-list", "--count", "@{u}..HEAD"], signal)) || 0 : 0;
  return {
    state: {
      branch: branch && branch !== "HEAD" ? branch : null,
      upstream: upstream || null,
      ahead,
      dirty: dirtyFiles.length,
    },
    dirtyFiles,
  };
}

/** Why the agent may not wrap up yet, or null when the work tree is in order. */
export function leftoverProblem(report: GitReport | null, cwd: string): string | null {
  if (!report) return null;
  const problems: string[] = [];
  if (report.dirtyFiles.length > 0) {
    const shown = report.dirtyFiles.slice(0, 12).map((line) => `  ${line}`);
    if (report.dirtyFiles.length > shown.length) shown.push(`  … ${report.dirtyFiles.length - shown.length} more`);
    problems.push(`${report.dirtyFiles.length} uncommitted change(s) in ${cwd}:\n${shown.join("\n")}`);
  }
  if (report.state.ahead > 0) {
    problems.push(`${report.state.ahead} commit(s) not pushed to ${report.state.upstream}.`);
  }
  if (problems.length === 0) return null;
  return [
    "Not wrapped up yet.",
    ...problems,
    "Commit and push, stash, or discard as the task calls for, then call wrap_up again.",
    "If leaving this work behind is intentional, call wrap_up again with leftoverReason saying why.",
  ].join("\n");
}
