const DAY_MS = 86_400_000;

/** Last activity of a workspace: when it was last prompted, or when it was created. */
export interface WorkspaceActivity {
  readonly lastPromptAt: string | null;
  readonly createdAt: string | null;
}

/** Age cutoff in epoch ms for a limit of `days`; null when the limit is off. */
export function cutoffOf(days: number, now: number): number | null {
  return days > 0 ? now - days * DAY_MS : null;
}

export interface SectionCapOptions {
  /** Most rows to show; 0 shows every row that passes the age limit. */
  readonly count: number;
  /** Age cutoff in epoch ms, or null to keep every age. */
  readonly cutoff: number | null;
  readonly activity: ReadonlyMap<string, WorkspaceActivity>;
  /** Keys that always show, even past the count and the age limit (the open and the latest workspace). */
  readonly alwaysVisible: ReadonlySet<string>;
  /** The section is revealed past its cap. */
  readonly revealed: boolean;
}

export interface CappedSection<T> {
  readonly visible: readonly T[];
  /** How many workspaces the cap hides; 0 means nothing is behind "Show more". */
  readonly hidden: number;
}

/** A workspace's last activity in epoch ms; null when neither stamp is stored or parseable. */
function activityTime(activity: WorkspaceActivity | undefined): number | null {
  const value = activity?.lastPromptAt ?? activity?.createdAt ?? null;
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

/** Hiding this few workspaces would save less room than the Show more line takes, so they show instead. */
const MIN_HIDDEN = 3;

/**
 * The rows of one section the view renders, given the count and age limits. A row is a workspace with
 * the workspaces nested under it (`keysOf` lists them all), and counts as active as its most recent one.
 * A row shows when it holds an always-visible workspace or passes the age limit, and within the count;
 * always-visible rows past the count are appended in order. A row with no readable stamp stays visible. Nothing
 * hides unless more than MIN_HIDDEN workspaces would.
 */
export function capSectionItems<T>(
  items: readonly T[],
  keysOf: (item: T) => readonly string[],
  options: SectionCapOptions,
): CappedSection<T> {
  const { count, cutoff, activity, alwaysVisible, revealed } = options;
  if (revealed || (count <= 0 && cutoff === null)) return { visible: items, hidden: 0 };
  const kept = (item: T) => keysOf(item).some((key) => alwaysVisible.has(key));
  const survivors = items.filter((item) => {
    if (cutoff === null || kept(item)) return true;
    const times = keysOf(item).flatMap((key) => {
      const time = activityTime(activity.get(key));
      return time === null ? [] : [time];
    });
    return times.length === 0 || Math.max(...times) >= cutoff;
  });
  const head = count > 0 ? survivors.slice(0, count) : survivors;
  const tail = count > 0 ? survivors.slice(count).filter(kept) : [];
  const visible = tail.length > 0 ? [...head, ...tail] : head;
  if (visible.length === items.length) return { visible: items, hidden: 0 };
  const shown = new Set(visible);
  const hidden = items.reduce((sum, item) => (shown.has(item) ? sum : sum + keysOf(item).length), 0);
  return hidden > MIN_HIDDEN ? { visible, hidden } : { visible: items, hidden: 0 };
}
