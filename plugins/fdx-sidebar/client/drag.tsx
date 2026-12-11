import type { PluginTheme } from "@getpaseo/plugin";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  PanResponder,
  type PanResponderGestureState,
  Platform,
  type ScrollView,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { withAlpha } from "../shared/colors";
import { MAX_HIERARCHY_DEPTH_DEFAULT, type MaxHierarchyDepth } from "../shared/forest";
import {
  type DomainTreeRow,
  type DomainZone,
  type DropTarget,
  type Span,
  type TreeRow,
  domainWorkspaceDropTarget,
  workspaceDropTarget,
} from "./drop-target";
import { setDraggingCursor, suppressInfoCards, swallowNextClick, useEscapeKey, watchMouseDrag } from "./web";

// This plugin typechecks without the DOM library. Declare only what this module uses.
interface DomNode {
  isConnected: boolean;
  offsetHeight: number;
  parentElement: DomNode | null;
  getBoundingClientRect(): { top: number };
}
const isDomNode = (value: unknown): value is DomNode =>
  typeof value === "object" && value !== null && typeof (value as DomNode).getBoundingClientRect === "function";

/**
 * What is being dragged: a group (reorder), a subgroup (reorder among its parent's subgroups), a project
 * (reorder within its group, subgroup, or ungrouped, or move to another group or subgroup), a pinned
 * workspace (reorder), or a workspace within its project (reorder, nest under another workspace, or move
 * to a domain in Focus mode).
 * A project's or workspace's `groupId` is the group or subgroup the project sits in directly.
 */
export type DragItem =
  | { kind: "group"; id: string }
  | { kind: "subgroup"; id: string; parentId: string }
  | { kind: "project"; key: string; groupId: string | null }
  | { kind: "pinned"; key: string }
  | { kind: "workspace"; key: string; projectKey: string; groupId: string | null };

/** Focus-mode domain metadata provided to the drag controller so workspaces can drop cleanly into domains. */
export interface FocusDomainDragConfig {
  readonly projectKey: string;
  readonly zones: readonly {
    /** Stable layout key registered via `onDomainSectionLayout` / `onDomainHeaderLayout`. */
    readonly key: string;
    /** Domain id, or `null` for Unassigned. */
    readonly domainId: string | null;
    /** Display label for the drop badge (e.g. "People", "Unassigned"). */
    readonly label: string;
    /** True for collapsed domains and bottom drop-tray chips. */
    readonly headerOnly: boolean;
  }[];
  /** Resolves the current domain id (`null` for Unassigned) for any workspace row (root or descendant). */
  domainOfWorkspace(workspaceKey: string): string | null;
}

/** A workspace block's offset inside its parent workspace's block, domain section, or project block at the top level. */
interface RowSpan extends Span {
  parent: string | null;
  domainSectionKey: string | null;
}

interface Session {
  item: DragItem;
  startScroll: number;
  startPointer: number;
  /** How far a stuck (sticky) heading sat below its layout slot when the drag started. */
  stuck: number;
  dx: number;
  dy: number;
  target: DropTarget | null;
  timer: ReturnType<typeof setInterval>;
}

const IS_WEB = Platform.OS === "web";
/** Web: pointer travel that turns a press into a drag. */
const MOVE_THRESHOLD = 4;
/** Touch: hold time that arms a drag. */
export const DRAG_LONG_PRESS_MS = 350;
/** Auto-scroll band at the viewport edges, and top speed per tick. */
const EDGE = 48;
const MAX_SPEED = 14;

const itemKey = (item: DragItem) =>
  item.kind === "group"
    ? `g:${item.id}`
    : item.kind === "subgroup"
      ? `s:${item.id}`
      : item.kind === "project"
        ? `p:${item.key}`
        : item.kind === "pinned"
          ? `w:${item.key}`
          : `r:${item.key}`;
const targetKey = (target: DropTarget): string => {
  switch (target.kind) {
    case "position":
      return `position:${target.index}`;
    case "group":
      return `group:${target.groupId}`;
    case "domain":
      return `domain:${target.domainId}:${target.willDetach}`;
    case "nest":
      return `nest:${target.parentKey}`;
    case "place":
      return `place:${target.parentKey}:${target.beforeKey}:${target.depth}:${target.domainId ?? ""}`;
  }
};
const sameTarget = (a: DropTarget | null, b: DropTarget | null) =>
  a === b || (a !== null && b !== null && targetKey(a) === targetKey(b));

/**
 * Drag state for the sidebar list. Positions come from `onLayout` (content coordinates of the ScrollView),
 * so the pointer is tracked as start position + drag distance + scroll since start.
 * On web, tracked nodes are also measured directly against the ScrollView content root so intermediate
 * wrappers, sticky headings, and newly mounted drop zones never drift by a single pixel.
 */
