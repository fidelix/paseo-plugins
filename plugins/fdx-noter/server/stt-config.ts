/**
 * Where to send a dictated note, by the same rules as Paseo 0.23's own dictation.
 * Pure, so it runs under `node --test`.
 */

const OFFICIAL_HOST = "api.openai.com";
const DEFAULT_BASE_URL = `https://${OFFICIAL_HOST}/v1`;
const OFFICIAL_MODEL = "gpt-transcribe";
/** OpenAI is retiring these; Paseo sends `gpt-transcribe` in their place. */
const RETIRING = /^(?:whisper-1|gpt-4o(?:-mini)?-transcribe(?:-.+)?)$/;

export interface SttConfig {
  /** Null for a compatible server that needs none. */
  apiKey: string | null;
  baseUrl: string;
  /** Form fields other than the audio. */
  fields: Record<string, string>;
}

export function resolveStt(
  stt: Record<string, unknown>,
  env: Record<string, string | undefined>,
): SttConfig | { reason: string } {
  const provider = typeof stt.provider === "string" ? stt.provider : "openai";
  if (provider !== "openai") {
    return { reason: `Notes can only dictate with the OpenAI speech provider; Paseo dictation uses "${provider}".` };
  }
  const saved = first(stt.baseUrl);
  const baseUrl = saved ?? first(env.OPENAI_STT_BASE_URL, env.OPENAI_BASE_URL) ?? DEFAULT_BASE_URL;
  const official = isOfficial(baseUrl);
  // A server chosen in the settings must never receive the host's own OpenAI key.
  const apiKey = first(stt.apiKey) ?? (saved && !official ? undefined : first(env.OPENAI_STT_API_KEY, env.OPENAI_API_KEY));
  if (!apiKey && official) return { reason: "Set up OpenAI dictation in Paseo's voice settings to dictate notes." };

  const configured = first(env.STT_MODEL, stt.model);
  const model = official
    ? !configured || RETIRING.test(configured) ? OFFICIAL_MODEL : configured
    : configured ?? "whisper-1";
  const fields: Record<string, string> = { model, response_format: "json" };
  const language = first(stt.language);
  if (language) fields[/^gpt-transcribe(?:-|$)/.test(model) ? "languages[]" : "language"] = language;
  return { apiKey: apiKey ?? null, baseUrl: baseUrl.replace(/\/+$/, ""), fields };
}

/** An invalid URL counts as another server, so the host's key stays home. */
function isOfficial(url: string): boolean {
  try { return new URL(url).hostname.toLowerCase() === OFFICIAL_HOST; } catch { return false; }
}

function first(...values: unknown[]): string | undefined {
  for (const value of values) if (typeof value === "string" && value.trim()) return value.trim();
  return undefined;
}
