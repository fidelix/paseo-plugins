import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon, SettingsCard, SettingsSection, TextInput } from "@getpaseo/plugin/client/ui";
import {
  DEFAULT_LABELS,
  labelDigit,
  labelsFromDrafts,
  MAX_LABELS,
  moveItem,
  type LabelDraft,
  type NoteLabel,
} from "../shared/labels";
import { messages } from "./i18n";

const SAVE_DELAY_MS = 500;
const CONFIRM_MS = 3000;

type Row = LabelDraft & { key: number; open: boolean };
type Status = "idle" | "saving" | "saved" | "invalid";

let nextKey = 0;
const toRows = (labels: readonly NoteLabel[]): Row[] =>
  labels.map((label) => ({ emoji: label.emoji, text: label.text, tip: label.tip ?? "", key: nextKey++, open: false }));

export function LabelsEditor({
  theme,
  labels,
  onSave,
}: {
  theme: PluginSurfaceProps["theme"];
  labels: NoteLabel[];
  onSave(labels: NoteLabel[]): Promise<boolean>;
}) {
  const { t } = useTranslation(messages);
  const [rows, setRows] = useState<Row[]>(() => toRows(labels));
  const [status, setStatus] = useState<Status>("idle");
  const [invalid, setInvalid] = useState<number[]>([]);
  const [focusKey, setFocusKey] = useState<number | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const save = useRef(onSave);
  save.current = onSave;

  const stored = JSON.stringify(labels);
  useEffect(() => {
    if (timer.current) return;
    const current = labelsFromDrafts(rows);
    if (!("labels" in current) || JSON.stringify(current.labels) !== stored) setRows(toRows(labels));
    // Only a change saved elsewhere replaces the rows; the editor's own edits flow the other way.
  }, [stored]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  useEffect(() => {
    if (!confirmReset) return;
    const reset = setTimeout(() => setConfirmReset(false), CONFIRM_MS);
    return () => clearTimeout(reset);
  }, [confirmReset]);

  const commit = (next: Row[]) => {
    setRows(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      timer.current = null;
      const result = labelsFromDrafts(next);
      if (!("labels" in result)) {
        setInvalid(result.invalid);
        setStatus("invalid");
        return;
      }
      setInvalid([]);
      setStatus("saving");
      setStatus((await save.current(result.labels)) ? "saved" : "idle");
    }, SAVE_DELAY_MS);
  };
  const update = (index: number, change: Partial<Row>) =>
    commit(rows.map((row, at) => (at === index ? { ...row, ...change } : row)));

  const c = theme.colors;
  const sm = theme.fontSize?.sm ?? 12;
  const base = theme.fontSize?.base ?? 14;
  const input = (bad: boolean) => ({
    height: 32,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: bad ? c.statusDanger : c.border,
    color: c.foreground,
    fontSize: base,
  });
  const iconButton = (name: string, label: string, onPress: () => void, options: { disabled?: boolean; on?: boolean } = {}) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: options.disabled, expanded: options.on }}
      disabled={options.disabled}
      onPress={onPress}
      style={{
        width: 28,
        height: 28,
        borderRadius: 8,
        alignItems: "center",
        justifyContent: "center",
        opacity: options.disabled ? 0.35 : 1,
        backgroundColor: options.on ? c.surface2 ?? c.border : "transparent",
      }}
    >
      <Icon name={name} size={15} color={options.on ? c.foreground : c.foregroundMuted} />
    </Pressable>
  );

  const statusText =
    status === "invalid" ? t("noter.settings.labelsInvalid")
    : status === "saving" ? t("noter.settings.saving")
    : status === "saved" ? t("noter.settings.saved")
    : "";

  return (
    <SettingsSection
      title={t("noter.settings.labels")}
      trailing={
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            if (!confirmReset) return setConfirmReset(true);
            setConfirmReset(false);
            commit(toRows(DEFAULT_LABELS));
          }}
        >
          <Text style={{ fontSize: sm, color: confirmReset ? c.statusDanger : c.foregroundMuted }}>
            {t(confirmReset ? "noter.settings.labelsResetConfirm" : "noter.settings.labelsReset")}
          </Text>
        </Pressable>
      }
    >
      <SettingsCard>
        <Text style={{ fontSize: sm, color: c.foregroundMuted, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 }}>
          {t("noter.settings.labelsHint")}
        </Text>
        {rows.map((row, index) => {
          const bad = invalid.includes(index);
          const hasTip = row.tip.trim().length > 0;
          return (
            <View key={row.key} style={{ paddingHorizontal: 16, paddingVertical: 6, gap: 6 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text
                  style={{ width: 40, fontSize: 11, color: c.foregroundMuted, fontFamily: "monospace", textAlign: "center" }}
                >
                  {`Alt+${labelDigit(index)}`}
                </Text>
                <TextInput
                  value={row.emoji}
                  onChangeText={(emoji: string) => update(index, { emoji })}
                  accessibilityLabel={t("noter.settings.labelsEmoji")}
                  maxLength={16}
                  style={{ ...input(bad && !row.emoji.trim()), width: 44, textAlign: "center", fontSize: 16, paddingHorizontal: 0 }}
                />
                <TextInput
                  value={row.text}
                  onChangeText={(text: string) => update(index, { text })}
                  placeholder={t("noter.settings.labelsName")}
                  placeholderTextColor={c.foregroundMuted}
                  accessibilityLabel={t("noter.settings.labelsName")}
                  autoFocus={row.key === focusKey}
                  maxLength={60}
                  style={{ ...input(bad && !row.text.trim()), flex: 1, minWidth: 0 }}
                />
                {iconButton(hasTip ? "MessageSquareText" : "MessageSquare", t("noter.settings.labelsTipToggle"), () =>
                  setRows(rows.map((item, at) => (at === index ? { ...item, open: !item.open } : item))),
                  { on: row.open || hasTip },
                )}
                {iconButton("ChevronUp", t("noter.settings.labelsUp"), () => commit(moveItem(rows, index, index - 1)), {
                  disabled: index === 0,
                })}
                {iconButton("ChevronDown", t("noter.settings.labelsDown"), () => commit(moveItem(rows, index, index + 1)), {
                  disabled: index === rows.length - 1,
                })}
                {iconButton("Trash2", t("noter.settings.labelsRemove"), () => commit(rows.filter((_, at) => at !== index)), {
                  disabled: rows.length === 1,
                })}
              </View>
              {row.open && (
                <TextInput
                  multiline
                  value={row.tip}
                  onChangeText={(tip: string) => update(index, { tip })}
                  placeholder={t("noter.settings.labelsTip")}
                  placeholderTextColor={c.foregroundMuted}
                  accessibilityLabel={t("noter.settings.labelsTipToggle")}
                  autoFocus
                  maxLength={400}
                  style={{ ...input(false), height: undefined, minHeight: 56, paddingVertical: 6, marginLeft: 46, fontSize: sm, textAlignVertical: "top" }}
                />
              )}
            </View>
          );
        })}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingTop: 6, paddingBottom: 12 }}>
          <Pressable
            accessibilityRole="button"
            disabled={rows.length >= MAX_LABELS}
            onPress={() => {
              const row = { emoji: "🏷️", text: "", tip: "", key: nextKey++, open: false };
              setFocusKey(row.key);
              commit([...rows, row]);
            }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              height: 30,
              paddingHorizontal: 10,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: c.border,
              opacity: rows.length >= MAX_LABELS ? 0.4 : 1,
            }}
          >
            <Icon name="Plus" size={14} color={c.foreground} />
            <Text style={{ fontSize: sm, color: c.foreground }}>
              {rows.length >= MAX_LABELS ? t("noter.settings.labelsFull", { count: MAX_LABELS }) : t("noter.settings.labelsAdd")}
            </Text>
          </Pressable>
          <Text style={{ flex: 1, textAlign: "right", fontSize: sm, color: status === "invalid" ? c.statusDanger : c.foregroundMuted }}>
            {statusText}
          </Text>
        </View>
      </SettingsCard>
    </SettingsSection>
  );
}