export function useDragController({
  groupIds,
  subgroupIds,
  parentOf,
  pinnedKeys,
  projectKeys,
  workspaceRows,
  focusDomains,
  maxDepth = MAX_HIERARCHY_DEPTH_DEFAULT,
  onDrop,
}: {
  /** Top-level group ids in display order. */
  groupIds: string[];
  /** Subgroup ids of a top-level group as rendered, in display order (empty while the group is collapsed). */
  subgroupIds(groupId: string): string[];
  /** The parent group id of a subgroup; null for a top-level group. */
  parentOf(groupId: string): string | null;
  /** Draggable pinned workspace keys in display order. */
  pinnedKeys: string[];
  /** Project keys directly in a group or subgroup (null: ungrouped) in display order. */
  projectKeys(groupId: string | null): string[];
  /** A project's workspace rows as displayed (outside the Pinned section), depth first. */
  workspaceRows(projectKey: string): readonly TreeRow[];
  /** Focus-mode domain zones for domain-aware workspace drag-and-drop. */
  focusDomains?(): FocusDomainDragConfig | null;
  /** Maximum allowed hierarchy depth (default 3, configurable to 4). */
  maxDepth?: MaxHierarchyDepth;
  onDrop(item: DragItem, target: DropTarget): void;
}) {
  const scrollRef = useRef<ScrollView>(null);
  const translate = useRef(new Animated.Value(0)).current;
  const [dragging, setDragging] = useState<DragItem | null>(null);
  const [armed, setArmed] = useState(false);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const live = useRef({
    groupIds,
    subgroupIds,
    parentOf,
    pinnedKeys,
    projectKeys,
    workspaceRows,
    focusDomains,
    maxDepth,
    onDrop,
  });
  live.current = {
    groupIds,
    subgroupIds,
    parentOf,
    pinnedKeys,
    projectKeys,
    workspaceRows,
    focusDomains,
    maxDepth,
    onDrop,
  };
  const session = useRef<Session | null>(null);
  const armedRef = useRef(false);
  const contentRoot = useRef<DomNode | null>(null);
  /** Web: exact content-space spans measured directly against `contentRoot` (0px wrapper drift). */
  const contentSpans = useRef(new Map<string, Span>()).current;
  const layout = useRef({
    groups: new Map<string, Span>(),
    /** Group body offset inside its section. */
    bodies: new Map<string, number>(),
    /** Subgroup offset inside its parent group body. */
    subgroups: new Map<string, Span>(),
    /** Subgroup body offset inside the subgroup block. */
    subgroupBodies: new Map<string, number>(),
    /** Project offset inside its parent (a group or subgroup body, or the ungrouped zone). */
    projects: new Map<string, Span>(),
    /** Focus-mode body wrapper offset inside its project DragBlock (native fallback). */
    focusBody: 0,
    /** Focus-mode domain section offsets inside focusBody (native fallback). */
    domainSections: new Map<string, Span>(),
    /** Focus-mode domain header offsets inside their domain section (native fallback). */
    domainHeaders: new Map<string, Span>(),
    /** Handle (heading) height per item key. */
    headers: new Map<string, number>(),
    ungrouped: { y: 0, height: 0 } as Span,
    /** Pinned section, in content coordinates, and its rows container offset inside it. */
    pinnedSection: 0,
    pinnedList: 0,
    /** Pinned row offset inside the rows container. */
    pinned: new Map<string, Span>(),
    /** Workspace block offsets: inside its parent workspace, domain section, or project block. */
    rows: new Map<string, RowSpan>(),
    viewport: 0,
    content: 0,
    scrollY: 0,
  }).current;
  /**
   * Web: react-native-web fires `onLayout` only when an element resizes (ResizeObserver), not when it moves,
   * so offsets go stale after a reorder, a collapse, or a change above. Each element's node is kept to
   * re-measure all offsets when a drag starts.
   */
  const nodes = useRef(new Map<string, { node: DomNode; apply(y: number, height: number): void }>()).current;

  const controller = useMemo(() => {
    /** True when `key` belongs to the lifted block so `translateY` never corrupts its recorded base span. */
    const isLiftedNodeKey = (key: string): boolean => {
      const active = session.current?.item;
      if (!active) return false;
      if (key === `header:${itemKey(active)}`) return true;
      if (active.kind === "workspace") return key === `row:${active.key}`;
      if (active.kind === "project") return key === `project:${active.key}`;
      if (active.kind === "group") return key === `group:${active.id}`;
      if (active.kind === "subgroup") return key === `subgroup:${active.id}`;
      if (active.kind === "pinned") return key === `pinned:${active.key}`;
      return false;
    };

    const measureContentSpan = (key: string, node: DomNode) => {
      const root = contentRoot.current;
      if (!IS_WEB || !root || !root.isConnected || !node.isConnected) return;
      contentSpans.set(key, {
        y: node.getBoundingClientRect().top - root.getBoundingClientRect().top,
        height: node.offsetHeight,
      });
    };

    /** Applies a layout event and, on web, keeps the node for `remeasure`. */
    const track = (key: string, event: LayoutChangeEvent, apply: (y: number, height: number) => void) => {
      const { y, height } = event.nativeEvent.layout;
      apply(y, height);
      const node = (event.nativeEvent as unknown as { target?: unknown }).target;
      if (IS_WEB && isDomNode(node)) {
        nodes.set(key, { node, apply });
        if (!isLiftedNodeKey(key)) measureContentSpan(key, node);
      }
    };

    /** Web: refreshes parent-relative and content-root-relative spans for all connected tracked nodes. */
    const remeasure = (skipLifted = false) => {
      if (!IS_WEB) return;
      const rootTop = contentRoot.current?.isConnected ? contentRoot.current.getBoundingClientRect().top : null;
      for (const [key, { node, apply }] of nodes) {
        const parent = node.parentElement;
        if (!node.isConnected || !parent) {
          nodes.delete(key);
          contentSpans.delete(key);
          continue;
        }
        if (skipLifted && isLiftedNodeKey(key)) continue;
        const rectTop = node.getBoundingClientRect().top;
        apply(rectTop - parent.getBoundingClientRect().top, node.offsetHeight);
        if (rootTop !== null) {
          contentSpans.set(key, { y: rectTop - rootTop, height: node.offsetHeight });
        }
      }
    };

    const contentSpan = (key: string, fallback: () => Span | null): Span | null => {
      if (IS_WEB) {
        const direct = contentSpans.get(key);
        if (direct) return direct;
      }
      return fallback();
    };

    const groupBodyTop = (groupId: string): number =>
      (layout.groups.get(groupId)?.y ?? 0) + (layout.bodies.get(groupId) ?? 0);

    /** A subgroup's top in content coordinates. */
    const subgroupTop = (id: string, parentId: string): number =>
      groupBodyTop(parentId) + (layout.subgroups.get(id)?.y ?? 0);

    /** Top of the body holding a group's or subgroup's direct projects, in content coordinates. */
    const containerTop = (groupId: string): number => {
      const parentId = live.current.parentOf(groupId);
      if (!parentId) return groupBodyTop(groupId);
      return subgroupTop(groupId, parentId) + (layout.subgroupBodies.get(groupId) ?? 0);
    };

    const projectTop = (key: string, groupId: string | null): number => {
      const own = layout.projects.get(key)?.y ?? 0;
      if (!groupId) return layout.ungrouped.y + own;
      return containerTop(groupId) + own;
    };

    const domainSectionTop = (zoneKey: string, focusProjectKey: string): number =>
      projectTop(focusProjectKey, null) + layout.focusBody + (layout.domainSections.get(zoneKey)?.y ?? 0);

    const domainHeaderTop = (zoneKey: string, focusProjectKey: string): number =>
      domainSectionTop(zoneKey, focusProjectKey) + (layout.domainHeaders.get(zoneKey)?.y ?? 0);

    /**
     * Ungrouped drop zone. When no ungrouped project is rendered, the bottom of the last group is
     * still a valid place to drop a project to ungroup it; a small band there keeps that target
     * reachable instead of leaving a gap where no drop is detected at all.
     */
    const ungroupedBounds = (): Span | null => {
      if (layout.ungrouped.height > 0) return contentSpan("ungrouped", () => layout.ungrouped);
      const ids = live.current.groupIds;
      const lastId = ids.length > 0 ? ids[ids.length - 1] : null;
      const last = lastId ? contentSpan(`group:${lastId}`, () => layout.groups.get(lastId) ?? null) : null;
      return last ? { y: last.y + last.height, height: 64 } : null;
    };

    /** A workspace block's top in content coordinates, through its parent blocks (native fallback). */
    const rowTop = (key: string, projectKey: string, groupId: string | null): number => {
      let top = 0;
      let cursor: string | null = key;
      let sectionKey: string | null = null;
      for (let hops = 0; cursor !== null && hops < 64; hops++) {
        const span = layout.rows.get(cursor);
        if (!span) break;
        top += span.y;
        if (span.parent === null) sectionKey = span.domainSectionKey;
        cursor = span.parent;
      }
      if (sectionKey !== null) return domainSectionTop(sectionKey, projectKey) + top;
      return projectTop(projectKey, groupId) + top;
    };

    const itemTop = (item: DragItem): number => {
      if (item.kind === "group") return contentSpan(`group:${item.id}`, () => layout.groups.get(item.id) ?? null)?.y ?? 0;
      if (item.kind === "subgroup")
        return contentSpan(`subgroup:${item.id}`, () => ({ y: subgroupTop(item.id, item.parentId), height: 0 }))?.y ?? 0;
      if (item.kind === "pinned") {
        return (
          contentSpan(`pinned:${item.key}`, () => ({
            y: layout.pinnedSection + layout.pinnedList + (layout.pinned.get(item.key)?.y ?? 0),
            height: 0,
          }))?.y ?? 0
        );
      }
      if (item.kind === "workspace") {
        return (
          contentSpan(`row:${item.key}`, () => ({ y: rowTop(item.key, item.projectKey, item.groupId), height: 0 }))?.y ??
          0
        );
      }
      return contentSpan(`project:${item.key}`, () => ({ y: projectTop(item.key, item.groupId), height: 0 }))?.y ?? 0;
    };

    /** A workspace drop, or null where it changes nothing or leaves the project. */
    const workspaceTarget = (item: Extract<DragItem, { kind: "workspace" }>, pointer: number, dx: number): DropTarget | null => {
      const all = live.current.workspaceRows(item.projectKey);
      const start = all.findIndex((row) => row.key === item.key);
      if (start < 0) return null;
      const self = all[start];
      let end = start + 1;
      let maxSubDepth = self.depth;
      while (end < all.length && all[end].depth > self.depth) {
        if (all[end].depth > maxSubDepth) maxSubDepth = all[end].depth;
        end++;
      }
      const draggedSubtreeHeight = maxSubDepth - self.depth;
      const rows = [...all.slice(0, start), ...all.slice(end)];
      const rowAt = (key: string): Span | null =>
        contentSpan(`header:${itemKey({ ...item, key })}`, () => {
          const height = layout.headers.get(itemKey({ ...item, key }));
          return height === undefined ? null : { y: rowTop(key, item.projectKey, item.groupId), height };
        });

      const focus = live.current.focusDomains?.();
      if (focus && focus.projectKey === item.projectKey) {
        const zones: DomainZone[] = [];
        for (const zone of focus.zones) {
          const sectionSpan = contentSpan(`domainSection:${zone.key}`, () => {
            const raw = layout.domainSections.get(zone.key);
            return raw ? { y: domainSectionTop(zone.key, focus.projectKey), height: raw.height } : null;
          });
          if (!sectionSpan) continue;
          const headerSpan = zone.headerOnly
            ? null
            : contentSpan(`domainHeader:${zone.key}`, () => {
                const raw = layout.domainHeaders.get(zone.key);
                return raw ? { y: domainHeaderTop(zone.key, focus.projectKey), height: raw.height } : null;
              });
          zones.push({
            domainId: zone.domainId,
            label: zone.label,
            headerSpan,
            sectionSpan,
            headerOnly: zone.headerOnly,
          });
        }
        const draggedDomainId = focus.domainOfWorkspace(item.key);
        const domainRows: DomainTreeRow[] = rows.map((row) => ({
          ...row,
          domainId: focus.domainOfWorkspace(row.key),
        }));
        const next = domainWorkspaceDropTarget({
          zones,
          rows: domainRows,
          rowAt,
          pointer,
          draggedDomainId,
          draggedDepth: self.depth,
          dx,
          maxDepth: live.current.maxDepth,
          draggedSubtreeHeight,
        });
        if (!next) return null;
        if (next.kind === "domain") return next;
        if (next.kind === "nest") return next.parentKey === self.parentKey ? null : next;
        if (next.kind !== "place" || next.parentKey !== self.parentKey || (next.domainId ?? null) !== draggedDomainId) {
          return next;
        }
        const siblings = all
          .filter((row) => row.parentKey === self.parentKey && focus.domainOfWorkspace(row.key) === draggedDomainId)
          .map((row) => row.key);
        const after = siblings[siblings.indexOf(item.key) + 1] ?? null;
        return next.beforeKey === after ? null : next;
      }

      const projectSpan = contentSpan(`project:${item.projectKey}`, () => {
        const raw = layout.projects.get(item.projectKey);
        return raw ? { y: projectTop(item.projectKey, item.groupId), height: raw.height } : null;
      });
      if (projectSpan && (pointer < projectSpan.y || pointer > projectSpan.y + projectSpan.height + 24)) return null;
      const next = workspaceDropTarget(
        rows,
        rowAt,
        pointer,
        self.depth,
        dx,
        live.current.maxDepth,
        draggedSubtreeHeight,
      );
      if (!next) return null;
      if (next.kind === "nest") return next.parentKey === self.parentKey ? null : next;
      if (next.kind !== "place" || next.parentKey !== self.parentKey) return next;
      const siblings = all.filter((row) => row.parentKey === self.parentKey).map((row) => row.key);
      const after = siblings[siblings.indexOf(item.key) + 1] ?? null;
      return next.beforeKey === after ? null : next;
    };

    const computeTarget = (item: DragItem, pointer: number, dx: number): DropTarget | null => {
      if (item.kind === "workspace") return workspaceTarget(item, pointer, dx);
      if (item.kind === "pinned") {
        const keys = live.current.pinnedKeys;
        const index = keys.filter((key) => {
          if (key === item.key) return false;
          const span = contentSpan(`pinned:${key}`, () => {
            const raw = layout.pinned.get(key);
            return raw ? { y: layout.pinnedSection + layout.pinnedList + raw.y, height: raw.height } : null;
          });
          return span ? span.y + span.height / 2 < pointer : false;
        }).length;
        return index === keys.indexOf(item.key) ? null : { kind: "position", index };
      }
      if (item.kind === "subgroup") {
        // Only among the parent's subgroups: moving to another group stays in the menu.
        const keys = live.current.subgroupIds(item.parentId);
        const index = keys.filter((id) => {
          if (id === item.id) return false;
          const span = contentSpan(`subgroup:${id}`, () => {
            const raw = layout.subgroups.get(id);
            return raw ? { y: subgroupTop(id, item.parentId), height: raw.height } : null;
          });
          return span ? span.y + span.height / 2 < pointer : false;
        }).length;
        return index === keys.indexOf(item.id) ? null : { kind: "position", index };
      }
      const ids = live.current.groupIds;
      if (item.kind === "group") {
        const others = ids.filter((id) => id !== item.id);
        const index = others.filter((id) => {
          const span = contentSpan(`group:${id}`, () => layout.groups.get(id) ?? null);
          return span ? span.y + span.height / 2 < pointer : false;
        }).length;
        return index === ids.indexOf(item.id) ? null : { kind: "position", index };
      }
      // Nearest zone wins. Keying only on "pointer inside a group span" leaves dead gaps between
      // groups, above the first group, and in the ungrouped area, where a drop silently does nothing.
      const zones: { id: string | null; span: Span }[] = [];
      for (const id of ids) {
        const span = contentSpan(`group:${id}`, () => layout.groups.get(id) ?? null);
        if (span) zones.push({ id, span });
      }
      const ungrouped = ungroupedBounds();
      if (ungrouped) zones.push({ id: null, span: ungrouped });
      if (zones.length === 0) return null;
      const distance = (span: Span) =>
        pointer < span.y ? span.y - pointer : pointer > span.y + span.height ? pointer - span.y - span.height : 0;
      let nearest = zones[0];
      let nearestDistance = distance(nearest.span);
      for (const zone of zones) {
        const candidate = distance(zone.span);
        if (candidate < nearestDistance) {
          nearest = zone;
          nearestDistance = candidate;
        }
      }
      let destination: string | null = nearest.id;
      if (destination !== null) {
        // Over one of the group's subgroups (heading or body): that subgroup is the destination.
        const parentId = destination;
        for (const id of live.current.subgroupIds(parentId)) {
          const span = contentSpan(`subgroup:${id}`, () => {
            const raw = layout.subgroups.get(id);
            return raw ? { y: subgroupTop(id, parentId), height: raw.height } : null;
          });
          if (span && pointer >= span.y && pointer < span.y + span.height) destination = id;
        }
      }
      if (destination === item.groupId) {
        // Within its own group (or ungrouped): reorder among the sibling projects.
        const keys = live.current.projectKeys(item.groupId);
        const index = keys.filter((key) => {
          if (key === item.key) return false;
          const span = contentSpan(`project:${key}`, () => {
            const raw = layout.projects.get(key);
            return raw ? { y: projectTop(key, item.groupId), height: raw.height } : null;
          });
          return span ? span.y + span.height / 2 < pointer : false;
        }).length;
        return index === keys.indexOf(item.key) ? null : { kind: "position", index };
      }
      return { kind: "group", groupId: destination };
    };

    const update = () => {
      const s = session.current;
      if (!s) return;
      const delta = layout.scrollY - s.startScroll;
      translate.setValue(s.stuck + s.dy + delta);
      const next = computeTarget(s.item, s.startPointer + s.dy + delta, s.dx);
      if (!sameTarget(next, s.target)) {
        s.target = next;
        setTarget(next);
      }
    };

    const autoScroll = () => {
      const s = session.current;
      if (!s || layout.viewport <= 0) return;
      // Pointer in viewport coordinates: content position minus scroll offset.
      const pointer = s.startPointer + s.dy - s.startScroll;
      let speed = 0;
      if (pointer < EDGE) speed = -MAX_SPEED * Math.min(1, (EDGE - pointer) / EDGE);
      else if (pointer > layout.viewport - EDGE)
        speed = MAX_SPEED * Math.min(1, (pointer - (layout.viewport - EDGE)) / EDGE);
      if (speed === 0) return;
      const max = Math.max(0, layout.content - layout.viewport);
      const next = Math.min(max, Math.max(0, layout.scrollY + speed));
      if (next === layout.scrollY) return;
      layout.scrollY = next;
      scrollRef.current?.scrollTo({ y: next, animated: false });
      update();
    };

    const start = (item: DragItem, pageY?: number) => {
      if (session.current) return;
      remeasure();
      const key = itemKey(item);
      const header = layout.headers.get(key) ?? 24;
      // Where inside the heading the pointer was actually grabbed. Assuming the middle of the
      // heading offset every drop target by up to half a heading (a whole row on touch), so a drag
      // that looked centered on a boundary landed on the wrong side of it.
      let grab = header / 2;
      const rect = nodes.get(`header:${key}`)?.node.getBoundingClientRect();
      if (rect && typeof pageY === "number" && Number.isFinite(pageY)) {
        grab = Math.min(Math.max(pageY - rect.top, 0), header);
      }
      // Web: a stuck group or project heading sits below its layout slot (the top of its block), so the
      // grab point is measured from where it shows, not from `itemTop`. The drag turns sticking off, so
      // the lifted block starts shifted by the same amount to stay under the pointer.
      let stuck = 0;
      const blockKey = item.kind === "group" ? `group:${item.id}` : item.kind === "project" ? `project:${item.key}` : null;
      const block = blockKey ? nodes.get(blockKey)?.node.getBoundingClientRect() : undefined;
      if (rect && block) stuck = Math.max(0, rect.top - block.top);
      // On web, measure `startPointer` directly against the ScrollView content root so intermediate
      // padding/wrapper views never introduce vertical pointer drift.
      const directStartPointer =
        IS_WEB && typeof pageY === "number" && Number.isFinite(pageY) && contentRoot.current?.isConnected
          ? pageY - contentRoot.current.getBoundingClientRect().top
          : null;
      session.current = {
        item,
        startScroll: layout.scrollY,
        startPointer: directStartPointer ?? itemTop(item) + stuck + grab,
        stuck,
        dx: 0,
        dy: 0,
        target: null,
        timer: setInterval(autoScroll, 16),
      };
      translate.setValue(stuck);
      setTarget(null);
      setDragging(item);
      suppressInfoCards(true);
      setDraggingCursor(true);
    };

    const end = (commit: boolean) => {
      const s = session.current;
      armedRef.current = false;
      setArmed(false);
      if (!s) return;
      clearInterval(s.timer);
      session.current = null;
      suppressInfoCards(false);
      setDraggingCursor(false);
      swallowNextClick();
      translate.setValue(0);
      setDragging(null);
      setTarget(null);
      if (commit && s.target) live.current.onDrop(s.item, s.target);
    };

    return {
      scrollRef,
      translate,
      dragging,
      target,
      /** Lock scrolling while a touch drag is armed or running. */
      locked: armed || dragging !== null,
      canStart(gesture: PanResponderGestureState): boolean {
        if (session.current) return false;
        if (IS_WEB) return Math.abs(gesture.dy) > MOVE_THRESHOLD || Math.abs(gesture.dx) > MOVE_THRESHOLD;
        return armedRef.current;
      },
      arm() {
        armedRef.current = true;
        setArmed(true);
      },
      disarm() {
        if (session.current) return;
        armedRef.current = false;
        setArmed(false);
      },
      start,
      move(dx: number, dy: number) {
        if (!session.current) return;
        session.current.dx = dx;
        session.current.dy = dy;
        update();
      },
      end,
      /** Refreshes non-lifted element bounds after dynamic drag-only drop zones mount. */
      remeasureNonLifted() {
        remeasure(true);
      },
      /** Current vertical scroll offset of the sidebar ScrollView. */
      scrollY(): number {
        return layout.scrollY;
      },
      isDragging(item: DragItem): boolean {
        return dragging !== null && itemKey(dragging) === itemKey(item);
      },
      /**
       * A group or subgroup holding the dragged project, workspace, or subgroup (directly, or for a top-level
       * group through a subgroup) must stack above its siblings too.
       */
      containsDragged(groupId: string | null): boolean {
        if (dragging?.kind === "subgroup") return dragging.parentId === groupId;
        if (dragging?.kind !== "project" && dragging?.kind !== "workspace") return false;
        if (dragging.groupId === groupId) return true;
        return groupId !== null && dragging.groupId !== null && live.current.parentOf(dragging.groupId) === groupId;
      },
      /** A project whose workspace is being dragged must stack above its siblings too. */
      containsDraggedWorkspace(projectKey: string): boolean {
        return dragging?.kind === "workspace" && dragging.projectKey === projectKey;
      },
      /** Top of the insertion line for a group drop, in content coordinates. */
      insertionY(index: number, draggedId: string): number | null {
        const others = live.current.groupIds.filter((id) => id !== draggedId);
        const before = others[index];
        if (before) {
          const span = contentSpan(`group:${before}`, () => layout.groups.get(before) ?? null);
          return (span?.y ?? 0) + 6;
        }
        const lastId = others[others.length - 1] ?? "";
        const last = lastId ? contentSpan(`group:${lastId}`, () => layout.groups.get(lastId) ?? null) : null;
        return last ? last.y + last.height : null;
      },
      /** Top of the insertion line for a subgroup drop among its parent's subgroups, in content coordinates. */
      subgroupInsertionY(index: number, item: Extract<DragItem, { kind: "subgroup" }>): number | null {
        const others = live.current.subgroupIds(item.parentId).filter((id) => id !== item.id);
        const before = others[index];
        if (before !== undefined && layout.subgroups.has(before)) {
          const span = contentSpan(`subgroup:${before}`, () => ({ y: subgroupTop(before, item.parentId), height: 0 }));
          return span?.y ?? null;
        }
        const last = others[others.length - 1];
        const span =
          last === undefined
            ? null
            : contentSpan(`subgroup:${last}`, () => {
                const raw = layout.subgroups.get(last);
                return raw ? { y: subgroupTop(last, item.parentId), height: raw.height } : null;
              });
        return span ? span.y + span.height : null;
      },
      /** Top of the insertion line for a pinned workspace drop, in content coordinates. */
      pinnedInsertionY(index: number, draggedKey: string): number | null {
        const others = live.current.pinnedKeys.filter((key) => key !== draggedKey);
        const beforeId = others[index];
        if (beforeId) {
          const before = contentSpan(`pinned:${beforeId}`, () => {
            const raw = layout.pinned.get(beforeId);
            return raw ? { y: layout.pinnedSection + layout.pinnedList + raw.y, height: raw.height } : null;
          });
          if (before) return before.y;
        }
        const lastId = others[others.length - 1];
        const last = lastId
          ? contentSpan(`pinned:${lastId}`, () => {
              const raw = layout.pinned.get(lastId);
              return raw ? { y: layout.pinnedSection + layout.pinnedList + raw.y, height: raw.height } : null;
            })
          : null;
        return last ? last.y + last.height : null;
      },
      /** Top of the insertion line for a project drop within its group (or ungrouped), in content coordinates. */
      projectInsertionY(index: number, item: Extract<DragItem, { kind: "project" }>): number | null {
        const others = live.current.projectKeys(item.groupId).filter((key) => key !== item.key);
        const before = others[index];
        if (before !== undefined && layout.projects.has(before)) {
          const span = contentSpan(`project:${before}`, () => ({ y: projectTop(before, item.groupId), height: 0 }));
          return span?.y ?? null;
        }
        const last = others[others.length - 1];
        const span =
          last === undefined
            ? null
            : contentSpan(`project:${last}`, () => {
                const raw = layout.projects.get(last);
                return raw ? { y: projectTop(last, item.groupId), height: raw.height } : null;
              });
        return span ? span.y + span.height : null;
      },
      /** Bounds to highlight for a project drop, in content coordinates. */
      dropBounds(groupId: string | null): Span | null {
        if (groupId === null) return ungroupedBounds();
        const parentId = live.current.parentOf(groupId);
        if (!parentId) return contentSpan(`group:${groupId}`, () => layout.groups.get(groupId) ?? null);
        return contentSpan(`subgroup:${groupId}`, () => {
          const raw = layout.subgroups.get(groupId);
          return raw ? { y: subgroupTop(groupId, parentId), height: raw.height } : null;
        });
      },
      onContentRootLayout(event: LayoutChangeEvent) {
        const node = (event.nativeEvent as unknown as { target?: unknown }).target;
        if (IS_WEB && isDomNode(node)) contentRoot.current = node;
      },
      onFocusBodyLayout(event: LayoutChangeEvent) {
        track("focusBody", event, (y) => {
          layout.focusBody = y;
        });
      },
      onDomainSectionLayout: (zoneKey: string) => (event: LayoutChangeEvent) =>
        track(`domainSection:${zoneKey}`, event, (y, height) => layout.domainSections.set(zoneKey, { y, height })),
      onDomainHeaderLayout: (zoneKey: string) => (event: LayoutChangeEvent) =>
        track(`domainHeader:${zoneKey}`, event, (y, height) => layout.domainHeaders.set(zoneKey, { y, height })),
      onGroupLayout: (id: string) => (event: LayoutChangeEvent) =>
        track(`group:${id}`, event, (y, height) => layout.groups.set(id, { y, height })),
      onGroupBodyLayout: (id: string) => (event: LayoutChangeEvent) =>
        track(`body:${id}`, event, (y) => layout.bodies.set(id, y)),
      onSubgroupLayout: (id: string) => (event: LayoutChangeEvent) =>
        track(`subgroup:${id}`, event, (y, height) => layout.subgroups.set(id, { y, height })),
      onSubgroupBodyLayout: (id: string) => (event: LayoutChangeEvent) =>
        track(`subgroupBody:${id}`, event, (y) => layout.subgroupBodies.set(id, y)),
      onProjectLayout: (key: string) => (event: LayoutChangeEvent) =>
        track(`project:${key}`, event, (y, height) => layout.projects.set(key, { y, height })),
      onHeaderLayout: (item: DragItem) => (event: LayoutChangeEvent) =>
        track(`header:${itemKey(item)}`, event, (_y, height) => layout.headers.set(itemKey(item), height)),
      onPinnedSectionLayout(event: LayoutChangeEvent) {
        track("pinnedSection", event, (y) => {
          layout.pinnedSection = y;
        });
      },
      onPinnedListLayout(event: LayoutChangeEvent) {
        track("pinnedList", event, (y) => {
          layout.pinnedList = y;
        });
      },
      onPinnedLayout: (key: string) => (event: LayoutChangeEvent) =>
        track(`pinned:${key}`, event, (y, height) => layout.pinned.set(key, { y, height })),
      /** A workspace block's layout; `parent` is the parent workspace key, `domainSectionKey` is the Focus domain wrapper key. */
      onWorkspaceLayout:
        (key: string, parent: string | null, domainSectionKey: string | null = null) =>
        (event: LayoutChangeEvent) =>
          track(`row:${key}`, event, (y, height) => layout.rows.set(key, { y, height, parent, domainSectionKey })),
      onUngroupedLayout(event: LayoutChangeEvent) {
        track("ungrouped", event, (y, height) => {
          layout.ungrouped = { y, height };
        });
      },
      onViewportLayout(event: LayoutChangeEvent) {
        layout.viewport = event.nativeEvent.layout.height;
      },
      onContentSizeChange(_width: number, height: number) {
        layout.content = height;
      },
      onScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
        layout.scrollY = event.nativeEvent.contentOffset.y;
        update();
      },
    };
  }, [armed, dragging, target, layout, nodes, contentSpans, translate]);

  // Cancel any active drag cleanly on Escape (never leaking Escape to the open agent).
  useEscapeKey(dragging !== null, () => controller.end(false));

  // Once drag-only drop zones (e.g. empty saved domains / Unassigned tray) mount, measure them promptly.
  useEffect(() => {
    if (!dragging) return;
    const timer = setTimeout(() => controller.remeasureNonLifted(), 0);
    return () => clearTimeout(timer);
  }, [dragging, controller]);

  // Clean up cursor/info-card suppression if the sidebar unmounts mid-drag.
  useEffect(
    () => () => {
      if (session.current) {
        clearInterval(session.current.timer);
        session.current = null;
      }
      suppressInfoCards(false);
      setDraggingCursor(false);
    },
    [],
  );

  return controller;
}

