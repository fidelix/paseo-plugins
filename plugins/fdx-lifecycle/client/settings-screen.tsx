import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  Loading,
  ScrollView,
  SettingsCard,
  SettingsSection,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { lifecycleSettings } from "../shared/settings";

export function LifecycleSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const settings = useSettings(lifecycleSettings);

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
      <SettingsSection title="Workspace stage">
        <SettingsCard>
          <SettingsSwitch
            label="Track lifecycle stage"
            hint="Let agents set and update workspace stages (Ideation to Post) for the sidebar progress bar. Domain tagging and wrap-up cards stay on."
            value={values.trackStage}
            disabled={saving}
            onValueChange={(trackStage) => void save({ ...values, trackStage }, revision)}
          />
        </SettingsCard>
      </SettingsSection>
    </ScrollView>
  );
}
