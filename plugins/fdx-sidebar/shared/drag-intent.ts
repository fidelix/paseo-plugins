/**
 * Frozen unified drag-and-drop intent contract for `fdx-sidebar`.
 *
 * A single drag controller owns every workspace drag gesture and resolves pointer coordinates
 * into one `DropIntent` value so domain drops, parent nesting, sibling reordering, and pinned
 * drops never conflict.
 */

export type DropIntent =
  | {
      readonly kind: "domain";
      /** Target domain id, or `null` for Unassigned (top of project, directly below Pinned). */
      readonly domainId: string | null;
      readonly projectKey: string;
    }
  | {
      readonly kind: "nest";
      readonly parentWorkspaceKey: string;
      readonly parentWorkspaceId: string;
      readonly parentHostId: string;
    }
  | {
      readonly kind: "between";
      /** Resolved parent workspace key at this drop depth, or `null` for a root-level drop. */
      readonly parentWorkspaceKey: string | null;
      /** Target domain id for root-level drops, or `null` for Unassigned. */
      readonly domainId: string | null;
      readonly beforeKey: string | null;
      readonly afterKey: string | null;
    }
  | {
      readonly kind: "pinned";
      readonly beforeKey: string | null;
      readonly afterKey: string | null;
    };

export interface DragTargetHit {
  readonly intent: DropIntent;
  /** Visual depth (`0 .. maxDepth - 1`) for positioning the drop indicator line or highlight. */
  readonly targetDepth: number;
  /**
   * True when committing this drop detaches the dragged workspace from its previous parent
   * (for example, dragging a nested child onto a Domain header).
   */
  readonly willDetach: boolean;
}