export type DragController = ReturnType<typeof useDragController>;

/** Wraps a heading so pressing and moving it (web) or long-pressing then moving it (touch) drags `item`. */
export function DragHandle({
  drag,
  item,
  style,
  onLayout,
  children,
}: {
  drag: DragController;
  item: DragItem;
  /** Extra style (a sticky heading). */
  style?: ViewStyle;
  /** Also reports the heading's layout. */
  onLayout?(event: LayoutChangeEvent): void;
  children: ReactNode;
}) {
  const live = useRef({ drag, item });
  live.current = { drag, item };
  const node = useRef<View>(null);
  /** Web: a mouse press is being watched, so the PanResponder stays out of it. */
  const mousePress = useRef(false);
  useEffect(
    () =>
      watchMouseDrag(node.current, MOVE_THRESHOLD, {
        press: (active) => {
          mousePress.current = active;
        },
        start: (clientY) => live.current.drag.start(live.current.item, clientY),
        move: (dx, dy) => live.current.drag.move(dx, dy),
        end: (commit) => live.current.drag.end(commit),
      }),
    [],
  );
  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_event, gesture) => !mousePress.current && live.current.drag.canStart(gesture),
        onPanResponderGrant: (event) => live.current.drag.start(live.current.item, event.nativeEvent.pageY),
        onPanResponderMove: (_event, gesture) => live.current.drag.move(gesture.dx, gesture.dy),
        onPanResponderRelease: () => live.current.drag.end(true),
        onPanResponderTerminate: () => live.current.drag.end(false),
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
      }),
    [],
  );
  return (
    <View
      ref={node}
      {...responder.panHandlers}
      onLayout={(event) => {
        drag.onHeaderLayout(item)(event);
        onLayout?.(event);
      }}
      // Web: keep a mouse drag from selecting heading text.
      style={IS_WEB ? [{ userSelect: "none" } as ViewStyle, style] : style}
    >
      {children}
    </View>
  );
}

