import { Platform, type ViewStyle } from "react-native";

/** The chat pane turns selection off, so a plugin row has to turn it back on. Native keeps taps on options intact. */
export const SELECTABLE = (Platform.OS === "web" ? { userSelect: "text" } : {}) as ViewStyle;
export const NOT_SELECTABLE = (Platform.OS === "web" ? { userSelect: "none" } : {}) as ViewStyle;

/** Marks a view as text Noter may quote. `section` tells the agent where the quote came from. */
export function annotatable(section: string): object {
  return { dataSet: { annotatable: "true", annotatableSection: section } };
}
