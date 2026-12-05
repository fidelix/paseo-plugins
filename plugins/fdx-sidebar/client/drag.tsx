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
  View,
  type ViewStyle,
} from "react-native";
import { MAX_HIERARCHY_DEPTH_DEFAULT, type MaxHierarchyDepth } from "../shared/forest";
import { type DropTarget, type Span, type TreeRow, workspaceDropTarget } from "./drop-target";
import { suppressInfoCards, swallowNextClick, watchMouseDrag } from "./web";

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
 * workspace (reorder), or a workspace within its project (reorder, or nest under another workspace).
 * A project's or workspace's `groupId` is the group or subgroup the project sits in directly.
 */
export type DragItem =
  | { kind: "group"; id: string }
  | { kind: "subgroup"; id: string; parentId: string }
  | { kind: "project"; key: string; groupId: string | null }
  | { kind: "pinned"; key: string }
  | { kind: "workspace"; key: string; projectKey: string; groupId: string | null };

/** A workspace block's offset inside its parent workspace's block, or inside its project block at the top level. */
interface RowSpan extends Span {
  parent: string | null;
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
    case "nest":
      return `nest:${target.parentKey}`;
    case "place":
      return `place:${target.parentKey}:${target.beforeKey}:${target.depth}`;
  }
};
const sameTarget = (a: DropTarget | null, b: DropTarget | null) =>
  a === b || (a !== null && b !== null && targetKey(a) === targetKey(b));

/**
 * Drag state for the sidebar list. Positions come from `onLayout` (content coordinates of the ScrollView),
 * so the pointer is tracked as start position + drag distance + scroll since start.
 */