/** Long-press props for a heading: on touch, long-press arms a drag; on web, drag starts on move. */
export function dragPressProps(drag: DragController) {
  if (IS_WEB) return {};
  return { onLongPress: () => drag.arm(), onPressOut: () => drag.disarm(), delayLongPress: DRAG_LONG_PRESS_MS };
}

/** A draggable block (group section, subgroup, or project): follows the pointer and stacks above siblings while dragged. */
export function DragBlock({
  drag,
  lifted,
  raised,
  onLayout,
  theme,
  children,
}: {
  drag: DragController;
  /** This block is the one being dragged. */
  lifted: boolean;
  /** Stack above siblings (a group holding the dragged project). */
  raised?: boolean;
  onLayout(event: LayoutChangeEvent): void;
  theme: PluginTheme;
  children: ReactNode;
}) {
  return (
    <Animated.View
      onLayout={onLayout}
      style={
        lifted
          ? {
              zIndex: 10,
              opacity: 0.95,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: withAlpha(theme.colors.accent, 0.5),
              backgroundColor: theme.colors.surface1,
              shadowColor: "#000000",
              shadowOpacity: 0.22,
              shadowRadius: 8,
              shadowOffset: { width: 0, height: 3 },
              elevation: 6,
              transform: [{ translateY: drag.translate }],
            }
          : raised
            ? { zIndex: 10 }
            : undefined
      }
    >
      {children}
    </Animated.View>
  );
}

