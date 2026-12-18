// Run with tsx --test server/retention-open.integration.ts
// Integration test using the SDK's local SQLite implementation, without network access.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { closeLocalStore, openStoreAt, withSessionOpening } from "./local-store.js";
import { pruneStoreAt } from "./retention-run.js";
import { DEFAULT_RETENTION_CONFIG } from "./retention.js";

test("retention cannot dispose a new session's empty SQLite store before its first write", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "cursor-open-"));
  try {
    await withSessionOpening(root, async () => {
      const store = await openStoreAt(root, root);
      const result = await pruneStoreAt(root, DEFAULT_RETENTION_CONFIG);
      await store.agents.list({ filter: { limit: 1 } });
      assert.equal(result.storeRemoved, false);
    });
    assert.equal((await pruneStoreAt(root, DEFAULT_RETENTION_CONFIG)).storeRemoved, true);
  } finally {
    await closeLocalStore(root);
    rmSync(root, { recursive: true, force: true });
  }
});
