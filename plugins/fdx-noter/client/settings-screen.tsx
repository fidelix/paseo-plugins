import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useSettings, useTranslation, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  TextInput,
} from "@getpaseo/plugin/client/ui";
import { DEFAULT_LABELS, formatLabels, parseLabels } from "../shared/labels";
import { noterSettings, type NoterPrefs } from "../shared/settings";
import { messages } from "./i18n";

export function NoterSettings({ theme }: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  const settings = useSettings(noterSettings);
  const [labelsText, setLabelsText] = useState<string | null>(null);
  const [labelsError, setLabelsError] = useState<string | null>(null);
  const [labelsSaved, setLabelsSaved] = useState(false);
  const values = settings.status === "ready" ? settings.values : null;

  useEffect(() => {
    if (values && labelsText === null) setLabelsText(formatLabels(values.labels));
  }, [values, labelsText]);

  if (settings.status === "loading") return null;
  if (settings.status !== "ready" || !values) {
    return (
      <SettingsSection title={t("noter.settings.title")}>
        <SettingsCard>
          <SettingsAction
            label={settings.status === "invalid" || settings.status === "error" ? settings.error : ""}
            actionLabel={t("noter.settings.labelsReset")}
            onPress={() => void settings.reset()}
          />
        </SettingsCard>
      </SettingsSection>
    );
  }

  const set = <K extends keyof NoterPrefs>(key: K, value: NoterPrefs[K]) =>
    void settings.save({ ...values, [key]: value }, settings.revision);

  const saveLabels = async (text: string) => {
    const parsed = parseLabels(text);
    if ("error" in parsed) {
      setLabelsError(t("noter.settings.labelsError", { line: parsed.line, error: parsed.error }));
      return;
    }
    setLabelsError(null);
    const ok = await settings.save({ ...values, labels: parsed.labels }, settings.revision);
    setLabelsSaved(ok);
    if (ok) setLabelsText(formatLabels(parsed.labels));
  };

  const c = theme.colors;
  return (
    <View style={{ gap: 24 }}>
      <SettingsSection title={t("noter.settings.behavior")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("noter.settings.openOnSelect")}
            hint={t("noter.settings.openOnSelectHint")}
            value={values.openOnSelect}
            onValueChange={(value) => set("openOnSelect", value)}
          />
          <SettingsSwitch
            label={t("noter.settings.autoSave")}
            hint={t("noter.settings.autoSaveHint")}
            value={values.autoSave}
            onValueChange={(value) => set("autoSave", value)}
          />
          <SettingsSwitch
            label={t("noter.settings.focusComposer")}
            value={values.focusComposer}
            onValueChange={(value) => set("focusComposer", value)}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title={t("noter.settings.voice")}>
        <SettingsCard>
          <SettingsSelect
            label={t("noter.settings.voice")}
            hint={t("noter.settings.voiceHint")}
            value={values.voice}
            options={[
              { label: t("noter.settings.voiceOff"), value: "off" },
              { label: t("noter.settings.voiceButton"), value: "button" },
              { label: t("noter.settings.voiceAuto"), value: "auto" },
            ]}
            onValueChange={(value) => set("voice", value as NoterPrefs["voice"])}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title={t("noter.settings.display")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("noter.settings.composerRows")}
            hint={t("noter.settings.composerRowsHint")}
            value={values.composerRows}
            onValueChange={(value) => set("composerRows", value)}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title={t("noter.settings.labels")}>
        <SettingsCard>
          <SettingsRow label={t("noter.settings.labels")} hint={t("noter.settings.labelsHint")} error={labelsError ?? undefined}>
            <TextInput
              multiline
              value={labelsText ?? ""}
              onChangeText={(text: string) => {
                setLabelsText(text);
                setLabelsSaved(false);
              }}
              style={{
                minHeight: 200,
                padding: 10,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: c.border,
                color: c.foreground,
                fontFamily: "monospace",
                fontSize: theme.fontSize?.sm ?? 12,
                textAlignVertical: "top",
              }}
            />
            {labelsSaved && (
              <Text style={{ color: c.foregroundMuted, fontSize: theme.fontSize?.sm ?? 12, marginTop: 6 }}>
                {t("noter.settings.saved")}
              </Text>
            )}
          </SettingsRow>
          <SettingsAction
            label={t("noter.settings.labelsSave")}
            actionLabel={t("noter.settings.labelsSave")}
            disabled={settings.saving}
            onPress={() => void saveLabels(labelsText ?? "")}
          />
          <SettingsAction
            label={t("noter.settings.labelsReset")}
            actionLabel={t("noter.settings.labelsReset")}
            disabled={settings.saving}
            onPress={() => {
              setLabelsText(formatLabels(DEFAULT_LABELS));
              void saveLabels(formatLabels(DEFAULT_LABELS));
            }}
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}
