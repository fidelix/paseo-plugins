// Paseo's `config.systemPrompt` is additive: the daemon joins the agent's
// configured system prompt, daemon `appendSystemPrompt`, and plugin
// `agent.open.before` `appendSystemPrompt` entries into one string.
//
// `@cursor/sdk`'s `AgentOptions.systemPrompt` is neither additive nor
// generally available: it replaces Cursor's entire built-in harness prompt
// and is server-gated per account (`[invalid_argument] Custom system prompt
// is not enabled for this account`). Deliver Paseo's instructions as a
// `<system_instructions source="paseo">` block prepended to the first user
// message of a fresh conversation instead (matching Paseo's built-in Muse
// provider), and strip that wrapper on history replay so the timeline shows
// only what the user wrote.

const OPEN_TAG = '<system_instructions source="paseo">\n';
const CLOSE_TAG = "\n</system_instructions>";
const ESCAPED_CLOSE = "&lt;/system_instructions&gt;";

/** Trim and collapse absent or whitespace-only prompts to null. */
export function normalizeSystemPrompt(prompt: string | undefined): string | null {
  if (typeof prompt !== "string") return null;
  const trimmed = prompt.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Wrap the first user message of a fresh conversation with Paseo's additive
 * system instructions. Returns `userText` unchanged when `systemPrompt` is
 * absent or blank.
 */
export function prependSystemPrompt(
  userText: string,
  systemPrompt: string | null | undefined,
): string {
  const normalized = normalizeSystemPrompt(systemPrompt ?? undefined);
  if (!normalized) return userText;
  const safeBody = normalized.replaceAll("</system_instructions>", ESCAPED_CLOSE);
  const block = `${OPEN_TAG}${safeBody}${CLOSE_TAG}`;
  return userText.length > 0 ? `${block}\n\n${userText}` : block;
}

/**
 * Remove a leading `<system_instructions source="paseo">` block injected by
 * `prependSystemPrompt` when replaying stored history. User-authored text
 * without that exact wrapper is returned untouched.
 */
export function stripInjectedSystemPrompt(storedText: string): string {
  if (!storedText.startsWith(OPEN_TAG)) return storedText;
  const closeIdx = storedText.indexOf(CLOSE_TAG, OPEN_TAG.length);
  if (closeIdx === -1) return storedText;
  const afterClose = closeIdx + CLOSE_TAG.length;
  if (afterClose === storedText.length) return "";
  if (storedText.startsWith("\n\n", afterClose)) {
    return storedText.slice(afterClose + 2);
  }
  return storedText;
}
