/** Default order for new installs and fields added in later releases. */
export const ROW_FIELDS = [
  "host",
  "branch",
  "project",
  "pullRequest",
  "checks",
  "diffStats",
  "services",
  "labels",
  "pluginBadges",
] as const;
export type RowField = (typeof ROW_FIELDS)[number];
export type InsertAt = { anchor: RowField; side: "before" | "after" };

export function orderedFields(order: readonly RowField[] = []): RowField[] {
  return [...new Set([...order, ...ROW_FIELDS])];
}

export function moveField(order: readonly RowField[], field: RowField, into: InsertAt): RowField[] {
  const fields = orderedFields(order);
  if (field === into.anchor) return fields;
  fields.splice(fields.indexOf(field), 1);
  fields.splice(fields.indexOf(into.anchor) + (into.side === "after" ? 1 : 0), 0, field);
  return fields;
}
