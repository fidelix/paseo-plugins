import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { withAlpha } from "./client/color";
import { transformWrapUpCall } from "./client/transform";
import { openFollowUpWarnings } from "./server/archive-check";
import { captureBaseline, excludeBaseline, leftoverProblem, readGitState } from "./server/git";
import { WRAP_UP_DESCRIPTION, WRAP_UP_POINTER, wrapUpTool } from "./server/wrap-up-tool";
import {
  encodeReceipt,
  findReceipt,
  followUpPrompt,
  isWrapUpToolName,
  parseWrapUpInput,
  readWrapUpState,
  wrapUpCardSchema,
} from "./shared/wrap-up";

const input = {
  headline: "Retries land in the sync job",
  done: ["Sync job retries 3 times with backoff", "Tests cover the timeout path"],
  followUps: [{ title: "Alert on exhausted retries", prompt: "Add a Datadog monitor." }],
};
const receipt = { id: "abc", git: { branch: "sync-retries", upstream: "origin/sync-retries", ahead: 0, dirty: 0 } };
const toolText = `The user now sees your wrap-up card.\n\n${encodeReceipt(receipt)}`;

test("tool names across providers", () => {
  for (const name of ["wrap_up", "mcp__paseo__wrap_up", "paseo.wrap_up", "paseo-wrap_up"]) {
    assert.equal(isWrapUpToolName(name), true, name);
  }
  for (const name of ["wrap_upx", "wrapup", "set_workspace_context"]) {
    assert.equal(isWrapUpToolName(name), false, name);
  }
});

test("receipt is found in any output shape", () => {
  assert.deepEqual(findReceipt(toolText), receipt);
  assert.deepEqual(findReceipt([{ type: "text", text: toolText }]), receipt);
  assert.deepEqual(findReceipt({ content: [{ type: "text", text: toolText }], isError: false }), receipt);
  assert.equal(findReceipt("no marker here"), null);
  assert.equal(findReceipt("<fdx-wrap-up>{broken</fdx-wrap-up>"), null);
});

test("input parses from an object or a JSON string and fills defaults", () => {
  const parsed = parseWrapUpInput(JSON.stringify({ headline: "x", done: ["y"] }));
  assert.deepEqual(parsed?.followUps, []);
  assert.deepEqual(parsed?.links, []);
  assert.equal(parseWrapUpInput({ headline: "x", done: [] }), null);
});

function toolCall(overrides: Record<string, unknown>) {
  return {
    type: "tool_call",
    callId: "call-1",
    name: "mcp__paseo__wrap_up",
    status: "completed",
    error: null,
    detail: { type: "unknown", input, output: [{ type: "text", text: toolText }] },
    ...overrides,
  } as never;
}

test("a completed call becomes a card the renderer schema accepts", () => {
  const result = transformWrapUpCall({ item: toolCall({}), phase: "complete" });
  assert.equal(result?.items.length, 1);
  const item = result!.items[0];
  assert.equal(item.kind, "fdx-wrap-up");
  const card = wrapUpCardSchema.parse(item.data);
  assert.equal(card.id, "abc");
  assert.equal(card.followUps[0].title, "Alert on exhausted retries");
});

test("running, failed and unrelated calls keep Paseo's own row", () => {
  assert.equal(transformWrapUpCall({ item: toolCall({ status: "running" }), phase: "streaming" }), undefined);
  assert.equal(
    transformWrapUpCall({ item: toolCall({ status: "failed", error: "Not wrapped up yet." }), phase: "complete" }),
    undefined,
  );
  assert.equal(transformWrapUpCall({ item: toolCall({ name: "list_agents" }), phase: "complete" }), undefined);
  assert.equal(
    transformWrapUpCall({
      item: toolCall({ detail: { type: "unknown", input, output: "refused" } }),
      phase: "complete",
    }),
    undefined,
  );
});

test("follow-up prompt carries title, detail and instructions", () => {
  const prompt = followUpPrompt([
    { title: "A", detail: "why A" },
    { title: "B", prompt: "line 1\nline 2" },
  ]);
  assert.match(prompt, /^Go ahead with these follow-ups/);
  assert.match(prompt, /1\. A\n {3}why A/);
  assert.match(prompt, /2\. B\n {3}line 1\n {3}line 2/);
  assert.match(prompt, /Call wrap_up again when they are done\.$/);
  assert.match(followUpPrompt([{ title: "A" }]), /this follow-up[\s\S]*when it is done/);
});

test("wrap-up state reads only well-formed metadata", () => {
  assert.equal(readWrapUpState(null), null);
  assert.equal(readWrapUpState({ "fdx.wrapUp": { id: "x" } }), null);
  assert.deepEqual(readWrapUpState({ "fdx.wrapUp": { id: "x", status: "ready", at: "t" } }), {
    id: "x",
    status: "ready",
    at: "t",
  });
});

