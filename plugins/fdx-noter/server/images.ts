import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { saveImageRpc } from "../shared/contracts";

/**
 * Images pasted into a note go to a file on the daemon's machine, where the
 * agent runs, and the note sends the path. The OS clears its temp directory.
 */

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

export async function saveImage(input: RpcInput<typeof saveImageRpc>): Promise<RpcOutput<typeof saveImageRpc>> {
  const extension = EXTENSIONS[input.mimeType.split(";")[0]!.trim().toLowerCase()];
  if (!extension) throw new Error("Only PNG, JPEG, GIF and WebP images can be attached to a note.");
  const directory = path.join(os.tmpdir(), "fdx-noter");
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, `note-${Date.now()}-${randomBytes(3).toString("hex")}.${extension}`);
  await writeFile(file, Buffer.from(input.data, "base64"));
  return { path: file };
}