/** A highlighted box: a group taking a project, or a workspace taking another as its child. */
function DropBox({
  top,
  height,
  left,
  badge,
  theme,
}: {
  top: number;
  height: number;
  left: number;
  badge?: string;
  theme: PluginTheme;
}) {
  return (
    <>
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          zIndex: 5,
          top,
          height,
          left,
          right: 4,
          borderRadius: 6,
          borderWidth: 1.5,
          borderColor: theme.colors.accent,
          overflow: "hidden",
        }}
      >
        <View style={{ flex: 1, backgroundColor: theme.colors.accent, opacity: 0.1 }} />
      </View>
      {badge ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            zIndex: 15,
            top: top + Math.max(2, Math.round((height - 18) / 2)),
            right: 10,
            paddingHorizontal: 6,
            paddingVertical: 1,
            borderRadius: 999,
            backgroundColor: theme.colors.accent,
          }}
        >
          <Text
            numberOfLines={1}
            style={{
              color: theme.colors.accentForeground,
              fontSize: 10,
              lineHeight: 14,
              fontWeight: "600",
            }}
          >
            {badge}
          </Text>
        </View>
      ) : null}
    </>
  );
}

/** A highlighted domain target frame with a clear floating pill badge so domain drops are unmistakable. */
function DomainDropBox({
  top,
  height,
  scrollY,
  badge,
  theme,
}: {
  top: number;
  height: number;
  scrollY: number;
  badge: string;
  theme: PluginTheme;
}) {
  const defaultBadgeTop = top + Math.min(6, Math.max(2, Math.round((height - 20) / 2)));
  const maxBadgeTop = Math.max(defaultBadgeTop, top + height - 24);
  const badgeTop = Math.min(maxBadgeTop, Math.max(defaultBadgeTop, scrollY + 6));
  return (
    <>
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          zIndex: 5,
          top,
          height,
          left: 4,
          right: 4,
          borderRadius: 8,
          borderWidth: 1.5,
          borderColor: theme.colors.accent,
          overflow: "hidden",
        }}
      >
        <View style={{ flex: 1, backgroundColor: theme.colors.accent, opacity: 0.11 }} />
      </View>
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          zIndex: 15,
          top: badgeTop,
          right: 10,
          maxWidth: 160,
          paddingHorizontal: 8,
          paddingVertical: 2,
          borderRadius: 999,
          backgroundColor: theme.colors.accent,
        }}
      >
        <Text
          numberOfLines={1}
          style={{
            color: theme.colors.accentForeground,
            fontSize: 11,
            lineHeight: 15,
            fontWeight: "600",
          }}
        >
          {badge}
        </Text>
      </View>
    </>
  );
}

