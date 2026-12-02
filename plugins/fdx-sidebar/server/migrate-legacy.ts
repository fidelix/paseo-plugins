import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const LEGACY_PLUGIN_ID = "better-sidebar";
const TARGET_PLUGIN_ID = "fdx-sidebar";
const MIGRATION_MARKER = ".migrated-from-better-sidebar";

export interface LegacyMigrationResult {
  readonly status: "already-migrated" | "no-legacy-source" | "migrated" | "failed";
  readonly copiedFiles: readonly string[];
}

function resolvePaseoHome(): string {
  const fromEnv = process.env.PASEO_HOME?.trim();
  if (fromEnv && fromEnv.length > 0) return fromEnv;
  return path.join(os.homedir(), ".paseo");
}

/**
 * One-time synchronous host settings migration from `better-sidebar` to `fdx-sidebar`.
 *
 * Must run BEFORE `server.registerSettings(...)` in `index.server.ts` so Paseo loads the
 * copied host documents immediately on first boot.
 *
 * - Copies any missing `*.json` files from `<paseoHome>/plugin-settings/better-sidebar/`
 *   into `<paseoHome>/plugin-settings/fdx-sidebar/` with `0o600` permissions.
 * - Never modifies or deletes files inside `better-sidebar/`.
 * - Never overwrites existing `fdx-sidebar` settings files.
 * - Writes `.migrated-from-better-sidebar` so subsequent boots are a single `existsSync` check.
 */
export function migrateLegacyHostSettingsSync(): LegacyMigrationResult {
  try {
    const settingsRoot = path.join(resolvePaseoHome(), "plugin-settings");
    const sourceDir = path.join(settingsRoot, LEGACY_PLUGIN_ID);
    const targetDir = path.join(settingsRoot, TARGET_PLUGIN_ID);
    const markerPath = path.join(targetDir, MIGRATION_MARKER);

    if (fs.existsSync(markerPath)) {
      return { status: "already-migrated", copiedFiles: [] };
    }

    if (!fs.existsSync(sourceDir)) {
      return { status: "no-legacy-source", copiedFiles: [] };
    }

    fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });

    const copiedFiles: string[] = [];
    for (const entry of fs.readdirSync(sourceDir)) {
      if (!entry.endsWith(".json")) continue;
      const sourcePath = path.join(sourceDir, entry);
      const targetPath = path.join(targetDir, entry);
      if (fs.existsSync(targetPath)) continue;

      const stat = fs.statSync(sourcePath);
      if (!stat.isFile()) continue;

      const content = fs.readFileSync(sourcePath);
      try {
        fs.writeFileSync(targetPath, content, { flag: "wx", mode: 0o600 });
        copiedFiles.push(entry);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException | null)?.code;
        if (code !== "EEXIST") throw error;
      }
    }

    const markerBody = JSON.stringify(
      {
        version: 1,
        from: LEGACY_PLUGIN_ID,
        migratedAt: new Date().toISOString(),
        copiedFiles,
      },
      null,
      2,
    );
    fs.writeFileSync(markerPath, `${markerBody}\n`, { mode: 0o600 });

    if (copiedFiles.length > 0) {
      console.info(
        `[fdx-sidebar] migrated ${copiedFiles.length} host setting(s) from ${LEGACY_PLUGIN_ID}: ${copiedFiles.join(", ")}`,
      );
    }

    return { status: "migrated", copiedFiles };
  } catch (error) {
    console.error("[fdx-sidebar] legacy host settings migration failed", error);
    return { status: "failed", copiedFiles: [] };
  }
}
