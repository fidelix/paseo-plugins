import { useSettings, useTranslation, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  Loading,
  ScrollView,
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { grillSettings, type GrillOutputFormat } from "../shared/contract";
import { messages } from "./i18n";

export function GrillSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  const settings = useSettings(grillSettings);

  if (settings.status === "loading") return <Loading />;
  if (settings.status !== "ready") {
    return (
      <View style={{ flex: 1, padding: 20, backgroundColor: theme.colors.surface0 }}>
        <Text style={{ color: theme.colors.statusDanger }}>{settings.error}</Text>
      </View>
    );
  }

  const { values, revision, saving, save } = settings;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 16 : 24, gap: 16 }}
    >
      <SettingsSection title={t("settings.sectionBehavior")}>
        <SettingsCard>
          <SettingsSelect<GrillOutputFormat>
            label={t("settings.outputFormatLabel")}
            hint={t("settings.outputFormatHint")}
            value={values.outputFormat}
            disabled={saving}
            options={[
              { value: "compact", label: t("settings.outputCompact") },
              { value: "json", label: t("settings.outputJson") },
            ]}
            onValueChange={(outputFormat) => void save({ ...values, outputFormat }, revision)}
          />
          <SettingsSwitch
            label={t("settings.autoCollapseLabel")}
            hint={t("settings.autoCollapseHint")}
            value={values.autoCollapseAnswered}
            disabled={saving}
            onValueChange={(autoCollapseAnswered) => void save({ ...values, autoCollapseAnswered }, revision)}
          />
          <SettingsSwitch
            label={t("settings.autoAttachLabel")}
            hint={t("settings.autoAttachHint")}
            value={values.autoAttachToPrompt}
            disabled={saving}
            onValueChange={(autoAttachToPrompt) => void save({ ...values, autoAttachToPrompt }, revision)}
          />
        </SettingsCard>
      </SettingsSection>
    </ScrollView>
  );
}
