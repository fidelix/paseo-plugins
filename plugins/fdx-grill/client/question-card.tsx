import { useTranslation, type PluginHostProps } from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View, type PressableStateCallbackType } from "react-native";
import { answerSummaryChip, isQuestionAnswered, type QuestionAnswer } from "../shared/answers";
import type { GrillQuestion } from "../shared/contract";
import { annotatable } from "./annotatable";
import { withAlpha } from "./color";
import { CompactMarkdown } from "./compact-markdown";
import { messages } from "./i18n";

type Interaction = PressableStateCallbackType & { hovered?: boolean };

export interface QuestionCardProps {
  readonly first: boolean;
  readonly question: GrillQuestion;
  readonly answer: QuestionAnswer;
  readonly theme: PluginHostProps["theme"];
  readonly compact: boolean;
  readonly autoCollapse: boolean;
  readonly interactive: boolean;
  /** A new object each time a link in the chat asks for this question. */
  readonly focus: object | null;
  readonly onSelectChoice: (optionKey: string) => void;
  readonly onChangeNote: (note: string) => void;
}

export function QuestionCard({
  first,
  question,
  answer,
  theme,
  compact,
  autoCollapse,
  interactive,
  focus,
  onSelectChoice,
  onChangeNote,
}: QuestionCardProps) {
  const { t } = useTranslation(messages);
  const c = theme.colors;
  const [noteOpen, setNoteOpen] = useState(false);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const root = useRef<View>(null);
  useEffect(() => {
    if (!focus) return;
    setExpanded(true);
    // Wait for the expanded question to lay out. On web the ref is the DOM element.
    const frame = requestAnimationFrame(() => {
      (root.current as unknown as { scrollIntoView?(options: object): void } | null)?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focus]);
  const answered = isQuestionAnswered(answer);
  const hasNote = !!answer.note.trim();
  const showNote = hasNote || noteOpen;
  const selected = question.options.find((o) => o.key === answer.choice);
  // A note alone counts immediately. Don't move the editor while someone is typing.
  const collapsed = answered && !(expanded ?? (!autoCollapse || !selected || noteOpen));
  const chip = answerSummaryChip(answer);
  const color = selected ? c.statusSuccess : c.accent;
  const toggleLabel = t(collapsed ? "question.expandA11y" : "question.collapseA11y", { id: question.id });
  const noteButton =
    interactive && (collapsed || !showNote) ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("question.noteA11y", { id: question.id })}
        hitSlop={5}
        onPress={() => {
          setExpanded(true);
          setNoteOpen(true);
        }}
        style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4 }}
      >
        <Icon name={collapsed ? "Pencil" : "MessageSquare"} size={12} color={c.foregroundMuted} />
        {!collapsed && (
          <Text style={{ fontSize: 12, color: c.foregroundMuted }}>{t("question.addNoteAction")}</Text>
        )}
      </Pressable>
    ) : null;
  const title = (
    <View style={{ flex: 1, minWidth: 0, flexDirection: "row", gap: 7, alignItems: "flex-start" }}>
      <Text
        style={{ fontSize: 11, lineHeight: 18, fontWeight: "600", color: answered ? color : c.foregroundMuted }}
      >
        {question.id}
      </Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        <CompactMarkdown text={question.title} theme={theme} fontSize={13} lineHeight={18} />
      </View>
    </View>
  );

  return (
    <View
      ref={root}
      {...annotatable(`${question.id} ${question.title}`)}
      style={{
        borderTopWidth: first ? 0 : 1,
        borderColor: c.border,
        paddingHorizontal: compact ? 10 : 14,
        paddingVertical: collapsed ? 9 : 13,
        gap: 8,
      }}
    >
      {collapsed ? (
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 9 }}>
          <Icon name={selected ? "CircleCheck" : "MessageSquare"} color={color} size={15} />
          {/* Text inside a <button> cannot be selected; the chevron is the accessible control. */}
          <Pressable
            focusable={false}
            onPress={() => setExpanded(true)}
            style={{ flex: 1, minWidth: 0, gap: 3 }}
          >
            <View style={{ flexDirection: "row" }}>{title}</View>
            {selected && (
              <CompactMarkdown
                text={selected.label}
                theme={theme}
                color={c.foregroundMuted}
                numberOfLines={2}
                prefix={<Text style={{ color, fontWeight: "600" }}>{selected.key} </Text>}
              />
            )}
            {hasNote && (
              <Text style={{ fontSize: 12, color: c.foregroundMuted }} numberOfLines={2}>
                {answer.note.trim()}
              </Text>
            )}
          </Pressable>
          {noteButton}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={toggleLabel}
            hitSlop={5}
            onPress={() => setExpanded(true)}
          >
            <Icon name="ChevronDown" size={14} color={c.foregroundMuted} />
          </Pressable>
        </View>
      ) : (
        <>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
            {title}
            {chip && (
              <Text
                style={{
                  color,
                  backgroundColor: withAlpha(color, 0.1, c.surface2),
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                  borderRadius: 8,
                  fontSize: 11,
                  fontWeight: "600",
                }}
              >
                {chip}
              </Text>
            )}
            {noteButton}
            {answered && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={toggleLabel}
                hitSlop={5}
                onPress={() => {
                  setNoteOpen(false);
                  setExpanded(false);
                }}
              >
                <Icon name="ChevronUp" size={14} color={c.foregroundMuted} />
              </Pressable>
            )}
          </View>
          {!!question.body && (
            <CompactMarkdown text={question.body} color={c.foregroundMuted} theme={theme} lineHeight={18} />
          )}
          {question.options.length > 0 && (
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel={question.title}
              style={{ borderWidth: 1, borderColor: c.border, borderRadius: 8, overflow: "hidden" }}
            >
              {question.options.map((option, i) => {
                const picked = option.key === answer.choice;
                const recommended = option.key === question.recommendedOption;
                return (
                  <Pressable
                    key={option.key}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: picked, disabled: !interactive }}
                    disabled={!interactive}
                    onPress={() => {
                      setExpanded(picked || noteOpen ? true : null);
                      onSelectChoice(option.key);
                    }}
                    style={({ pressed, hovered }: Interaction) => ({
                      flexDirection: "row",
                      alignItems: "stretch",
                      borderTopWidth: i ? 1 : 0,
                      borderColor: c.border,
                      backgroundColor: picked
                        ? withAlpha(c.statusSuccess, 0.09, c.surface2)
                        : interactive && (pressed || hovered)
                        ? c.surface2
                        : "transparent",
                    })}
                  >
                    <View
                      style={{
                        width: compact ? 30 : 36,
                        alignItems: "center",
                        paddingTop: 8,
                        backgroundColor: picked ? c.statusSuccess : c.surface0,
                        borderRightWidth: 1,
                        borderColor: c.border,
                      }}
                    >
                      <Text
                        style={{
                          color: picked ? c.surface0 : recommended ? c.accent : c.foregroundMuted,
                          fontWeight: "700",
                          fontSize: 11,
                          lineHeight: 17,
                        }}
                      >
                        {option.key}
                      </Text>
                    </View>
                    <View
                      style={{
                        flex: 1,
                        minWidth: 0,
                        paddingVertical: 7,
                        paddingHorizontal: 10,
                        flexDirection: "row",
                        flexWrap: "wrap",
                        gap: 6,
                        alignItems: "flex-start",
                      }}
                    >
                      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 160, minWidth: 0 }}>
                        <CompactMarkdown
                          text={option.label}
                          theme={theme}
                          color={picked ? c.foreground : c.foregroundMuted}
                          lineHeight={18}
                        />
                      </View>
                      {picked ? (
                        <Icon name="Check" size={14} color={c.statusSuccess} />
                      ) : recommended ? (
                        <Text style={{ fontSize: 11, lineHeight: 18, color: c.accent }}>
                          {t("question.recommendedTag")}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
          {!!question.recommendation && (
            <View style={{ borderLeftWidth: 2, borderColor: c.border, paddingLeft: 9 }}>
              <CompactMarkdown
                text={question.recommendation}
                theme={theme}
                color={c.foregroundMuted}
                fontSize={12}
                prefix={
                  <Text style={{ fontWeight: "600", color: c.foreground }}>
                    {t("question.recommendationLabel")}{" "}
                  </Text>
                }
              />
            </View>
          )}
          {showNote && (
            <View
              style={{
                flexDirection: "row",
                gap: 8,
                alignItems: "center",
                paddingHorizontal: 9,
                paddingVertical: 5,
                borderWidth: 1,
                borderRadius: 7,
                borderColor: hasNote ? withAlpha(color, 0.45, c.border) : c.border,
                backgroundColor: c.surface0,
              }}
            >
              <Icon name="MessageSquare" size={12} color={hasNote ? color : c.foregroundMuted} />
              {interactive ? (
                <>
                  <TextInput
                    autoFocus={noteOpen}
                    value={answer.note}
                    onChangeText={onChangeNote}
                    multiline
                    accessibilityLabel={t("question.noteA11y", { id: question.id })}
                    placeholder={t("question.notePlaceholder")}
                    placeholderTextColor={c.foregroundMuted}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: 12.5,
                      lineHeight: 18,
                      padding: 0,
                      color: c.foreground,
                    }}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("question.clearNoteA11y")}
                    hitSlop={6}
                    onPress={() => {
                      onChangeNote("");
                      setNoteOpen(false);
                    }}
                  >
                    <Icon name="X" size={13} color={c.foregroundMuted} />
                  </Pressable>
                </>
              ) : (
                <Text style={{ flex: 1, color: c.foreground, fontSize: 12 }}>{answer.note}</Text>
              )}
            </View>
          )}
        </>
      )}
      {!!question.callout && <CompactMarkdown text={question.callout} theme={theme} fontSize={12} />}
    </View>
  );
}
