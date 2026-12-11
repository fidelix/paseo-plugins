import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Markdown } from "@getpaseo/plugin/client/ui";
import { Fragment, type ReactNode } from "react";
import { Text, type TextStyle } from "react-native";
import {
  isSimpleInlineMarkdown,
  parseInlineMarkdown,
  type InlineToken,
} from "../shared/inline-markdown";
import { withAlpha } from "./color";

type Theme = PluginHostProps["theme"];

interface CompactMarkdownProps {
  readonly text: string;
  readonly theme: Theme;
  readonly fontSize?: number;
  readonly lineHeight?: number;
  readonly color?: string;
  readonly boldColor?: string;
  /** Optional inline prefix rendered at the start of the text block (e.g. bold accent "Rec: "). */
  readonly prefix?: ReactNode;
  readonly numberOfLines?: number;
}

function renderTokens(
  tokens: readonly InlineToken[],
  styles: {
    bold: TextStyle;
    italic: TextStyle;
    code: TextStyle;
    strike: TextStyle;
    link: TextStyle;
  },
  keyPrefix = "",
): ReactNode[] {
  return tokens.map((token, index) => {
    const key = `${keyPrefix}${index}`;
    switch (token.kind) {
      case "text":
        return <Fragment key={key}>{token.text}</Fragment>;
      case "code":
        return (
          <Text key={key} style={styles.code}>
            {token.text}
          </Text>
        );
      case "bold":
        return (
          <Text key={key} style={styles.bold}>
            {renderTokens(token.children, styles, `${key}.`)}
          </Text>
        );
      case "italic":
        return (
          <Text key={key} style={styles.italic}>
            {renderTokens(token.children, styles, `${key}.`)}
          </Text>
        );
      case "strike":
        return (
          <Text key={key} style={styles.strike}>
            {token.text}
          </Text>
        );
      case "link":
        return (
          <Text key={key} style={styles.link}>
            {token.label}
          </Text>
        );
    }
  });
}

/**
 * Renders inline markdown tightly with zero paragraph bottom-margins and clean, even-line-height
 * monospace code spans. Falls back to Paseo's `<Markdown>` when block-level constructs appear.
 */
export function CompactMarkdown({
  text,
  theme,
  fontSize = 12.5,
  lineHeight = 17,
  color,
  boldColor,
  prefix,
  numberOfLines,
}: CompactMarkdownProps) {
  const c = theme.colors;
  if (!isSimpleInlineMarkdown(text)) {
    return (
      <>
        {prefix ? <Text style={{ fontSize, lineHeight, color: color ?? c.foreground }}>{prefix}</Text> : null}
        <Markdown>{text}</Markdown>
      </>
    );
  }

  const tokens = parseInlineMarkdown(text);
  const baseColor = color ?? c.foreground;
  const styles = {
    base: {
      fontSize,
      lineHeight,
      color: baseColor,
    } satisfies TextStyle,
    bold: {
      fontWeight: "600" as const,
      color: boldColor ?? c.foreground,
    } satisfies TextStyle,
    italic: {
      fontStyle: "italic" as const,
    } satisfies TextStyle,
    code: {
      fontFamily: "Menlo, ui-monospace, monospace",
      fontSize: Math.max(10.5, fontSize - 1),
      color: c.foreground,
      backgroundColor: withAlpha(c.foreground, 0.09, c.surface2),
    } satisfies TextStyle,
    strike: {
      textDecorationLine: "line-through" as const,
      color: c.foregroundMuted,
    } satisfies TextStyle,
    link: {
      color: c.accent,
      textDecorationLine: "underline" as const,
    } satisfies TextStyle,
  };

  return (
    <Text style={styles.base} numberOfLines={numberOfLines}>
      {prefix}
      {renderTokens(tokens, styles)}
    </Text>
  );
}
