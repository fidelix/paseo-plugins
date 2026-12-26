import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { useT } from "./i18n";
import { useContextMenu, useSuppressInfoCards } from "./web";

/** A trigger's box in window coordinates. */
export interface Anchor {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** `"left"` aligns the menu's left edge to `x` (cursor context menus); defaults to `"right"`. */
  readonly align?: "left" | "right";
}

interface Measurable {
  readonly align?: "left" | "right";
  measureInWindow(callback: (x: number, y: number, width: number, height: number) => void): void;
}

/**
 * Measures the pressed element of a press event, then calls `done` with its box, or null where the element cannot
 * be measured (the menu then opens centered).
 */
export function anchorOf(event: unknown, done: (anchor: Anchor | null) => void): void {
  const target = (event as { currentTarget?: Partial<Measurable> } | undefined)?.currentTarget;
  if (typeof target?.measureInWindow !== "function") {
    done(null);
    return;
  }
  const align = target.align;
  (target as Measurable).measureInWindow((x, y, width, height) =>
    done(Number.isFinite(x) && Number.isFinite(y) ? { x, y, width, height, align } : null),
  );
}

const MARGIN = 8;
const GAP = 4;

/**
 * A menu that drops from its trigger, right-aligned to it, flipping above when there is no room below. A press
 * outside or Escape closes it. `title` (and `onBack`) head a page opened from the menu, like rename.
 */
export function Dropdown({
  open,
  anchor,
  onClose,
  title,
  onBack,
  width: preferredWidth = 248,
  theme,
  children,
}: {
  open: boolean;
  anchor: Anchor | null;
  onClose(): void;
  title?: string;
  onBack?(): void;
  width?: number;
  theme: PluginTheme;
  children: ReactNode;
}) {
  const t = useT();
  const window = useWindowDimensions();
  const [height, setHeight] = useState<number | null>(null);
  const backdropRef = useRef<View>(null);
  useSuppressInfoCards(open);
  useContextMenu(backdropRef, onClose, open);
  useEffect(() => setHeight(null), [anchor, open]);
  if (!open) return null;
  const width = Math.min(preferredWidth, Math.max(1, window.width - MARGIN * 2));
  const left = anchor
    ? Math.min(
        Math.max(anchor.align === "left" ? anchor.x : anchor.x + anchor.width - width, MARGIN),
        Math.max(MARGIN, window.width - width - MARGIN),
      )
    : Math.max(MARGIN, (window.width - width) / 2);
  const gap = anchor?.align === "left" ? 0 : GAP;
  const below = anchor ? anchor.y + anchor.height + gap : window.height * 0.2;
  const fitsBelow = height === null || below + height <= window.height - MARGIN;
  const desiredTop = fitsBelow || !anchor ? below : anchor.y - gap - height;
  const top = Math.max(MARGIN, Math.min(desiredTop, window.height - MARGIN - (height ?? 0)));
  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose}>
      <Pressable
        ref={backdropRef}
        accessibilityRole="button"
        accessibilityLabel={t("common.close")}
        onPress={onClose}
        style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
      />
      <View
        onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
        style={{
          position: "absolute",
          top,
          left,
          width,
          maxHeight: window.height - MARGIN * 2,
          opacity: height === null ? 0 : 1,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
          shadowColor: "#000",
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: 0.25,
          shadowRadius: 16,
          overflow: "hidden",
        }}
      >
        {title ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 8,
              paddingTop: 8,
              paddingBottom: 4,
            }}
          >
            {onBack ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("common.back")}
                onPress={onBack}
                hitSlop={6}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                  width: 22,
                  height: 22,
                  borderRadius: 6,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
                })}
              >
                <Icon name="ChevronLeft" color={theme.colors.foreground} size={14} />
              </Pressable>
            ) : null}
            <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: 13, lineHeight: 18, fontWeight: "600" }}>
              {title}
            </Text>
          </View>
        ) : null}
        <ScrollView contentContainerStyle={{ padding: 4, gap: 1 }}>{children}</ScrollView>
      </View>
    </Modal>
  );
}