export function useDragController({
  groupIds,
  subgroupIds,
  parentOf,
  pinnedKeys,
  projectKeys,
  workspaceRows,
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
  /** Maximum allowed hierarchy depth (default 3, configurable to 4). */
  maxDepth?: MaxHierarchyDepth;
  onDrop(item: DragItem, target: DropTarget): void;
}) {
  const scrollRef = useRef<ScrollView>(null);
  const translate = useRef(new Animated.Value(0)).current;
  const [dragging, setDragging] = useState<DragItem | null>(null);
  const [armed, setArmed] = useState(false);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const live = useRef({ groupIds, subgroupIds, parentOf, pinnedKeys, projectKeys, workspaceRows, maxDepth, onDrop });
  live.current = { groupIds, subgroupIds, parentOf, pinnedKeys, projectKeys, workspaceRows, maxDepth, onDrop };
  const session = useRef<Session | null>(null);
  const armedRef = useRef(false);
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
    /** Handle (heading) height per item key. */
    headers: new Map<string, number>(),
    ungrouped: { y: 0, height: 0 } as Span,
    /** Pinned section, in content coordinates, and its rows container offset inside it. */
    pinnedSection: 0,
    pinnedList: 0,
    /** Pinned row offset inside the rows container. */
    pinned: new Map<string, Span>(),
    /** Workspace block offsets: inside the parent workspace's block, or the project block at the top level. */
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

  return useMemo(() => {
    /** Applies a layout event and, on web, keeps the node for `remeasure`. */
    const track = (key: string, event: LayoutChangeEvent, apply: (y: number, height: number) => void) => {
      const { y, height } = event.nativeEvent.layout;
      apply(y, height);
      const node = (event.nativeEvent as unknown as { target?: unknown }).target;
      if (IS_WEB && isDomNode(node)) nodes.set(key, { node, apply });
    };

    /** Web: measures every tracked element against its parent node, as react-native-web's `onLayout` does. */
    const remeasure = () => {
      if (!IS_WEB) return;
      for (const [key, { node, apply }] of nodes) {
        const parent = node.parentElement;
        if (!node.isConnected || !parent) {
          nodes.delete(key);
          continue;
        }
        apply(node.getBoundingClientRect().top - parent.getBoundingClientRect().top, node.offsetHeight);
      }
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

    /**
     * Ungrouped drop zone. When no ungrouped project is rendered, the bottom of the last group is
     * still a valid place to drop a project to ungroup it; a small band there keeps that target
     * reachable instead of leaving a gap where no drop is detected at all.
     */
    const ungroupedBounds = (): Span | null => {
      if (layout.ungrouped.height > 0) return layout.ungrouped;
      const ids = live.current.groupIds;
      const last = ids.length > 0 ? layout.groups.get(ids[ids.length - 1]) : null;
      return last ? { y: last.y + last.height, height: 64 } : null;
    };

    /** A workspace block's top in content coordinates, through its parent blocks. */
    const rowTop = (key: string, projectKey: string, groupId: string | null): number => {
      let top = 0;
      let cursor: string | null = key;
      for (let hops = 0; cursor !== null && hops < 64; hops++) {
        const span = layout.rows.get(cursor);
        if (!span) break;
        top += span.y;
        cursor = span.parent;
      }
      return projectTop(projectKey, groupId) + top;
    };

    const itemTop = (item: DragItem): number => {
      if (item.kind === "group") return layout.groups.get(item.id)?.y ?? 0;
      if (item.kind === "subgroup") return subgroupTop(item.id, item.parentId);
      if (item.kind === "pinned") return layout.pinnedSection + layout.pinnedList + (layout.pinned.get(item.key)?.y ?? 0);
      if (item.kind === "workspace") return rowTop(item.key, item.projectKey, item.groupId);
      return projectTop(item.key, item.groupId);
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
      const projectSpan = layout.projects.get(item.projectKey);
      const top = projectTop(item.projectKey, item.groupId);
      if (projectSpan && (pointer < top || pointer > top + projectSpan.height + 24)) return null;
      const rowAt = (key: string): Span | null => {
        const height = layout.headers.get(itemKey({ ...item, key }));
        return height === undefined ? null : { y: rowTop(key, item.projectKey, item.groupId), height };
      };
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
          const span = layout.pinned.get(key);
          return span ? layout.pinnedSection + layout.pinnedList + span.y + span.height / 2 < pointer : false;
        }).length;
        return index === keys.indexOf(item.key) ? null : { kind: "position", index };
      }
      if (item.kind === "subgroup") {
        // Only among the parent's subgroups: moving to another group stays in the menu.
        const keys = live.current.subgroupIds(item.parentId);
        const index = keys.filter((id) => {
          if (id === item.id) return false;
          const span = layout.subgroups.get(id);
          return span ? subgroupTop(id, item.parentId) + span.height / 2 < pointer : false;
        }).length;
        return index === keys.indexOf(item.id) ? null : { kind: "position", index };
      }
      const ids = live.current.groupIds;
      if (item.kind === "group") {
        const others = ids.filter((id) => id !== item.id);
        const index = others.filter((id) => {
          const span = layout.groups.get(id);
          return span ? span.y + span.height / 2 < pointer : false;
        }).length;
        return index === ids.indexOf(item.id) ? null : { kind: "position", index };
      }
      // Nearest zone wins. Keying only on "pointer inside a group span" leaves dead gaps between
      // groups, above the first group, and in the ungrouped area, where a drop silently does nothing.
      const zones: { id: string | null; span: Span }[] = [];
      for (const id of ids) {
        const span = layout.groups.get(id);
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
          const span = layout.subgroups.get(id);
          const top = subgroupTop(id, parentId);
          if (span && pointer >= top && pointer < top + span.height) destination = id;
        }
      }
      if (destination === item.groupId) {
        // Within its own group (or ungrouped): reorder among the sibling projects.
        const keys = live.current.projectKeys(item.groupId);
        const index = keys.filter((key) => {
          if (key === item.key) return false;
          const span = layout.projects.get(key);
          return span ? projectTop(key, item.groupId) + span.height / 2 < pointer : false;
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
      session.current = {
        item,
        startScroll: layout.scrollY,
        startPointer: itemTop(item) + stuck + grab,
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
    };

    const end = (commit: boolean) => {
      const s = session.current;
      armedRef.current = false;
      setArmed(false);
      if (!s) return;
      clearInterval(s.timer);
      session.current = null;
      suppressInfoCards(false);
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
        if (before) return (layout.groups.get(before)?.y ?? 0) + 6;
        const last = layout.groups.get(others[others.length - 1] ?? "");
        return last ? last.y + last.height : null;
      },
      /** Top of the insertion line for a subgroup drop among its parent's subgroups, in content coordinates. */
      subgroupInsertionY(index: number, item: Extract<DragItem, { kind: "subgroup" }>): number | null {
        const others = live.current.subgroupIds(item.parentId).filter((id) => id !== item.id);
        const before = others[index];
        if (before !== undefined && layout.subgroups.has(before)) return subgroupTop(before, item.parentId);
        const last = others[others.length - 1];
        const span = last === undefined ? undefined : layout.subgroups.get(last);
        return span && last !== undefined ? subgroupTop(last, item.parentId) + span.height : null;
      },
      /** Top of the insertion line for a pinned workspace drop, in content coordinates. */
      pinnedInsertionY(index: number, draggedKey: string): number | null {
        const others = live.current.pinnedKeys.filter((key) => key !== draggedKey);
        const before = layout.pinned.get(others[index] ?? "");
        if (before) return layout.pinnedSection + layout.pinnedList + before.y;
        const last = layout.pinned.get(others[others.length - 1] ?? "");
        return last ? layout.pinnedSection + layout.pinnedList + last.y + last.height : null;
      },
      /** Top of the insertion line for a project drop within its group (or ungrouped), in content coordinates. */
      projectInsertionY(index: number, item: Extract<DragItem, { kind: "project" }>): number | null {
        const others = live.current.projectKeys(item.groupId).filter((key) => key !== item.key);
        const before = others[index];
        if (before !== undefined && layout.projects.has(before)) return projectTop(before, item.groupId);
        const last = others[others.length - 1];
        const span = last === undefined ? undefined : layout.projects.get(last);
        return span && last !== undefined ? projectTop(last, item.groupId) + span.height : null;
      },
      /** Bounds to highlight for a project drop, in content coordinates. */
      dropBounds(groupId: string | null): Span | null {
        if (groupId === null) return ungroupedBounds();
        const parentId = live.current.parentOf(groupId);
        if (!parentId) return layout.groups.get(groupId) ?? null;
        const span = layout.subgroups.get(groupId);
        return span ? { y: subgroupTop(groupId, parentId), height: span.height } : null;
      },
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
      /** A workspace block's layout; `parent` is the workspace whose block holds it, null at the top level. */
      onWorkspaceLayout: (key: string, parent: string | null) => (event: LayoutChangeEvent) =>
        track(`row:${key}`, event, (y, height) => layout.rows.set(key, { y, height, parent })),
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
  }, [armed, dragging, target, layout, nodes, translate]);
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
              opacity: 0.9,
              borderRadius: 6,
              backgroundColor: theme.colors.surface1,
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
function DropBox({ top, height, left, theme }: { top: number; height: number; left: number; theme: PluginTheme }) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top,
        height,
        left,
        right: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.accent,
        overflow: "hidden",
      }}
    >
      <View style={{ flex: 1, backgroundColor: theme.colors.accent, opacity: 0.1 }} />
    </View>
  );
}

