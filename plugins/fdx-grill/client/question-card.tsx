import { useTranslation, type PluginHostProps } from "@getpaseo/plugin/client";
import { Icon, Markdown, TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  Pressable,
  Text,
  View,
  type PressableStateCallbackType,
  type TextInput as NativeTextInput,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import {
  answerSummaryChip,
  isQuestionAnswered,
  type QuestionAnswer,
} from "../shared/answers";
import type { GrillQuestion } from "../shared/contract";
import { withAlpha } from "./color";
import { messages } from "./i18n";

type Theme = PluginHostProps["theme"];
type Interaction = PressableStateCallbackType & { hovered?: boolean };

export interface QuestionCardProps {
  readonly question: GrillQuestion;
  readonly answer: QuestionAnswer;
  readonly theme: Theme;
  readonly compact: boolean;
  readonly autoCollapse: boolean;
  readonly interactive: boolean;
  readonly onToggleAgree: () => void;
  readonly onSelectChoice: (optionKey: string) => void;
  readonly onChangeNote: (note: string) => void;
}

/** Renders inline `code` spans cleanly inside question titles instead of raw backticks. */
function InlineTitle({
  text,
  style,
  codeStyle,
  numberOfLines,
}: {
  text: string;
  style: TextStyle;
  codeStyle: TextStyle;
  numberOfLines?: number;
}) {
  const parts = text.split(/`([^`]+)`/);
  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <Text key={index} style={codeStyle}>
            {part}
          </Text>
        ) : (
          part
        ),
      )}
    </Text>
  );
}

function makeStyles(theme: Theme, answered: boolean, compact: boolean) {
  const c = theme.colors;
  const doneBorder = withAlpha(c.statusSuccess, 0.34, c.border);
  const doneTint = withAlpha(c.statusSuccess, 0.06, c.surface0);
  const accentTint = withAlpha(c.accent, 0.08, c.surface1);

  return {
    wrapper: {
      gap: 6,
    } satisfies ViewStyle,
    card: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: answered ? doneBorder : c.border,
      backgroundColor: answered ? doneTint : c.surface0,
      paddingHorizontal: compact ? 10 : 12,
      paddingVertical: compact ? 10 : 11,
      gap: 9,
    } satisfies ViewStyle,
    compactCard: (hovered: boolean): ViewStyle => ({
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: doneBorder,
      backgroundColor: hovered ? withAlpha(c.statusSuccess, 0.11, c.surface2) : doneTint,
      paddingHorizontal: compact ? 10 : 12,
      paddingVertical: 8,
    }),
    headerRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
    } satisfies ViewStyle,
    checkbox: (checked: boolean, hovered: boolean): ViewStyle => ({
      width: 20,
      height: 20,
      borderRadius: 6,
      marginTop: 1,
      borderWidth: 1.5,
      borderColor: checked
        ? c.statusSuccess
        : hovered
          ? c.accent
          : withAlpha(c.foregroundMuted, 0.55, c.border),
      backgroundColor: checked
        ? c.statusSuccess
        : hovered
          ? withAlpha(c.accent, 0.12, c.surface2)
          : "transparent",
      alignItems: "center",
      justifyContent: "center",
    }),
    titleBlock: {
      flex: 1,
      gap: 3,
      minWidth: 0,
    } satisfies ViewStyle,
    titleRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 7,
      flexWrap: "wrap",
    } satisfies ViewStyle,
    idBadge: (done: boolean): ViewStyle => ({
      paddingHorizontal: 6,
      paddingVertical: 1.5,
      borderRadius: 6,
      backgroundColor: done
        ? withAlpha(c.statusSuccess, 0.16, c.surface2)
        : withAlpha(c.accent, 0.14, c.surface2),
      marginTop: 1,
    }),
    idText: (done: boolean): TextStyle => ({
      fontFamily: "Menlo, ui-monospace, monospace",
      fontSize: 11.5,
      fontWeight: "700",
      color: done ? c.statusSuccess : c.accent,
    }),
    titleText: {
      flex: 1,
      minWidth: 120,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: "600",
      color: c.foreground,
    } satisfies TextStyle,
    titleCode: {
      fontFamily: "Menlo, ui-monospace, monospace",
      fontSize: 12.5,
      fontWeight: "600",
      color: c.foreground,
      backgroundColor: c.surface2,
    } satisfies TextStyle,
    compactTitleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      minWidth: 0,
    } satisfies ViewStyle,
    compactTitle: {
      flex: 1,
      fontSize: 13.5,
      lineHeight: 18,
      fontWeight: "500",
      color: withAlpha(c.foreground, 0.85, c.foreground),
    } satisfies TextStyle,
    compactNotePreview: {
      fontSize: 12,
      lineHeight: 16,
      color: c.foregroundMuted,
      marginTop: 2,
    } satisfies TextStyle,
    answerChip: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: withAlpha(c.statusSuccess, 0.16, c.surface2),
    } satisfies ViewStyle,
    answerChipText: {
      fontSize: 11.5,
      fontWeight: "600",
      color: c.statusSuccess,
    } satisfies TextStyle,
    iconBtn: (hovered: boolean): ViewStyle => ({
      padding: 5,
      borderRadius: 7,
      backgroundColor: hovered ? c.surface2 : "transparent",
    }),
    indent: {
      paddingLeft: compact ? 0 : 30,
      gap: 8,
    } satisfies ViewStyle,
    optionsList: {
      gap: 6,
    } satisfies ViewStyle,
    optionRow: (selected: boolean, recommended: boolean, hovered: boolean): ViewStyle => ({
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: selected
        ? c.statusSuccess
        : hovered
          ? withAlpha(c.accent, 0.55, c.border)
          : recommended
            ? withAlpha(c.accent, 0.28, c.border)
            : c.border,
      backgroundColor: selected
        ? withAlpha(c.statusSuccess, 0.1, c.surface1)
        : hovered
          ? c.surface2
          : c.surface1,
    }),
    optionKeyBadge: (selected: boolean, recommended: boolean): ViewStyle => ({
      width: 24,
      height: 24,
      borderRadius: 7,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: selected
        ? c.statusSuccess
        : recommended
          ? withAlpha(c.accent, 0.16, c.surface2)
          : c.surface2,
      marginTop: 1,
    }),
    optionKeyText: (selected: boolean, recommended: boolean): TextStyle => ({
      fontFamily: "Menlo, ui-monospace, monospace",
      fontSize: 12,
      fontWeight: "700",
      color: selected ? c.accentForeground : recommended ? c.accent : c.foreground,
    }),
    optionContent: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    } satisfies ViewStyle,
    recBadge: {
      alignSelf: "flex-start",
      paddingHorizontal: 6,
      paddingVertical: 1.5,
      borderRadius: 999,
      backgroundColor: withAlpha(c.accent, 0.14, c.surface2),
    } satisfies ViewStyle,
    recBadgeText: {
      fontSize: 10.5,
      fontWeight: "600",
      color: c.accent,
    } satisfies TextStyle,
    recBox: (agreed: boolean): ViewStyle => ({
      borderRadius: 10,
      borderWidth: 1,
      borderColor: agreed ? doneBorder : withAlpha(c.accent, 0.22, c.border),
      borderLeftWidth: 3,
      borderLeftColor: agreed ? c.statusSuccess : c.accent,
      backgroundColor: agreed ? withAlpha(c.statusSuccess, 0.07, c.surface1) : accentTint,
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 4,
    }),
    recHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    } satisfies ViewStyle,
    recEyebrowRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
    } satisfies ViewStyle,
    recEyebrow: (agreed: boolean): TextStyle => ({
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 0.4,
      textTransform: "uppercase",
      color: agreed ? c.statusSuccess : c.accent,
    }),
    agreePill: (agreed: boolean, hovered: boolean): ViewStyle => ({
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: agreed ? c.statusSuccess : withAlpha(c.accent, 0.4, c.border),
      backgroundColor: agreed
        ? c.statusSuccess
        : hovered
          ? withAlpha(c.accent, 0.18, c.surface2)
          : c.surface0,
    }),
    agreePillText: (agreed: boolean): TextStyle => ({
      fontSize: 11.5,
      fontWeight: "600",
      color: agreed ? c.accentForeground : c.accent,
    }),
    noteRow: (focused: boolean, hasNote: boolean): ViewStyle => ({
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: focused
        ? c.accent
        : hasNote
          ? withAlpha(c.statusSuccess, 0.4, c.border)
          : withAlpha(c.border, 0.9, c.border),
      backgroundColor: c.surface1,
      paddingHorizontal: 10,
      paddingVertical: 6,
    }),
    noteInput: {
      flex: 1,
      fontSize: 13,
      lineHeight: 18,
      color: c.foreground,
      paddingVertical: 0,
      minHeight: 20,
      maxHeight: 96,
    } satisfies TextStyle,
    calloutBox: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
      backgroundColor: c.surface1,
      borderWidth: 1,
      borderColor: c.border,
    } satisfies ViewStyle,
  };
}

export function QuestionCard({
  question,
  answer,
  theme,
  compact,
  autoCollapse,
  interactive,
  onToggleAgree,
  onSelectChoice,
  onChangeNote,
}: QuestionCardProps) {
  const { t } = useTranslation(messages);
  const c = theme.colors;
  const inputRef = useRef<NativeTextInput | null>(null);
  const [noteFocused, setNoteFocused] = useState(false);
  const [manualExpand, setManualExpand] = useState<boolean | null>(null);

  const answered = isQuestionAnswered(answer);
  const checked = answer.agreed || answer.choice !== null;
  const hasNote = answer.note.trim().length > 0;
  const styles = useMemo(() => makeStyles(theme, answered, compact), [theme, answered, compact]);

  const chipText = answerSummaryChip(answer, {
    agreed: t("question.agreedChip"),
    noteOnly: t("question.noteOnlyChip"),
  });

  // Auto-compact ONLY on deliberate checkbox/choice completions (or explicit manual collapse),
  // NEVER on TextInput blur — so typing an inline note and clicking Send never shifts layout under the cursor.
  const shouldCompact =
    manualExpand === false ||
    (autoCollapse && checked && !noteFocused && manualExpand !== true);

  const handleToggleAgree = useCallback(() => {
    if (!interactive) return;
    setManualExpand(checked ? true : null);
    onToggleAgree();
  }, [checked, interactive, onToggleAgree]);

  const handleSelectChoice = useCallback(
    (key: string) => {
      if (!interactive) return;
      const isDeselecting = answer.choice === key.toUpperCase();
      setManualExpand(isDeselecting ? true : null);
      onSelectChoice(key);
    },
    [answer.choice, interactive, onSelectChoice],
  );

  const expandAndFocusNote = useCallback(() => {
    setManualExpand(true);
    setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
  }, []);

  if (shouldCompact) {
    return (
      <View style={styles.wrapper}>
        <View style={styles.compactCard(false)}>
          {checked ? (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: true }}
              accessibilityLabel={t("question.toggleAgreeA11y", { id: question.id })}
              disabled={!interactive}
              hitSlop={8}
              onPress={handleToggleAgree}
              style={(press: Interaction) => styles.checkbox(true, !!press.hovered)}
            >
              <Icon name="Check" size={13} color={c.accentForeground} />
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("question.addNoteAction")}
              disabled={!interactive}
              hitSlop={8}
              onPress={expandAndFocusNote}
              style={(press: Interaction) => styles.checkbox(true, !!press.hovered)}
            >
              <Icon name="MessageSquare" size={11} color={c.accentForeground} />
            </Pressable>
          )}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("question.expandA11y", { id: question.id })}
            onPress={() => setManualExpand(true)}
            style={{ flex: 1, minWidth: 0 }}
          >
            <View style={styles.compactTitleRow}>
              <View style={styles.idBadge(true)}>
                <Text style={styles.idText(true)}>{question.id}</Text>
              </View>
              <InlineTitle
                text={question.title}
                style={styles.compactTitle}
                codeStyle={styles.titleCode}
                numberOfLines={1}
              />
              {chipText ? (
                <View style={styles.answerChip}>
                  <Text style={styles.answerChipText}>{chipText}</Text>
                </View>
              ) : null}
            </View>
            {hasNote ? (
              <Text style={styles.compactNotePreview} numberOfLines={1}>
                {answer.note.trim()}
              </Text>
            ) : null}
          </Pressable>

          {interactive ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("question.addNoteAction")}
              hitSlop={6}
              onPress={expandAndFocusNote}
              style={(press: Interaction) => styles.iconBtn(!!press.hovered)}
            >
              <Icon name="Pencil" size={13} color={hasNote ? c.statusSuccess : c.foregroundMuted} />
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("question.expandA11y", { id: question.id })}
            hitSlop={6}
            onPress={() => setManualExpand(true)}
            style={(press: Interaction) => styles.iconBtn(!!press.hovered)}
          >
            <Icon name="ChevronDown" size={14} color={c.foregroundMuted} />
          </Pressable>
        </View>

        {question.callout ? (
          <View style={styles.calloutBox}>
            <Markdown>{question.callout}</Markdown>
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.wrapper}>
      <View style={styles.card}>
        <View style={styles.headerRow}>
          {interactive ? (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked }}
              accessibilityLabel={t("question.toggleAgreeA11y", { id: question.id })}
              hitSlop={8}
              onPress={handleToggleAgree}
              style={(press: Interaction) => styles.checkbox(checked, !!press.hovered)}
            >
              {checked ? <Icon name="Check" size={13} color={c.accentForeground} /> : null}
            </Pressable>
          ) : (
            <View style={styles.idBadge(answered)}>
              <Text style={styles.idText(answered)}>{question.id}</Text>
            </View>
          )}

          <View style={styles.titleBlock}>
            <View style={styles.titleRow}>
              {interactive ? (
                <View style={styles.idBadge(answered)}>
                  <Text style={styles.idText(answered)}>{question.id}</Text>
                </View>
              ) : null}
              <InlineTitle text={question.title} style={styles.titleText} codeStyle={styles.titleCode} />
            </View>
          </View>

          {chipText ? (
            <View style={styles.answerChip}>
              <Text style={styles.answerChipText}>{chipText}</Text>
            </View>
          ) : null}

          {answered ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("question.collapseA11y", { id: question.id })}
              hitSlop={6}
              onPress={() => {
                setNoteFocused(false);
                setManualExpand(false);
              }}
              style={(press: Interaction) => styles.iconBtn(!!press.hovered)}
            >
              <Icon name="ChevronUp" size={14} color={c.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.indent}>
          {question.body ? <Markdown>{question.body}</Markdown> : null}

          {question.options.length > 0 ? (
            <View style={styles.optionsList}>
              {question.options.map((opt) => {
                const selected = answer.choice === opt.key.toUpperCase();
                const isRec = question.recommendedOption === opt.key.toUpperCase();
                return (
                  <Pressable
                    key={opt.key}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    accessibilityLabel={`${question.id} ${opt.key}: ${opt.label}`}
                    disabled={!interactive}
                    onPress={() => handleSelectChoice(opt.key)}
                    style={(press: Interaction) => styles.optionRow(selected, isRec, !!press.hovered)}
                  >
                    <View style={styles.optionKeyBadge(selected, isRec)}>
                      <Text style={styles.optionKeyText(selected, isRec)}>{opt.key}</Text>
                    </View>
                    <View style={styles.optionContent}>
                      <Markdown>{opt.label}</Markdown>
                      {isRec ? (
                        <View style={styles.recBadge}>
                          <Text style={styles.recBadgeText}>{t("question.recommendedTag")}</Text>
                        </View>
                      ) : null}
                    </View>
                    {selected ? (
                      <View style={{ marginTop: 3 }}>
                        <Icon name="Check" size={15} color={c.statusSuccess} />
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {question.recommendation ? (
            <View style={styles.recBox(checked)}>
              <View style={styles.recHeader}>
                <View style={styles.recEyebrowRow}>
                  <Icon name="ArrowRight" size={13} color={checked ? c.statusSuccess : c.accent} />
                  <Text style={styles.recEyebrow(checked)}>{t("question.recommendationLabel")}</Text>
                </View>

                {interactive ? (
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: answer.agreed }}
                    accessibilityLabel={t("question.toggleAgreeA11y", { id: question.id })}
                    hitSlop={6}
                    onPress={handleToggleAgree}
                    style={(press: Interaction) => styles.agreePill(answer.agreed, !!press.hovered)}
                  >
                    <Icon
                      name={answer.agreed ? "Check" : "ThumbsUp"}
                      size={11}
                      color={answer.agreed ? c.accentForeground : c.accent}
                    />
                    <Text style={styles.agreePillText(answer.agreed)}>
                      {question.recommendedOption
                        ? `${t("question.agreeLabel")} (${question.recommendedOption})`
                        : t("question.agreeLabel")}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              <Markdown>{question.recommendation}</Markdown>
            </View>
          ) : null}

          {interactive ? (
            <View style={styles.noteRow(noteFocused, hasNote)}>
              <Icon
                name="MessageSquare"
                size={13}
                color={noteFocused ? c.accent : hasNote ? c.statusSuccess : c.foregroundMuted}
              />
              <TextInput
                ref={inputRef}
                value={answer.note}
                onChangeText={onChangeNote}
                onFocus={() => setNoteFocused(true)}
                onBlur={() => setNoteFocused(false)}
                placeholder={t("question.notePlaceholder")}
                placeholderTextColor={c.foregroundMuted}
                multiline
                numberOfLines={1}
                style={styles.noteInput}
              />
              {answer.note.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("question.clearNoteA11y")}
                  hitSlop={6}
                  onPress={() => onChangeNote("")}
                  style={(press: Interaction) => styles.iconBtn(!!press.hovered)}
                >
                  <Icon name="X" size={12} color={c.foregroundMuted} />
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>

      {question.callout ? (
        <View style={styles.calloutBox}>
          <Markdown>{question.callout}</Markdown>
        </View>
      ) : null}
    </View>
  );
}
