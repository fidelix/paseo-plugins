import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { openExternalUrl, useRpc, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/react-native";
import {
  ExternalLink,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { cursorSettings } from "../shared/settings";
import { cursorLoginStatusRpc, startCursorLoginRpc, validateCursorKeyRpc } from "../shared/validate";

type LoginPhase = "idle" | "waiting" | "done" | "expired";

export function CursorSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(cursorSettings);
  const validateKey = useRpc(validateCursorKeyRpc);
  const startLogin = useRpc(startCursorLoginRpc);
  const loginStatus = useRpc(cursorLoginStatusRpc);
  const toast = useToast();
  const [draft, setDraft] = useState<string | null>(null);
  const [retentionDraft, setRetentionDraft] = useState<string | null>(null);
  const [maxMbDraft, setMaxMbDraft] = useState<string | null>(null);
  const [persistDraft, setPersistDraft] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loginPhase, setLoginPhase] = useState<LoginPhase>("idle");
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [loginEmail, setLoginEmail] = useState<string | null>(null);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollDeadline = useRef(0);

  const styles = useMemo(
    () => ({
      muted: { color: theme.colors.foregroundMuted, fontSize: 14 },
      error: { color: theme.colors.statusDanger, fontSize: 14 },
      ok: { color: theme.colors.statusSuccess, fontSize: 14 },
    }),
    [theme],
  );

  useEffect(() => {
    let cancelled = false;
    loginStatus({})
      .then((state) => {
        if (cancelled || state.phase !== "done") return;
        setLoginPhase("done");
        setLoginEmail(state.email ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (pollTimer.current) clearTimeout(pollTimer.current);
    };
  }, []);

  async function pollOnce(): Promise<boolean> {
    try {
      const state = await loginStatus({});
      if (state.phase === "done") {
        setLoginPhase("done");
        setLoginEmail(state.email ?? null);
        toast.show("Signed in with Cursor", { variant: "success" });
        return true;
      }
      if (state.phase === "expired") {
        setLoginPhase("expired");
        return true;
      }
      if (state.phase === "waiting" && state.loginUrl && state.loginUrl !== loginUrl) {
        setLoginUrl(state.loginUrl);
      }
      return false;
    } catch {
      // Transient RPC failure: keep polling until the deadline.
      return false;
    }
  }

  function schedulePoll() {
    if (pollTimer.current) clearTimeout(pollTimer.current);
    pollTimer.current = setTimeout(async () => {
      pollTimer.current = null;
      if (Date.now() >= pollDeadline.current) {
        // One last status read so an expiry already recorded daemon-side
        // surfaces instead of a client-side timeout message.
        await pollOnce();
        setLoginPhase((phase) => (phase === "waiting" ? "expired" : phase));
        return;
      }
      const settled = await pollOnce();
      if (!settled) schedulePoll();
    }, 5000);
  }

  async function beginLogin() {
    try {
      const result = await startLogin({});
      if (!result.ok || !result.loginUrl) {
        toast.error(result.message);
        return;
      }
      setLoginUrl(result.loginUrl);
      setLoginPhase("waiting");
      void openExternalUrl(result.loginUrl);
      // 5-minute window, matching the daemon poll deadline; the flow simply
      // restarts from this screen afterwards (no auto-retry).
      pollDeadline.current = Date.now() + 5 * 60 * 1000;
      schedulePoll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start sign-in");
    }
  }

  // Save always validates first: a key that fails the check is never stored.
  async function save() {
    if (settings.status !== "ready") return;
    const trimmed = value.trim();
    if (!trimmed) {
      toast.error("Paste a key first");
      return;
    }
    setChecking(true);
    try {
      const result = await validateKey({ apiKey: trimmed });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Key check failed");
      return;
    } finally {
      setChecking(false);
    }
    setSaving(true);
    try {
      const ok = await settings.save({ ...settings.values, apiKey: trimmed }, revision);
      if (ok) {
        setDraft(null);
        toast.show("Cursor API key saved", { variant: "success" });
      } else {
        toast.error(settings.saveError ?? "Could not save settings");
      }
    } finally {
      setSaving(false);
    }
  }

  // `save` replaces the whole document, so every save starts from the stored
  // values. Empty numeric fields mean "back to the built-in default"; 0
  // disables that prune.
  async function saveRetention(): Promise<void> {
    if (settings.status !== "ready") return;
    const retentionValue =
      retentionDraft ?? settings.values.storeRetentionDays?.toString() ?? "";
    const maxMbValue =
      maxMbDraft ?? settings.values.storeMaxMb?.toString() ?? "";
    const persistValue =
      persistDraft ?? settings.values.persistRunEvents ?? false;
    const parse = (text: string, max: number): number | undefined | null => {
      const trimmed = text.trim();
      if (!trimmed) return undefined;
      if (!/^\d+$/.test(trimmed)) return null;
      const value = Number(trimmed);
      return value <= max ? value : null;
    };
    const retentionDays = parse(retentionValue, 3650);
    const maxMb = parse(maxMbValue, 10_000_000);
    if (retentionDays === null || maxMb === null) {
      toast.error("Retention values must be whole numbers (days up to 3650, MB up to 10,000,000)");
      return;
    }
    const { storeRetentionDays: _days, storeMaxMb: _mb, ...rest } = settings.values;
    const ok = await settings.save(
      {
        ...rest,
        ...(retentionDays !== undefined ? { storeRetentionDays: retentionDays } : {}),
        ...(maxMb !== undefined ? { storeMaxMb: maxMb } : {}),
        persistRunEvents: persistValue,
      },
      settings.revision,
    );
    if (ok) {
      setRetentionDraft(null);
      setMaxMbDraft(null);
      setPersistDraft(null);
      toast.show("Retention settings saved", { variant: "success" });
    } else {
      toast.error(settings.saveError ?? "Could not save settings");
    }
  }

  async function saveCodeMode(next: boolean): Promise<void> {
    if (settings.status !== "ready") return;
    const ok = await settings.save({ ...settings.values, codeMode: next }, settings.revision);
    if (!ok) toast.error(settings.saveError ?? "Could not save settings");
  }

  if (settings.status === "loading") {
    return <Text style={styles.muted}>Loading Cursor settings…</Text>;
  }
  if (settings.status === "error" || settings.status === "invalid") {
    return <Text style={styles.error}>{settings.error}</Text>;
  }

  const revision = settings.revision;
  const stored = settings.values.apiKey ?? "";
  const value = draft ?? stored;
  const dirty = value !== stored;
  const busy = checking || saving || settings.saving;

  const storedRetention = settings.values.storeRetentionDays?.toString() ?? "";
  const storedMaxMb = settings.values.storeMaxMb?.toString() ?? "";
  const retentionValue = retentionDraft ?? storedRetention;
  const maxMbValue = maxMbDraft ?? storedMaxMb;
  const persistValue = persistDraft ?? settings.values.persistRunEvents ?? false;
  const retentionDirty =
    retentionValue !== storedRetention ||
    maxMbValue !== storedMaxMb ||
    persistValue !== (settings.values.persistRunEvents ?? false);

  const connection = stored
    ? { text: "API key", hint: "Agents use the key saved below.", style: styles.ok }
    : loginPhase === "done"
      ? {
          text: "Signed in",
          hint: loginEmail ? `Signed in as ${loginEmail}.` : "Signed in with your Cursor account.",
          style: styles.ok,
        }
      : {
          text: "Not set",
          hint: "Sign in or save a key. CURSOR_API_KEY on the daemon also works.",
          style: styles.muted,
        };

  return (
    <View>
      <SettingsSection title="Connection" info="Usage bills to your Cursor plan, as it does in the Cursor editor. Signing in to the Cursor CLI does not carry over.">
        <SettingsCard>
          <SettingsRow label="Status" hint={connection.hint}>
            <Text style={connection.style}>{connection.text}</Text>
          </SettingsRow>
          {loginPhase === "waiting" && loginUrl ? (
            <SettingsAction
              label="Finish in your browser"
              hint="This screen checks every few seconds for 5 minutes."
              actionLabel="Open link"
              onPress={() => void openExternalUrl(loginUrl)}
            />
          ) : (
            <SettingsAction
              label="Cursor account"
              hint={
                loginPhase === "expired"
                  ? "The last sign-in timed out. Start again."
                  : "Creates a key named Paseo in your account. Nothing to paste."
              }
              actionLabel={loginPhase === "done" ? "Signed in" : "Sign in with Cursor"}
              disabled={loginPhase === "done"}
              onPress={() => void beginLogin()}
            />
          )}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="API key" info="Saved in this plugin's settings on the Paseo host. A saved key takes priority over a sign-in.">
        <SettingsCard>
          <SettingsInput
            label="Key"
            hint="A user or service-account key, starting with crsr_."
            placeholder="crsr_…"
            secureTextEntry
            initialValue={stored}
            onChangeText={(text) => setDraft(text)}
          />
          <SettingsAction
            label="Save key"
            hint={
              !dirty && stored
                ? "Saved and checked."
                : "Checked with Cursor before saving. The check uses no credits."
            }
            actionLabel={checking ? "Checking…" : saving ? "Saving…" : "Check and save"}
            disabled={busy || !value.trim()}
            onPress={() => void save()}
          />
          <SettingsRow label="Get a key" hint="Create one in the Cursor dashboard.">
            <ExternalLink href="https://cursor.com/dashboard/api">cursor.com/dashboard/api</ExternalLink>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title="Code mode"
        info="In Bypass, agents reach Paseo's MCP tools only through a codemode tool that runs JavaScript in a sandbox, so chained calls cost one tool call. Scripts run without review, like every Bypass call. Other modes call the tools directly. Daemon env CURSOR_SDK_CODE_MODE=0 turns it off regardless."
      >
        <SettingsCard>
          <SettingsSwitch
            label="Code mode"
            hint="On by default. Applies from the next prompt."
            value={settings.values.codeMode ?? true}
            disabled={settings.saving}
            onValueChange={(next) => void saveCodeMode(next)}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title="Local store retention"
        info="Sessions persist in SQLite under ~/.cursor/sdk/paseo-plugin/sqlite on this host. Retention deletes whole stored sessions so the store cannot grow without bound; Paseo's own timeline is not affected. Daemon env CURSOR_SDK_STORE_RETENTION_DAYS, CURSOR_SDK_STORE_MAX_MB and CURSOR_SDK_PERSIST_RUN_EVENTS override these settings."
      >
        <SettingsCard>
          <SettingsInput
            label="Retention (days)"
            hint="Delete stored sessions untouched for this long. Default 30. 0 disables age-based deletion."
            placeholder="30"
            initialValue={storedRetention}
            onChangeText={(text) => setRetentionDraft(text)}
          />
          <SettingsInput
            label="Max per workspace (MB)"
            hint="Size cap per workspace store (index plus stored conversations); oldest sessions go first. Default 4096 (about 4 GB). 0 disables the cap."
            placeholder="4096"
            initialValue={storedMaxMb}
            onChangeText={(text) => setMaxMbDraft(text)}
          />
          <SettingsSwitch
            label="Persist run events"
            hint="Off by default. The durable run-event log was most of the store's growth; history replays from checkpoints either way."
            value={persistValue}
            onValueChange={(next) => setPersistDraft(next)}
          />
          <SettingsAction
            label="Retention"
            hint={
              retentionDirty
                ? "Saved values apply on the next retention sweep (startup, store open, or daily)."
                : "Saved. Values apply on the next retention sweep (startup, store open, or daily)."
            }
            actionLabel={settings.saving ? "Saving…" : "Save retention"}
            disabled={settings.saving || !retentionDirty}
            onPress={() => void saveRetention()}
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}
