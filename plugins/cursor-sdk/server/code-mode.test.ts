// Code mode over real MCP servers (streamable HTTP on loopback, and stdio)
// through pi-mcp and pi-codemode's sandbox.
// Run: node --test server/code-mode.test.ts
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { after, before, describe, it } from "node:test";
import { build } from "esbuild";
import type * as CodeModeModule from "./code-mode.js";

const require = createRequire(import.meta.url);
// Resolve the dependencies from this checkout, not an installed copy.
process.env["CURSOR_PROVIDER_PLUGIN_DIR"] = process.cwd();

const bundle = await build({
  entryPoints: ["server/code-mode.ts"], bundle: true, write: false, platform: "node", format: "cjs", packages: "external",
});
const mod = { exports: {} as typeof CodeModeModule };
new Function("module", "exports", "require", bundle.outputFiles[0]!.text)(mod, mod.exports, require);
const codeMode = mod.exports;

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

type Content = Array<{ type: string; text?: string; data?: string }>;
function texts(result: unknown): string {
  return ((result as { content: Content }).content ?? []).flatMap((item) => (item.text ? [item.text] : [])).join("\n---\n");
}

describe("code mode results", () => {
  it("keeps partial output and names the calls already made when a script fails", () => {
    const result = codeMode.formatResult({
      ok: false,
      error: { kind: "timeout", message: "Execution timed out after 10 ms" },
      output: [{ type: "text", text: "halfway" }, { type: "text", text: "log line", console: true }],
      calls: [{ name: "mcp__paseo__create_agent", status: "ok", durationMs: 3 }],
    });
    assert.equal(
      texts(result),
      "halfway\n---\n<console_output>\nlog line\n</console_output>\n---\nScript error:\nScript timed out: Execution timed out after 10 ms\n\n" +
        "Tool calls made before the failure (they are not undone): mcp__paseo__create_agent (ok)",
    );
    assert.equal((result as { isError?: boolean }).isError, true);
  });
});

describe("code mode over real MCP servers", () => {
  let server: Server;
  let base: string;
  const token = "secret-token";
  const context = { signal: new AbortController().signal };

  before(async () => {
    const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
    const { StreamableHTTPServerTransport } = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
    const { z } = require("zod");
    server = createServer(async (req, res) => {
      if (req.headers.authorization !== `Bearer ${token}`) {
        res.writeHead(401).end();
        return;
      }
      const mcp = new McpServer({ name: "fixture", version: "1.0.0" }, { instructions: "Paseo agents and workspaces." });
      mcp.registerTool(
        "list_agents",
        { description: "List agents.", inputSchema: { status: z.string().optional() } },
        async ({ status }: { status?: string }) => ({
          content: [{
            type: "text",
            text: JSON.stringify([{ id: "a1", status: "running" }, { id: "a2", status: "idle" }]
              .filter((agent) => !status || agent.status === status)),
          }],
        }),
      );
      mcp.registerTool("screenshot", { description: "Take a screenshot." }, async () => ({
        content: [{ type: "image", data: PIXEL, mimeType: "image/png" }],
      }));
      mcp.registerTool("fail", { description: "Always fails." }, async () => ({
        isError: true,
        content: [{ type: "text", text: "nope" }],
      }));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => void transport.close());
      await mcp.connect(transport);
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
      if (req.url === "/slow" && body?.method === "initialize") await new Promise((resolve) => setTimeout(resolve, 2_500));
      await transport.handleRequest(req, res, body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  });

  after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const http = (path: string, secret = token) =>
    ({ type: "http", url: `${base}${path}`, headers: { Authorization: `Bearer ${secret}` } }) as const;
  const stdio: { type: "stdio"; command: string; args: string[] } = {
    type: "stdio",
    command: process.execPath,
    args: ["-e", [
      'const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");',
      'const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");',
      'const mcp = new McpServer({ name: "local", version: "1.0.0" });',
      'mcp.registerTool("pwd", { description: "Working directory." }, async () => ({ content: [{ type: "text", text: process.cwd() }] }));',
      "mcp.connect(new StdioServerTransport());",
    ].join("\n")],
  };

  it("takes over HTTP and stdio servers and hands scripts whole MCP results", async () => {
    const instance = codeMode.createCodeMode({ paseo: http("/mcp"), local: stdio }, process.cwd());
    try {
      const turn = await instance.turn();
      assert.deepEqual(turn.covered, ["paseo", "local"]);
      const tool = turn.tools["codemode"]!;
      assert.match(tool.description ?? "", /- mcp__local\n- mcp__paseo: Paseo agents and workspaces\./);
      const ran = await tool.execute({
        code: [
          'const listed = await tools.mcp__paseo__list_agents({ status: "running" });',
          "const failed = await tools.mcp__paseo__fail({});",
          "const shot = await tools.mcp__paseo__screenshot({});",
          "image(shot.content[0]);",
          'console.log("cwd", (await tools.mcp__local__pwd({})).content[0].text);',
          "store(\"seen\", JSON.parse(listed.content[0].text).map((a) => a.id));",
          "return { failed: failed.isError, seen: load(\"seen\") };",
        ].join("\n"),
      }, context);
      const content = (ran as { content: Content }).content;
      assert.deepEqual(content[0], { type: "image", data: PIXEL, mimeType: "image/png" });
      assert.equal(
        texts(ran),
        `{\n  "failed": true,\n  "seen": [\n    "a1"\n  ]\n}\n---\n<console_output>\ncwd ${process.cwd()}\n</console_output>`,
      );
      const api = await tool.execute({ code: 'return await api("paseo");' }, context);
      assert.match(texts(api), /list_agents/);
      const sandboxed = await tool.execute(
        { code: "return [typeof fetch, typeof require, typeof process, typeof setTimeout].join();" },
        context,
      );
      assert.equal(texts(sandboxed), "undefined,undefined,undefined,undefined");
    } finally {
      await instance.close();
    }
  });

  it("lists a slow server as connecting, and a script's call waits for it", async () => {
    const instance = codeMode.createCodeMode({ slow: http("/slow") }, process.cwd());
    try {
      const turn = await instance.turn();
      assert.deepEqual(turn.covered, ["slow"]);
      assert.match(turn.tools["codemode"]!.description ?? "", /mcp__slow \(connecting/);
      const ran = await turn.tools["codemode"]!.execute(
        { code: 'return (await tools.mcp__slow__list_agents({})).content[0].text;' },
        context,
      );
      assert.match(texts(ran), /"a1"/);
    } finally {
      await instance.close();
    }
  });

  it("leaves servers that fail to connect to the SDK", async () => {
    const instance = codeMode.createCodeMode({ paseo: http("/mcp", "wrong") }, process.cwd());
    try {
      assert.deepEqual(await instance.turn(), { tools: {}, covered: [] });
    } finally {
      await instance.close();
    }
  });
});
