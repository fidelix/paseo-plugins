import { View } from "react-native";
import { useSettings, useTranslation, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { noterSettings, SILENCE_OPTIONS_MS, type NoterPrefs } from "../shared/settings";
import { messages } from "./i18n";
import { LabelsEditor } from "./labels-editor";

export function NoterSettings({ theme }: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  const settings = useSettings(noterSettings);
  const values = settings.status === "ready" ? settings.values : null;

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
    settings.save({ ...values, [key]: value }, settings.revision);

  return (
    <View style={{ gap: 24 }}>
      <SettingsSection title={t("noter.settings.behavior")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("noter.settings.openOnSelect")}
            hint={t("noter.settings.openOnSelectHint")}
            value={values.openOnSelect}
            onValueChange={(value) => void set("openOnSelect", value)}
          />
          <SettingsSwitch
            label={t("noter.settings.autoSave")}
            hint={t("noter.settings.autoSaveHint")}
            value={values.autoSave}
            onValueChange={(value) => void set("autoSave", value)}
          />
          <SettingsSwitch
            label={t("noter.settings.focusComposer")}
            value={values.focusComposer}
            onValueChange={(value) => void set("focusComposer", value)}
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
            onValueChange={(value) => void set("voice", value as NoterPrefs["voice"])}
          />
          <SettingsSelect
            label={t("noter.settings.voiceSilence")}
            hint={t("noter.settings.voiceSilenceHint")}
            disabled={values.voice === "off"}
            value={String(values.voiceSilenceMs)}
            options={SILENCE_OPTIONS_MS.map(ms => ({
              label: `${(ms / 1000).toLocaleString()} s`, value: String(ms),
            }))}
            onValueChange={value => void set("voiceSilenceMs", Number(value))}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title={t("noter.settings.display")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("noter.settings.composerRows")}
            hint={t("noter.settings.composerRowsHint")}
            value={values.composerRows}
            onValueChange={(value) => void set("composerRows", value)}
          />
        </SettingsCard>
      </SettingsSection>
      <LabelsEditor theme={theme} labels={values.labels} onSave={(labels) => set("labels", labels)} />
    </View>
  );
}
