import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { hslToHex, isHexColor, normalizeHex } from "../shared/colors";
import { useT } from "./i18n";
import { CAN_PICK_SYSTEM_COLOR, openSystemColorPicker } from "./web";

/** One column per hue, around the wheel. */
const HUES = [0, 15, 30, 45, 60, 85, 120, 150, 175, 195, 215, 235, 260, 285, 310, 335];
/** One row per tone, light to dark; saturation eases off as colors darken so they stay readable. */
const TONES = [
  { saturation: 90, lightness: 82 },
  { saturation: 85, lightness: 70 },
  { saturation: 80, lightness: 58 },
  { saturation: 75, lightness: 47 },
  { saturation: 70, lightness: 37 },
];
const GRAYS = [92, 78, 64, 50, 36, 22];

const GRID: string[][] = [
  ...TONES.map(({ saturation, lightness }) => HUES.map((hue) => hslToHex(hue, saturation, lightness))),
  GRAYS.map((lightness) => hslToHex(0, 0, lightness)),
];

const FALLBACK = "#3b82f6";

/**
 * The last swatch in a color row: the custom color when one is set, otherwise a plus. Pressing it opens the
 * custom color panel, which the row renders where it has room.
 */
export function CustomColorSwatch({
  value,
  selected,
  expanded,
  size,
  ringWidth,
  onPress,
  disabled,
  theme,
}: {
  /** The custom color, or null when the current choice is a named one. */
  value: string | null;
  selected: boolean;
  expanded: boolean;
  size: number;
  ringWidth: number;
  onPress(): void;
  disabled?: boolean;
  theme: PluginTheme;
}) {
  const t = useT();
  const ring = size + ringWidth * 3;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ? t("a11y.color", { color: value }) : t("colors.custom")}
      accessibilityState={{ selected, expanded, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        width: ring,
        height: ring,
        borderRadius: ring / 2,
        borderWidth: ringWidth,
        borderColor: selected ? (value ?? theme.colors.foregroundMuted) : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: value ?? "transparent",
          borderWidth: value ? 0 : 1,
          borderStyle: value ? "solid" : "dashed",
          borderColor: theme.colors.foregroundMuted,
        }}
      >
        {value ? null : <Icon name={expanded ? "ChevronUp" : "Plus"} color={theme.colors.foregroundMuted} size={size - 6} />}
      </View>
    </Pressable>
  );
}

/** A grid of hues and shades, a hex field, and on web and desktop the system color dialog. */
export function CustomColorPanel({
  value,
  onChange,
  theme,
}: {
  /** The custom color in use, or null to start from the grid. */
  value: string | null;
  onChange(hex: string): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const [text, setText] = useState(value ?? "");
  useEffect(() => {
    setText((current) => (normalizeHex(current) === value ? current : (value ?? "")));
  }, [value]);
  const typed = normalizeHex(text);
  return (
    <View
      style={{
        gap: 10,
        padding: 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      }}
    >
      <View accessibilityRole="radiogroup" style={{ gap: 3 }}>
        {GRID.map((row, rowIndex) => (
          <View key={rowIndex} style={{ flexDirection: "row", gap: 3 }}>
            {row.map((hex) => {
              const selected = hex === value;
              return (
                <Pressable
                  key={hex}
                  accessibilityRole="radio"
                  accessibilityLabel={t("a11y.color", { color: hex })}
                  accessibilityState={{ selected }}
                  onPress={() => onChange(hex)}
                  style={{
                    flex: 1,
                    maxWidth: 22,
                    aspectRatio: 1,
                    borderRadius: 4,
                    backgroundColor: hex,
                    borderWidth: selected ? 2 : 0,
                    borderColor: theme.colors.foreground,
                  }}
                />
              );
            })}
          </View>
        ))}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View
          style={{
            width: 24,
            height: 24,
            borderRadius: 6,
            backgroundColor: typed ?? value ?? "transparent",
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        />
        <TextInput
          value={text}
          onChangeText={(next) => {
            setText(next);
            const hex = normalizeHex(next);
            if (hex) onChange(hex);
          }}
          placeholder="#3b82f6"
          placeholderTextColor={theme.colors.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={7}
          accessibilityLabel={t("editor.hexColor")}
          style={{
            width: 96,
            minHeight: 30,
            paddingHorizontal: 8,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: text && !typed ? theme.colors.statusDanger : theme.colors.border,
            backgroundColor: theme.colors.surface0,
            color: theme.colors.foreground,
            fontSize: 13,
            fontFamily: "monospace",
          }}
        />
        {CAN_PICK_SYSTEM_COLOR ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("editor.systemColor")}
            onPress={() => openSystemColorPicker(isHexColor(value) ? value : FALLBACK, onChange)}
            style={({ pressed }) => ({
              width: 30,
              height: 30,
              borderRadius: 6,
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface0,
            })}
          >
            <Icon name="Pipette" color={theme.colors.foreground} size={14} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