/** An insertion line starting with a ring at `left`, so a workspace drop shows the level it lands at. */
function InsertionLine({ y, left, ring, theme }: { y: number; left: number; ring: boolean; theme: PluginTheme }) {
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: y - 3, left, right: 8, height: 6, flexDirection: "row", alignItems: "center" }}>
      {ring ? <View style={{ width: 6, height: 6, borderRadius: 3, borderWidth: 1.5, borderColor: theme.colors.accent }} /> : null}
      <View style={{ flex: 1, height: 2, borderRadius: 1, backgroundColor: theme.colors.accent }} />
    </View>
  );
}

/**
 * Drop indicator inside the ScrollView content: insertion line for reorders, highlight for a project moving to
 * another group or a workspace nesting under another. `workspaceInset` is the content x of a workspace row's status
 * dot at a tree depth, in the dragged workspace's project.
 */
export function DropIndicator({
  drag,
  theme,
  workspaceInset,
}: {
  drag: DragController;
  theme: PluginTheme;
  workspaceInset(item: Extract<DragItem, { kind: "workspace" }>, depth: number): number;
}) {
  const { dragging, target } = drag;
  if (!dragging || !target) return null;
  if (dragging.kind === "workspace" && target.kind === "place") {
    return <InsertionLine y={target.y} left={workspaceInset(dragging, target.depth) - 3} ring theme={theme} />;
  }
  if (dragging.kind === "workspace" && target.kind === "nest") {
    return <DropBox top={target.y} height={target.height} left={workspaceInset(dragging, target.depth) - 8} theme={theme} />;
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
