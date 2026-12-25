import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo } from "@getpaseo/plugin/client";
import { Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useState, useSyncExternalStore } from "react";
import { ScrollView, Text, View } from "react-native";
import { archiveMany, type ArchiveTarget, errorText } from "./archive-many";
import { Button } from "./group-editor";
import { useT } from "./i18n";

interface ForceRequest {
  /** Workspaces the host refused to archive, each with the warning to acknowledge. */
  readonly targets: readonly ArchiveTarget[];
  /** Runs once every target is archived. */
  onDone?(): void;
}

let request: ForceRequest | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const read = () => request;

function setRequest(next: ForceRequest | null) {
  request = next;
  listeners.forEach((listener) => listener());
}

/**
 * Asks before archiving workspaces the host blocked with warnings. The dialog lives in the sidebar view,
 * because a row's hover buttons unmount as soon as the pointer leaves the row.
 */
export function askForceArchive(targets: readonly ArchiveTarget[], onDone?: () => void) {
  if (targets.length > 0) setRequest({ targets, onDone });
}

/** The warning without the "host · title: " prefix, since the dialog shows the title on its own line. */
function warningText({ ref, title, warning }: ArchiveTarget): string {
  const message = warning?.message ?? "";
  const prefix = `${ref.hostId} · ${title}: `;
  return message.startsWith(prefix) ? message.slice(prefix.length) : message;
}

export function ForceArchiveModal({ theme }: { theme: PluginTheme }) {
  const t = useT();
  const paseo = usePaseo();
  const toast = useToast();
  const current = useSyncExternalStore(subscribe, read, read);
  const [busy, setBusy] = useState(false);
  const force = async () => {
    if (!current || busy) return;
    setBusy(true);
    try {
      const { failures } = await archiveMany(paseo, current.targets, () => {});
      // A warning that changed since it was shown needs a new confirmation.
      const changed = failures.filter((failure) => failure.warning);
      const failed = failures.filter((failure) => !failure.warning);
      if (failed.length > 0) {
        const text = failed.map((failure) => `${failure.title}: ${failure.error}`).join("\n");
        toast.show(t("row.archiveFailed", { error: text }), { variant: "error" });
      }
      const onDone = failed.length > 0 ? undefined : current.onDone;
      setRequest(changed.length > 0 ? { targets: changed, onDone } : null);
      if (changed.length === 0) onDone?.();
    } catch (error) {
      toast.show(t("row.archiveFailed", { error: errorText(error) }), { variant: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={t("workspaceMenu.forceArchiveTitle")}
      open={current !== null}
      onOpenChange={(open) => {
        if (!open && !busy) setRequest(null);
      }}
    >
      <Modal.Content scrollable={false}>
        <ScrollView style={{ maxHeight: 280 }} contentContainerStyle={{ gap: 10 }}>
          {current?.targets.map((target) => (
            <View key={target.ref.key} style={{ gap: 2 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 18, fontWeight: "600" }}>
                {target.title}
              </Text>
              <Text style={{ color: theme.colors.statusDanger, fontSize: 13, lineHeight: 18 }}>{warningText(target)}</Text>
            </View>
          ))}
        </ScrollView>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingTop: 14 }}>
          <Button label={t("common.cancel")} disabled={busy} onPress={() => setRequest(null)} theme={theme} />
          <Button
            label={t("workspaceMenu.forceArchive")}
            tone="danger"
            disabled={busy}
            onPress={() => void force()}
            theme={theme}
          />
        </View>
      </Modal.Content>
    </Modal>
  );
}
