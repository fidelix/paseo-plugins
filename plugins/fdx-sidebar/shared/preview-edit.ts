import { moveField, orderedFields, type InsertAt } from "./row-order";
import type { DisplaySettings, FieldPlacement, RowField } from "./display-settings";

export type PreviewField = RowField | "activity";
function placement(settings: DisplaySettings, field: PreviewField): FieldPlacement {
  return field === "activity" ? (settings.showLastActivity ? "line2" : "hidden") : settings.fields[field];
}

// Only undo values changed by this interaction. Other preferences can sync during the undo window.
export function previewEdit(settings: DisplaySettings, field: PreviewField, next: FieldPlacement, into?: InsertAt) {
  const before = orderedFields(settings.fieldOrder);
  const after = into && field !== "activity" ? moveField(before, field, into) : before;
  const previous = placement(settings, field);
  const value = field === "activity" && next !== "hidden" ? "line2" : next;
  const enableHost = field === "host" && next !== "hidden" && !settings.showHosts;
  const enableChecks = field === "checks" && next !== "hidden" && settings.checksDisplay === "none";
  const apply = (current: DisplaySettings, undo = false): DisplaySettings => {
    const target = undo ? previous : value;
    if (placement(current, field) !== (undo ? value : previous)) return current;
    if (field === "activity") return { ...current, showLastActivity: target !== "hidden" };
    if (into && orderedFields(current.fieldOrder).join() !== (undo ? after : before).join()) return current;
    return {
      ...current,
      ...(into ? { fieldOrder: undo ? settings.fieldOrder : after } : {}),
      fields: { ...current.fields, [field]: target },
      showHosts: enableHost ? !undo : current.showHosts,
      checksDisplay:
        enableChecks && current.checksDisplay === (undo ? "iconAndText" : "none")
          ? undo
            ? "none"
            : "iconAndText"
          : current.checksDisplay,
    };
  };
  return { field, apply };
}
