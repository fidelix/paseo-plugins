import { useTranslation, type PluginHostProps } from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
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
import { CompactMarkdown } from "./compact-markdown";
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

function makeStyles(theme: Theme, answered: boolean) {
  const c = theme.colors;
  const doneBorder = withAlpha(c.statusSuccess, 0.34, c.border);
  const doneTint = withAlpha(c.statusSuccess, 0.055, c.surface0);
  const accentTint = withAlpha(c.accent, 0.065, c.surface1);

  return {
    wrapper: {
      gap: 4,
    } satisfies ViewStyle,
    card: {
      borderRadius: 8,
      borderWidth: 1,
      borderColor: answered ? doneBorder : c.border,
      backgroundColor: answered ? doneTint : c.surface0,
      paddingHorizontal: 9,
      paddingVertical: 7,
      gap: 5,
    } satisfies ViewStyle,
    compactCard: (hovered: boolean): ViewStyle => ({
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      borderRadius: 7,
      borderWidth: 1,
      borderColor: doneBorder,
      backgroundColor: hovered ? withAlpha(c.statusSuccess, 0.1, c.surface2) : doneTint,
      paddingHorizontal: 8,
      paddingVertical: 5,
    }),
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    } satisfies ViewStyle,
    checkbox: (checked: boolean, hovered: boolean): ViewStyle => ({
      width: 16,
      height: 16,
      borderRadius: 4.5,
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
      flexShrink: 0,
    }),
    idBadge: (done: boolean): ViewStyle => ({
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 4,
      backgroundColor: done
        ? withAlpha(c.statusSuccess, 0.16, c.surface2)
        : withAlpha(c.accent, 0.14, c.surface2),
      flexShrink: 0,
    }),
    idText: (done: boolean): TextStyle => ({
      fontFamily: "Menlo, ui-monospace, monospace",
      fontSize: 10.5,
      fontWeight: "700",
      color: done ? c.statusSuccess : c.accent,
    }),
    titleText: {
      flex: 1,
      minWidth: 0,
      fontSize: 13,
      lineHeight: 17.5,
      fontWeight: "600",
      color: c.foreground,
    } satisfies TextStyle,
    titleCode: {
      fontFamily: "Menlo, ui-monospace, monospace",
      fontSize: 11.5,
      fontWeight: "600",
      color: c.foreground,
      backgroundColor: withAlpha(c.foreground, 0.09, c.surface2),
    } satisfies TextStyle,
    compactTitleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minWidth: 0,
    } satisfies ViewStyle,
    compactTitle: {
      flex: 1,
      fontSize: 12.5,
      lineHeight: 17,
      fontWeight: "500",
      color: withAlpha(c.foreground, 0.85, c.foreground),
    } satisfies TextStyle,
    compactNotePreview: {
      fontSize: 11.5,
      lineHeight: 15,
      color: c.foregroundMuted,
      marginTop: 1,
    } satisfies TextStyle,
    answerChip: {
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 999,
      backgroundColor: withAlpha(c.statusSuccess, 0.16, c.surface2),
      flexShrink: 0,
    } satisfies ViewStyle,
    answerChipText: {
      fontSize: 10.5,
      fontWeight: "700",
      color: c.statusSuccess,
    } satisfies TextStyle,
    noteTrigger: (hovered: boolean): ViewStyle => ({
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      paddingHorizontal: 5,
      paddingVertical: 2,
      borderRadius: 5,
      backgroundColor: hovered ? c.surface2 : "transparent",
      flexShrink: 0,
    }),
    noteTriggerText: {
      fontSize: 10.5,
      fontWeight: "500",
      color: c.foregroundMuted,
    } satisfies TextStyle,
    iconBtn: (hovered: boolean): ViewStyle => ({
      padding: 3,
      borderRadius: 5,
      backgroundColor: hovered ? c.surface2 : "transparent",
      flexShrink: 0,
    }),
    optionsList: {
      gap: 4,
    } satisfies ViewStyle,
    optionRow: (selected: boolean, recommended: boolean, hovered: boolean): ViewStyle => ({
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 7,
      paddingHorizontal: 8,
      paddingVertical: 5,
      borderRadius: 7,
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
      width: 20,
      height: 20,
      borderRadius: 5,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: selected
        ? c.statusSuccess
        : recommended
          ? withAlpha(c.accent, 0.16, c.surface2)
          : c.surface2,
      marginTop: 0.5,
      flexShrink: 0,
    }),
    optionKeyText: (selected: boolean, recommended: boolean): TextStyle => ({
      fontFamily: "Menlo, ui-monospace, monospace",
      fontSize: 11,
      fontWeight: "700",
      color: selected ? c.accentForeground : recommended ? c.accent : c.foreground,
    }),
    optionContent: {
      flex: 1,
      minWidth: 0,
    } satisfies ViewStyle,
    recBadge: {
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 999,
      backgroundColor: withAlpha(c.accent, 0.14, c.surface2),
      marginTop: 1,
      flexShrink: 0,
    } satisfies ViewStyle,
    recBadgeText: {
      fontSize: 10,
      fontWeight: "600",
      color: c.accent,
    } satisfies TextStyle,
    recStrip: (agreed: boolean): ViewStyle => ({
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
      borderRadius: 6,
      borderLeftWidth: 2,
      borderLeftColor: agreed ? c.statusSuccess : c.accent,
      backgroundColor: agreed ? withAlpha(c.statusSuccess, 0.07, c.surface1) : accentTint,
      paddingHorizontal: 8,
      paddingVertical: 5,
    }),
    recBodyWrap: {
      flex: 1,
      minWidth: 0,
    } satisfies ViewStyle,
    agreePill: (agreed: boolean, hovered: boolean): ViewStyle => ({
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 7,
      paddingVertical: 2.5,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: agreed ? c.statusSuccess : withAlpha(c.accent, 0.4, c.border),
      backgroundColor: agreed
        ? c.statusSuccess
        : hovered
          ? withAlpha(c.accent, 0.18, c.surface2)
          : c.surface0,
      flexShrink: 0,
    }),
    agreePillText: (agreed: boolean): TextStyle => ({
      fontSize: 11,
      fontWeight: "600",
      color: agreed ? c.accentForeground : c.accent,
    }),
    noteRow: (focused: boolean, hasNote: boolean): ViewStyle => ({
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 7,
      borderWidth: 1,
      borderColor: focused
        ? c.accent
        : hasNote
          ? withAlpha(c.statusSuccess, 0.4, c.border)
          : c.border,
      backgroundColor: c.surface1,
      paddingHorizontal: 8,
      paddingVertical: 4,
    }),
    noteInput: {
      flex: 1,
      fontSize: 12,
      lineHeight: 16,
      color: c.foreground,
      paddingVertical: 0,
      minHeight: 18,
      maxHeight: 80,
    } satisfies TextStyle,
    calloutBox: {
      paddingHorizontal: 8,
      paddingVertical: 5,
      borderRadius: 6,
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
  const [noteOpen, setNoteOpen] = useState(false);
  const [manualExpand, setManualExpand] = useState<boolean | null>(null);

  const answered = isQuestionAnswered(answer);
  const checked = answer.agreed || answer.choice !== null;
  const hasNote = answer.note.trim().length > 0;
  const showNoteInput = interactive && (noteOpen || noteFocused || hasNote);
  const styles = useMemo(() => makeStyles(theme, answered), [theme, answered]);

  const chipText = answerSummaryChip(answer, {
    agreed: t("question.agreedChip"),
    noteOnly: t("question.noteOnlyChip"),
  });

  // Auto-compact ONLY on deliberate checkbox/choice completions (or explicit manual collapse),
  // NEVER on TextInput blur — so typing an inline note and clicking Send never shifts layout under the cursor.
  const shouldCompact =
    manualExpand === false ||
    (autoCollapse && checked && !noteFocused && !noteOpen && manualExpand !== true);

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

  const openAndFocusNote = useCallback(() => {
    setManualExpand(true);
    setNoteOpen(true);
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
              <Icon name="Check" size={11} color={c.accentForeground} />
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("question.addNoteAction")}
              disabled={!interactive}
              hitSlop={8}
              onPress={openAndFocusNote}
              style={(press: Interaction) => styles.checkbox(true, !!press.hovered)}
            >
              <Icon name="MessageSquare" size={10} color={c.accentForeground} />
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
              onPress={openAndFocusNote}
              style={(press: Interaction) => styles.iconBtn(!!press.hovered)}
            >
              <Icon name="Pencil" size={12} color={hasNote ? c.statusSuccess : c.foregroundMuted} />
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("question.expandA11y", { id: question.id })}
            hitSlop={6}
            onPress={() => setManualExpand(true)}
            style={(press: Interaction) => styles.iconBtn(!!press.hovered)}
          >
            <Icon name="ChevronDown" size={13} color={c.foregroundMuted} />
          </Pressable>
        </View>

        {question.callout ? (
          <View style={styles.calloutBox}>
            <CompactMarkdown text={question.callout} theme={theme} fontSize={12} lineHeight={16.5} />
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
              {checked ? <Icon name="Check" size={11} color={c.accentForeground} /> : null}
            </Pressable>
          ) : null}

          <View style={styles.idBadge(answered)}>
            <Text style={styles.idText(answered)}>{question.id}</Text>
          </View>

          <InlineTitle text={question.title} style={styles.titleText} codeStyle={styles.titleCode} />

          {chipText ? (
            <View style={styles.answerChip}>
              <Text style={styles.answerChipText}>{chipText}</Text>
            </View>
          ) : null}

          {interactive && !showNoteInput ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("question.addNoteAction")}
              hitSlop={6}
              onPress={openAndFocusNote}
              style={(press: Interaction) => styles.noteTrigger(!!press.hovered)}
            >
              <Icon name="MessageSquare" size={11} color={c.foregroundMuted} />
              <Text style={styles.noteTriggerText}>{t("question.addNoteAction")}</Text>
            </Pressable>
          ) : null}

          {answered ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("question.collapseA11y", { id: question.id })}
              hitSlop={6}
              onPress={() => {
                setNoteFocused(false);
                setNoteOpen(false);
                setManualExpand(false);
              }}
              style={(press: Interaction) => styles.iconBtn(!!press.hovered)}
            >
              <Icon name="ChevronUp" size={13} color={c.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>

        {question.body ? (
          <CompactMarkdown
            text={question.body}
            theme={theme}
            fontSize={12}
            lineHeight={16.5}
            color={c.foregroundMuted}
            boldColor={c.foreground}
          />
        ) : null}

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
                    <CompactMarkdown
                      text={opt.label}
                      theme={theme}
                      fontSize={12}
                      lineHeight={16.5}
                      color={withAlpha(c.foreground, 0.88, c.foreground)}
                      boldColor={c.foreground}
                    />
                  </View>
                  {selected ? (
                    <View style={{ marginTop: 2, flexShrink: 0 }}>
                      <Icon name="Check" size={13} color={c.statusSuccess} />
                    </View>
                  ) : isRec ? (
                    <View style={styles.recBadge}>
                      <Text style={styles.recBadgeText}>{t("question.recommendedTag")}</Text>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {question.recommendation ? (
          <View style={styles.recStrip(checked)}>
            <View style={styles.recBodyWrap}>
              <CompactMarkdown
                text={question.recommendation}
                theme={theme}
                fontSize={11.5}
                lineHeight={16}
                color={withAlpha(c.foreground, 0.85, c.foreground)}
                boldColor={c.foreground}
                prefix={
                  <Text
                    style={{
                      fontWeight: "700",
                      color: checked ? c.statusSuccess : c.accent,
                    }}
                  >
                    {t("question.recommendationLabel")}{" "}
                  </Text>
                }
              />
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
                  size={10}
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
        ) : null}

        {showNoteInput ? (
          <View style={styles.noteRow(noteFocused, hasNote)}>
            <Icon
              name="MessageSquare"
              size={12}
              color={noteFocused ? c.accent : hasNote ? c.statusSuccess : c.foregroundMuted}
            />
            <TextInput
              ref={inputRef}
              value={answer.note}
              onChangeText={onChangeNote}
              onFocus={() => setNoteFocused(true)}
              onBlur={() => {
                setNoteFocused(false);
                if (!answer.note.trim()) setNoteOpen(false);
              }}
              placeholder={t("question.notePlaceholder")}
              placeholderTextColor={c.foregroundMuted}
              multiline
              numberOfLines={1}
              style={styles.noteInput}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("question.clearNoteA11y")}
              hitSlop={6}
              onPress={() => {
                onChangeNote("");
                setNoteOpen(false);
              }}
              style={(press: Interaction) => styles.iconBtn(!!press.hovered)}
            >
              <Icon name="X" size={12} color={c.foregroundMuted} />
            </Pressable>
          </View>
        ) : null}
      </View>

      {question.callout ? (
        <View style={styles.calloutBox}>
          <CompactMarkdown text={question.callout} theme={theme} fontSize={12} lineHeight={16.5} />
        </View>
      ) : null}
    </View>
  );
}
