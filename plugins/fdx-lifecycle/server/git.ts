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

export async function repoRoot(dir: string, signal?: AbortSignal): Promise<string | null> {
  return git(dir, ["rev-parse", "--show-toplevel"], signal);
}

export async function headCommit(dir: string, signal?: AbortSignal): Promise<string | null> {
  return git(dir, ["rev-parse", "HEAD"], signal);
}

/** The work tree as the agent found it, so changes that predate it are not counted as its own. */
export interface GitBaseline {
  root: string;
  head: string | null;
  dirty: string[];
}

export async function captureBaseline(cwd: string, signal?: AbortSignal): Promise<GitBaseline | null> {
  const root = await repoRoot(cwd, signal);
  if (!root) return null;
  const [report, head] = await Promise.all([readGitState(root, signal), headCommit(root, signal)]);
  return report ? { root, head, dirty: report.dirtyFiles } : null;
}

/** Drops what was already dirty or unpushed when the agent started. */
export async function excludeBaseline(
  dir: string,
  report: GitReport,
  baseline: GitBaseline | null,
  signal?: AbortSignal,
): Promise<GitReport> {
  if (!baseline || baseline.root !== dir) return report;
  const before = new Set(baseline.dirty);
  const dirtyFiles = report.dirtyFiles.filter((line) => !before.has(line));
  let ahead = report.state.ahead;
  if (ahead > 0 && baseline.head) {
    ahead = Number(await git(dir, ["rev-list", "--count", "HEAD", "^@{u}", `^${baseline.head}`], signal)) || 0;
  }
  return { state: { ...report.state, ahead, dirty: dirtyFiles.length }, dirtyFiles };
}

/** Why the task is not done, or null when every work tree is in order. */
export function leftoverProblem(reports: { dir: string; report: GitReport | null }[]): string | null {
  const problems: string[] = [];
  for (const { dir, report } of reports) {
    if (!report) continue;
    if (report.dirtyFiles.length > 0) {
      const shown = report.dirtyFiles.slice(0, 12).map((line) => `  ${line}`);
      if (report.dirtyFiles.length > shown.length) shown.push(`  … ${report.dirtyFiles.length - shown.length} more`);
      problems.push(`${report.dirtyFiles.length} uncommitted change(s) in ${dir}:\n${shown.join("\n")}`);
    }
    if (report.state.ahead > 0) {
      problems.push(`${report.state.ahead} commit(s) in ${dir} not pushed to ${report.state.upstream}.`);
    }
  }
  if (problems.length === 0) return null;
  return [
    `Not done: ${problems.join("\n")}`,
    "Commit and push, or end with a normal message asking the user what to do with them.",
  ].join("\n");
}
