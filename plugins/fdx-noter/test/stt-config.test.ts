import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveStt } from "../server/stt-config.ts";

const env = { OPENAI_API_KEY: "host-key" };

test("a server chosen in the settings never receives the host's OpenAI key", () => {
  const config = resolveStt({ baseUrl: "https://speech.example.com/v1/" }, env);
  assert.deepEqual(config, { apiKey: null, baseUrl: "https://speech.example.com/v1", fields: { model: "whisper-1", response_format: "json" } });
  assert.equal((resolveStt({ baseUrl: "not a url" }, env) as { apiKey: unknown }).apiKey, null);
  assert.equal((resolveStt({ baseUrl: "https://api.openai.com.evil.test/v1" }, env) as { apiKey: unknown }).apiKey, null);
});

test("a saved key and model go to the saved server unchanged", () => {
  assert.deepEqual(resolveStt({ baseUrl: "https://s.example/v1", apiKey: "own", model: "example/transcribe", language: "pt" }, env), {
    apiKey: "own", baseUrl: "https://s.example/v1", fields: { model: "example/transcribe", response_format: "json", language: "pt" },
  });
});

test("OpenAI itself uses the host key and replaces retiring models", () => {
  for (const model of [undefined, "whisper-1", "gpt-4o-transcribe", "gpt-4o-mini-transcribe-2025-12-15"]) {
    const config = resolveStt({ model, language: "pt" }, env);
    assert.deepEqual(config, { apiKey: "host-key", baseUrl: "https://api.openai.com/v1",
      fields: { model: "gpt-transcribe", response_format: "json", "languages[]": "pt" } });
  }
  assert.ok("reason" in resolveStt({}, {}));
  assert.ok("reason" in resolveStt({ provider: "local" }, env));
});