/** An insertion line starting with a ring at `left`, so a workspace drop shows the level it lands at. */
function InsertionLine({ y, left, ring, theme }: { y: number; left: number; ring: boolean; theme: PluginTheme }) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        zIndex: 15,
        top: y - 3,
        left,
        right: 8,
        height: 6,
        flexDirection: "row",
        alignItems: "center",
      }}
    >
      {ring ? <View style={{ width: 6, height: 6, borderRadius: 3, borderWidth: 1.5, borderColor: theme.colors.accent }} /> : null}
      <View style={{ flex: 1, height: 2, borderRadius: 1, backgroundColor: theme.colors.accent }} />
    </View>
  );
}

/**
 * Drop indicator inside the ScrollView content: insertion line for reorders, highlighted box for a project
 * moving to another group, a workspace nesting under another, or a workspace moving to a Focus-mode domain.
 * `workspaceInset` is the content x of a workspace row's status dot at a tree depth, in the dragged workspace's project.
 */
export function DropIndicator({
  drag,
  theme,
  workspaceInset,
  nestLabel,
  detachLabel,
}: {
  drag: DragController;
  theme: PluginTheme;
  workspaceInset(item: Extract<DragItem, { kind: "workspace" }>, depth: number): number;
  nestLabel?: string;
  detachLabel?: string;
}) {
  const { dragging, target } = drag;
  if (!dragging || !target) return null;
  if (dragging.kind === "workspace" && target.kind === "domain") {
    const badge = target.willDetach && detachLabel ? `${detachLabel} → ${target.label}` : `→ ${target.label}`;
    return <DomainDropBox top={target.y} height={target.height} scrollY={drag.scrollY()} badge={badge} theme={theme} />;
  }
  if (dragging.kind === "workspace" && target.kind === "place") {
    return <InsertionLine y={target.y} left={workspaceInset(dragging, target.depth) - 3} ring theme={theme} />;
  }
  if (dragging.kind === "workspace" && target.kind === "nest") {
    return (
      <DropBox
        top={target.y}
        height={target.height}
        left={workspaceInset(dragging, target.depth) - 8}
        badge={nestLabel}
        theme={theme}
      />
    );
  }
  if (target.kind === "position") {
    const y =
      dragging.kind === "group"
        ? drag.insertionY(target.index, dragging.id)
        : dragging.kind === "subgroup"
          ? drag.subgroupInsertionY(target.index, dragging)
          : dragging.kind === "project"
            ? drag.projectInsertionY(target.index, dragging)
            : dragging.kind === "pinned"
              ? drag.pinnedInsertionY(target.index, dragging.key)
              : null;
    if (y === null) return null;
    return <InsertionLine y={y} left={8} ring={false} theme={theme} />;
  }
  if (target.kind !== "group") return null;
  const bounds = drag.dropBounds(target.groupId);
  if (!bounds) return null;
  return <DropBox top={bounds.y} height={bounds.height} left={4} theme={theme} />;
}
