import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { transcribeRpc } from "../shared/contracts";

/**
 * Dictation for notes. The plugin process inherits the daemon's environment, so
 * it finds the same `config.json` and the same OpenAI fallbacks Paseo uses:
 * inline settings first, then OPENAI_STT_*, then OPENAI_*.
 */

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_MODEL = "whisper-1";
const TIMEOUT_MS = 60_000;

interface SttConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  language: string | null;
}

type Result = RpcOutput<typeof transcribeRpc>;

export async function transcribe(input: RpcInput<typeof transcribeRpc>): Promise<Result> {
  const config = await readSttConfig();
  if ("reason" in config) return { status: "unavailable", reason: config.reason };
  const audio = Buffer.from(input.audio, "base64");
  if (audio.byteLength === 0) return { status: "failed", reason: "The recording is empty." };
  const fields: Record<string, string> = { model: config.model, response_format: "json" };
  if (config.language) fields.language = config.language;
  const form = multipart(fields, { name: `note.${extensionFor(input.mimeType)}`, type: input.mimeType, data: audio });
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${config.baseUrl.replace(/\/+$/, "")}/audio/transcriptions`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.apiKey}`, "content-type": form.type },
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

async function readSttConfig(): Promise<SttConfig | { reason: string }> {
  const home = process.env.PASEO_HOME?.trim() || path.join(os.homedir(), ".paseo");
  let stt: Record<string, unknown> = {};
  try {
    const config = JSON.parse(await readFile(path.join(home, "config.json"), "utf8"));
    const value = config?.features?.dictation?.stt;
    if (value && typeof value === "object") stt = value;
  } catch {
    // No config file: environment variables may still configure OpenAI.
  }
  const provider = typeof stt.provider === "string" ? stt.provider : "openai";
  if (provider !== "openai") {
    return { reason: `Notes can only dictate with the OpenAI speech provider; Paseo dictation uses "${provider}".` };
  }
  const env = process.env;
  const apiKey = first(stt.apiKey, env.OPENAI_STT_API_KEY, env.OPENAI_API_KEY);
  if (!apiKey) return { reason: "Set up OpenAI dictation in Paseo's voice settings to dictate notes." };
  return {
    apiKey,
    baseUrl: first(stt.baseUrl, env.OPENAI_STT_BASE_URL, env.OPENAI_BASE_URL) ?? DEFAULT_BASE_URL,
    model: first(env.STT_MODEL, stt.model) ?? DEFAULT_MODEL,
    language: first(stt.language) ?? null,
  };
}

function first(...values: unknown[]): string | undefined {
  for (const value of values) if (typeof value === "string" && value.trim()) return value.trim();
  return undefined;
}

function extensionFor(mimeType: string): string {
  const type = mimeType.split(";")[0]!.trim().toLowerCase();
  if (type.endsWith("/ogg")) return "ogg";
  if (type.endsWith("/mp4") || type.endsWith("/m4a") || type.endsWith("/aac")) return "m4a";
  if (type.endsWith("/wav") || type.endsWith("/x-wav")) return "wav";
  if (type.endsWith("/mpeg")) return "mp3";
  return "webm";
}