test("withAlpha handles hex, rgb and unknown colors", () => {
  assert.equal(withAlpha("#22c55e", 0.5, "f"), "rgba(34, 197, 94, 0.5)");
  assert.equal(withAlpha("#fff", 0.1, "f"), "rgba(255, 255, 255, 0.1)");
  assert.equal(withAlpha("#00000080", 0.5, "f"), "rgba(0, 0, 0, 0.251)");
  assert.equal(withAlpha("rgb(10, 20, 30)", 0.2, "f"), "rgba(10, 20, 30, 0.2)");
  assert.equal(withAlpha("hsl(1 2% 3%)", 0.2, "f"), "f");
});

function git(cwd: string, ...args: string[]) {
  execFileSync("git", args, { cwd, stdio: "ignore" });
}

function repoWithRemote() {
  const root = mkdtempSync(path.join(tmpdir(), "fdx-lifecycle-"));
  const remote = path.join(root, "remote.git");
  const work = path.join(root, "work");
  execFileSync("git", ["init", "-q", "--bare", remote]);
  execFileSync("git", ["clone", "-q", remote, work], { stdio: "ignore" });
  git(work, "config", "user.email", "t@example.com");
  git(work, "config", "user.name", "t");
  writeFileSync(path.join(work, "a.txt"), "a");
  git(work, "add", ".");
  git(work, "commit", "-qm", "a");
  git(work, "push", "-q", "origin", "HEAD");
  const branch = execFileSync("git", ["branch", "--show-current"], { cwd: work }).toString().trim();
  git(work, "branch", "--set-upstream-to", `origin/${branch}`);
  return { root, work: execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: work }).toString().trim() };
}

test("git guard refuses dirty and unpushed trees, passes clean ones", async () => {
  const { root, work } = repoWithRemote();
  const clean = await readGitState(work);
  assert.equal(clean?.state.dirty, 0);
  assert.equal(clean?.state.ahead, 0);
  assert.equal(leftoverProblem([{ dir: work, report: clean }]), null);

  writeFileSync(path.join(work, "b.txt"), "b");
  const dirty = await readGitState(work);
  const problem = leftoverProblem([{ dir: work, report: dirty }]) ?? "";
  assert.match(problem, /^Not done: 1 uncommitted change\(s\)[\s\S]*\?\? b\.txt/);
  assert.match(problem, /end with a normal message asking the user/);

  git(work, "add", ".");
  git(work, "commit", "-qm", "b");
  const ahead = await readGitState(work);
  assert.match(leftoverProblem([{ dir: work, report: ahead }]) ?? "", /1 commit\(s\) in .* not pushed to origin\//);

  assert.equal(await readGitState(root), null);
});

test("changes that predate the agent are not its own", async () => {
  const { work } = repoWithRemote();
  writeFileSync(path.join(work, "users-wip.txt"), "wip");
  writeFileSync(path.join(work, "a.txt"), "edited before the agent");
  git(work, "commit", "-qam", "user's unpushed commit");
  const baseline = await captureBaseline(work);
  assert.equal(baseline?.dirty.length, 1);

  const untouched = await excludeBaseline(work, (await readGitState(work))!, baseline);
  assert.equal(leftoverProblem([{ dir: work, report: untouched }]), null);

  writeFileSync(path.join(work, "agents.txt"), "new");
  const agentDirty = await excludeBaseline(work, (await readGitState(work))!, baseline);
  assert.deepEqual(agentDirty.dirtyFiles, ["?? agents.txt"]);

  git(work, "add", "agents.txt");
  git(work, "commit", "-qm", "agent's commit");
  const agentAhead = await excludeBaseline(work, (await readGitState(work))!, baseline);
  assert.equal(agentAhead.state.ahead, 1);
  assert.match(leftoverProblem([{ dir: work, report: agentAhead }]) ?? "", /1 commit\(s\)/);
});

test("the pointer and the description open with the same trigger", () => {
  assert.ok(WRAP_UP_DESCRIPTION.startsWith(WRAP_UP_POINTER.replace("load wrap_up and call", "call")));
  assert.match(WRAP_UP_POINTER, /ready to archive\), load wrap_up and call it as your final action\.$/);
  assert.match(WRAP_UP_DESCRIPTION, /skip this tool/);
  assert.doesNotMatch(WRAP_UP_DESCRIPTION, /end your turn|plain text/i);
  assert.equal((wrapUpTool as unknown as { alwaysLoad?: boolean }).alwaysLoad, true);
});

test("archiving warns only about follow-ups still open on a visible agent", () => {
  const at = "2026-12-28T00:00:00Z";
  const agent = (status: string, extra = {}) => ({ title: "Sync job", metadata: { "fdx.wrapUp": { id: "a", status, at } }, ...extra });
  assert.equal(openFollowUpWarnings([agent("continued")])[0]?.message, '"Sync job" has not finished the follow-ups you asked for.');
  assert.deepEqual(
    openFollowUpWarnings([
      agent("ready"),
      agent("superseded"),
      { title: "Never wrapped up", metadata: {} },
      agent("continued", { archivedAt: at }),
      agent("continued", { background: true }),
    ]),
    [],
  );
});
