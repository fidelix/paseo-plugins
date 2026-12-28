import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { transcribeRpc } from "../shared/contracts";
import { resolveStt } from "./stt-config";

/**
 * Dictation for notes. The plugin process inherits the daemon's environment, so
 * it finds the same `config.json` and OpenAI variables Paseo uses; see `resolveStt`.
 */

const TIMEOUT_MS = 60_000;

type Result = RpcOutput<typeof transcribeRpc>;

export async function transcribe(input: RpcInput<typeof transcribeRpc>): Promise<Result> {
  const config = await readSttConfig();
  if ("reason" in config) return { status: "unavailable", reason: config.reason };
  const audio = Buffer.from(input.audio, "base64");
  if (audio.byteLength === 0) return { status: "failed", reason: "The recording is empty." };
  const form = multipart(config.fields, { name: `note.${extensionFor(input.mimeType)}`, type: input.mimeType, data: audio });
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${config.baseUrl}/audio/transcriptions`, {
      method: "POST",
      headers: { ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}), "content-type": form.type },
      body: form.body,
      signal: abort.signal,
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 200);
      return { status: "failed", reason: `Transcription failed (${response.status}). ${detail}`.trim() };
    }
    const body = (await response.json()) as { text?: unknown };
    return { status: "ok", text: typeof body.text === "string" ? body.text.trim() : "" };
  } catch (error) {
    if (abort.signal.aborted) return { status: "failed", reason: "Transcription timed out." };
    return { status: "failed", reason: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

function multipart(fields: Record<string, string>, file: { name: string; type: string; data: Buffer }) {
  const boundary = `fdx-noter-${randomBytes(12).toString("hex")}`;
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\n` +
        `Content-Type: ${file.type.replace(/[\r\n]/g, "")}\r\n\r\n`,
    ),
    file.data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return { type: `multipart/form-data; boundary=${boundary}`, body: new Uint8Array(Buffer.concat(parts)) };
}

async function readSttConfig(): Promise<ReturnType<typeof resolveStt>> {
  const home = process.env.PASEO_HOME?.trim() || path.join(os.homedir(), ".paseo");
  let stt: Record<string, unknown> = {};
  try {
    const config = JSON.parse(await readFile(path.join(home, "config.json"), "utf8"));
    const value = config?.features?.dictation?.stt;
    if (value && typeof value === "object") stt = value;
  } catch {
    // No config file: environment variables may still configure OpenAI.
  }
  return resolveStt(stt, process.env);
}

function extensionFor(mimeType: string): string {
  const type = mimeType.split(";")[0]!.trim().toLowerCase();
  if (type.endsWith("/ogg")) return "ogg";
  if (type.endsWith("/mp4") || type.endsWith("/m4a") || type.endsWith("/aac")) return "m4a";
  if (type.endsWith("/wav") || type.endsWith("/x-wav")) return "wav";
  if (type.endsWith("/mpeg")) return "mp3";
  return "webm";
}
