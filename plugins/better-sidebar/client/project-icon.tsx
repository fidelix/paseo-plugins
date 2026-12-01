import { type ProjectRef, useProject } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { Image, Text, View } from "react-native";
import { hostClient } from "./host-client";

interface IconPayload {
  readonly icon: { readonly data: string; readonly mimeType: string } | null;
}

interface IconClient {
  getProjectIcon?(projectId: string): Promise<IconPayload>;
  requestProjectIcon?(cwd: string): Promise<IconPayload>;
}

/** Paseo's identity fills for lettered project squares, in its order: the index picks the color. */
const IDENTITY_FILLS = ["#7a6aa8", "#3d7ea6", "#388068", "#a4673a", "#b05c80", "#6a70b8", "#368080", "#b06260", "#8f7838", "#5179b0"];

function identityFill(key: string): string {
  let hash = 0;
  for (const character of key) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return IDENTITY_FILLS[hash % IDENTITY_FILLS.length]!;
}

const icons = new Map<string, Promise<string | null>>();

/** The icon as a data URI, or null. Daemons without custom icons only answer the lookup by folder. */
async function fetchIcon(hostId: string, projectId: string, rootPath: string): Promise<string | null> {
  const client = hostClient(hostId) as IconClient | null;
  if (!client) return null;
  let payload: IconPayload | null = null;
  if (typeof client.getProjectIcon === "function") {
    payload = await client.getProjectIcon(projectId).catch(() => null);
  }
  if (!payload && typeof client.requestProjectIcon === "function") {
    payload = await client.requestProjectIcon(rootPath).catch(() => null);
  }
  return payload?.icon ? `data:${payload.icon.mimeType};base64,${payload.icon.data}` : null;
}

function loadIcon(hostId: string, projectId: string, rootPath: string, revision: string | null): Promise<string | null> {
  const id = JSON.stringify([hostId, projectId, revision]);
  let icon = icons.get(id);
  if (!icon) {
    icon = fetchIcon(hostId, projectId, rootPath);
    icons.set(id, icon);
    icon.then((uri) => uri === null && icons.delete(id), () => icons.delete(id));
  }
  return icon;
}

/** The last path segment's first letter, as Paseo letters its placeholder squares. */
function initialOf(title: string): string {
  const segments = title.trim().split("/").filter(Boolean);
  return (segments[segments.length - 1] ?? title).charAt(0).toUpperCase();
}

/** A project's icon as Paseo shows it: its image, else a square in its identity color carrying its initial. */
export function ProjectIcon({
  reference,
  identity,
  title,
  size,
}: {
  reference: ProjectRef;
  /** The project key that picks the placeholder color. */
  identity: string;
  title: string;
  size: number;
}) {
  const project = useProject(reference, (item) => ({ rootPath: item.rootPath, revision: item.iconRevision }));
  const [uri, setUri] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const rootPath = project?.rootPath ?? "";
  const revision = project?.revision ?? null;
  useEffect(() => {
    if (!rootPath) return;
    let live = true;
    setBroken(false);
    loadIcon(reference.hostId, reference.id, rootPath, revision).then(
      (found) => live && setUri(found),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [reference.hostId, reference.id, rootPath, revision]);
  if (uri && !broken) {
    return <Image source={{ uri }} onError={() => setBroken(true)} style={{ width: size, height: size }} resizeMode="contain" />;
  }
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.25),
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: identityFill(identity),
      }}
    >
      <Text style={{ color: "#ffffff", fontSize: Math.max(8, Math.round(size * 0.56)), lineHeight: size, fontWeight: "600" }}>
        {initialOf(title)}
      </Text>
    </View>
  );
}
