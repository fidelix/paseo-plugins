import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * The URL of every chip this plugin attaches. A chip's press opens its URL, and
 * the chip carries no page to open. Paseo 0.20.0 and later ask before opening a
 * custom scheme and then hand it to the OS; `about:` is a scheme they block, so
 * the press does nothing on every platform. Earlier releases ignore any URL that
 * is not HTTP(S). See ADR-016.
 */
export const CHIP_URL = "about:blank";

export const annotationItemSchema = z.object({
  id: z.string(),
  identifier: z.string(),
  title: z.string(),
  subtitle: z.string().optional(),
  url: z.url(),
  text: z.string(),
  resourceType: z.string(),
});

/** The attachment picker's search. Paseo sends only the query. */
export const searchRpc = defineRpc({
  name: "noter.search",
  input: z.object({ query: z.string() }),
  output: z.object({ items: z.array(annotationItemSchema) }),
});

/** Base64 audio up to about two minutes of compressed speech. */
const MAX_AUDIO_BASE64 = 4_000_000;
/** Base64 image up to about 7.5 MB. */
const MAX_IMAGE_BASE64 = 10_000_000;

/**
 * Speech to text with the daemon's dictation settings. Paseo gives plugins no
 * dictation API, so the server reads `features.dictation.stt` itself.
 */
export const transcribeRpc = defineRpc({
  name: "noter.transcribe",
  input: z.object({ audio: z.string().min(1).max(MAX_AUDIO_BASE64), mimeType: z.string().max(100) }),
  output: z.discriminatedUnion("status", [
    z.object({ status: z.literal("ok"), text: z.string() }),
    z.object({ status: z.literal("unavailable"), reason: z.string() }),
    z.object({ status: z.literal("failed"), reason: z.string() }),
  ]),
});

/** Writes an image pasted into a note to a file the agent can read. */
export const saveImageRpc = defineRpc({
  name: "noter.save-image",
  input: z.object({ data: z.string().min(1).max(MAX_IMAGE_BASE64), mimeType: z.string().max(100) }),
  output: z.object({ path: z.string() }),
});

/** The agent on screen, a ranking hint for `searchRpc`. */
export const reportFocusRpc = defineRpc({
  name: "noter.report-focus",
  input: z.object({ agentId: z.string().nullable() }),
  output: z.object({ ok: z.boolean() }),
});

