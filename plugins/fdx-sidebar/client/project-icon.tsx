import { ProjectIcon as NativeProjectIcon } from "@getpaseo/plugin/client/ui";
import type { ProjectRef } from "@getpaseo/plugin/client";

export function ProjectIcon({
  reference,
  title,
  size,
}: {
  reference: ProjectRef;
  /** The project key that picks the placeholder color. */
  identity: string;
  title: string;
  size: number;
}) {
  return <NativeProjectIcon project={reference} size={size} displayName={title} />;
}
