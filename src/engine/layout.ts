import {
  DEFAULT_PX_PER_DAY,
  DEFAULT_WORKDAYS,
  countWorkdays,
  dateToDayIndex,
  dayIndexToDate,
  generateZoomBuckets,
  getTodayCalendarDate,
  isWeekendDay,
  type HeaderBucket,
} from "./dateMath.ts";
import type {
  DependencyType,
  Group,
  Member,
  Task,
  TopGanttProject,
  ZoomLevel,
} from "./types.ts";
import { normalizeHexColor } from "./validator.ts";

export type RowDensity = "compact" | "comfortable";

export interface GanttFilters {
  assigneeIds: string[];
  groupIds: string[];
  tags: string[];
  searchQuery: string;
}

export interface GanttToggles {
  showAvatars: boolean;
  showProgress: boolean;
  showDependencies: boolean;
  showGroupRollups: boolean;
  showWeekends: boolean;
  showTodayLine: boolean;
}

export interface GanttViewState {
  zoom: ZoomLevel;
  fitToScreen?: boolean;
  viewportWidth?: number;
  density: RowDensity;
  collapsedGroupIds: ReadonlySet<string>;
  filters: GanttFilters;
  toggles: GanttToggles;
  dateRangeOverride?: {
    startDate: string;
    endDate: string;
  };
  hideOutOfRangeTasks?: boolean;
  todayDate?: string;
}

export interface LayoutHeaderCell extends HeaderBucket {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutWeekendBand {
  startDayIndex: number;
  endDayIndex: number;
  x: number;
  width: number;
}

export interface LayoutAvatar {
  memberId: string;
  name: string;
  role?: string;
  avatarDataUrl: string | null;
  initials: string;
  bgColor: string;
  cx: number;
  cy: number;
  radius: number;
}

export interface LayoutGroupRollup {
  startDate: string;
  endDate: string;
  startDayIndex: number;
  endDayIndex: number;
  durationDays: number;
  workdayCount: number;
  progress: number; // 0..100 duration-weighted average
  taskCount: number;
}

export interface LayoutRow {
  kind: "group" | "task" | "milestone";
  id: string;
  y: number;
  height: number;
  depth: number;
  group: Group;
  task?: Task;
  isCollapsed?: boolean;
  taskCountInGroup?: number;
  visibleTaskCountInGroup?: number;
  rollup?: LayoutGroupRollup;
}

export interface LayoutBar {
  rowId: string;
  kind: "rollup" | "task" | "milestone";
  groupId: string;
  task?: Task;
  rollup?: LayoutGroupRollup;
  x: number;
  y: number;
  width: number;
  height: number;
  fillColor: string;
  progress: number;
  progressWidth: number;
  startDate: string;
  endDate: string;
  durationDays: number;
  workdayCount: number;
  labelText: string;
  labelPlacement: "right";
  labelX: number;
  labelY: number;
  avatars: LayoutAvatar[];
  overflowAvatarCount: number;
  overflowBadgeX: number | null;
  rightBoundX: number;
}

export interface LayoutDependency {
  id: string;
  fromTaskId: string;
  toTaskId: string;
  type: DependencyType;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  path: string;
}

export interface GanttLayoutModel {
  timelineStartDay: number;
  timelineEndDay: number;
  timelineStartDate: string;
  timelineEndDate: string;
  totalDays: number;
  pxPerDay: number;
  effectiveHeaderZoom: ZoomLevel;
  headerHeight: number;
  topTierHeight: number;
  bottomTierHeight: number;
  totalTimelineWidth: number;
  totalBodyHeight: number;
  rowHeight: number;
  topTierCells: LayoutHeaderCell[];
  bottomTierCells: LayoutHeaderCell[];
  weekendBands: LayoutWeekendBand[];
  todayDate: string;
  todayLineX: number | null;
  rows: LayoutRow[];
  bars: LayoutBar[];
  barByTaskId: Map<string, LayoutBar>;
  dependencies: LayoutDependency[];
}

const AVATAR_PALETTE = [
  "#4F46E5",
  "#0EA5E9",
  "#10B981",
  "#F59E0B",
  "#EC4899",
  "#8B5CF6",
  "#14B8A6",
  "#EF4444",
] as const;

const DEFAULT_GROUP_COLOR = "#4F46E5";
const SAFE_DATA_IMAGE_RE = /^data:image\/(webp|png|jpeg);base64,/i;
const RIGHT_LABEL_RESERVE_PX = 260;

/**
 * Extracts up to 2 uppercase initials from a member's full name.
 */
export function getMemberInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((p) => p.length > 0);
  if (parts.length === 0) {
    return "?";
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Returns `preferredColor` if defined, or a deterministic accessible color hashed from `memberId`.
 */
export function getDeterministicMemberColor(
  memberId: string,
  preferredColor?: string,
): string {
  if (preferredColor) {
    return normalizeHexColor(preferredColor);
  }
  let hash = 0;
  for (let i = 0; i < memberId.length; i++) {
    hash = (hash * 31 + memberId.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

function estimateTextWidthPx(text: string, fontSizePx = 12): number {
  return Math.ceil(text.length * fontSizePx * 0.56);
}

interface Point {
  x: number;
  y: number;
}

/**
 * Converts an orthogonal polyline into an SVG path string with smooth quadratic corners.
 */
export function buildRoundedOrthogonalPath(
  rawPoints: readonly Point[],
  cornerRadius = 6,
): string {
  if (rawPoints.length < 2) {
    return "";
  }

  // Collapse consecutive duplicate points and collinear middle vertices.
  const deduped: Point[] = [];
  for (const pt of rawPoints) {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.abs(prev.x - pt.x) > 0.01 || Math.abs(prev.y - pt.y) > 0.01) {
      deduped.push({ x: pt.x, y: pt.y });
    }
  }
  if (deduped.length < 2) {
    return "";
  }

  const points: Point[] = [deduped[0]];
  for (let i = 1; i < deduped.length - 1; i++) {
    const a = points[points.length - 1];
    const b = deduped[i];
    const c = deduped[i + 1];
    const sameX = Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - c.x) < 0.01;
    const sameY = Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - c.y) < 0.01;
    if (!sameX && !sameY) {
      points.push(b);
    }
  }
  points.push(deduped[deduped.length - 1]);

  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }

  const cmds: string[] = [`M ${points[0].x} ${points[0].y}`];

  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const len1 = Math.hypot(v1x, v1y);

    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len2 = Math.hypot(v2x, v2y);

    const r = Math.min(cornerRadius, len1 / 2, len2 / 2);
    if (r < 0.5) {
      cmds.push(`L ${curr.x} ${curr.y}`);
      continue;
    }

    const enterX = curr.x - (v1x / len1) * r;
    const enterY = curr.y - (v1y / len1) * r;
    const exitX = curr.x + (v2x / len2) * r;
    const exitY = curr.y + (v2y / len2) * r;

    cmds.push(`L ${enterX} ${enterY}`);
    cmds.push(`Q ${curr.x} ${curr.y} ${exitX} ${exitY}`);
  }

  const last = points[points.length - 1];
  cmds.push(`L ${last.x} ${last.y}`);
  return cmds.join(" ");
}

function buildDependencyPath(
  fromBar: LayoutBar,
  toBar: LayoutBar,
  type: DependencyType,
  rowHeight: number,
): LayoutDependency {
  const fromFinish = type === "FS" || type === "FF";
  const toStart = type === "FS" || type === "SS";

  const fromX = fromFinish ? fromBar.x + fromBar.width : fromBar.x;
  const fromY = fromBar.y + fromBar.height / 2;

  const toX = toStart ? toBar.x : toBar.x + toBar.width;
  const toY = toBar.y + toBar.height / 2;

  const stub = 12;
  const outSign = fromFinish ? 1 : -1;
  const inApproachSign = toStart ? 1 : -1; // 1 => approach from left (toX - stub -> toX)

  const xOut = fromX + outSign * stub;
  const xIn = toX - inApproachSign * stub;

  let points: Point[];

  const sameDirectionGap =
    (outSign === 1 && inApproachSign === 1 && toX >= fromX + stub * 1.5) ||
    (outSign === -1 && inApproachSign === -1 && toX <= fromX - stub * 1.5);

  if (sameDirectionGap) {
    // Clean 2-corner Z/L route directly between predecessor exit and successor entry
    const bendX =
      outSign === 1
        ? Math.min(xOut, (fromX + toX) / 2)
        : Math.max(xOut, (fromX + toX) / 2);
    points = [
      { x: fromX, y: fromY },
      { x: bendX, y: fromY },
      { x: bendX, y: toY },
      { x: toX, y: toY },
    ];
  } else {
    // Route along the inter-row gutter so arrows never slice across task bars
    const verticalStep = Math.abs(toY - fromY);
    const gutterY =
      verticalStep < 1
        ? fromY - rowHeight * 0.5
        : fromY + (toY > fromY ? rowHeight * 0.5 : -rowHeight * 0.5);

    points = [
      { x: fromX, y: fromY },
      { x: xOut, y: fromY },
      { x: xOut, y: gutterY },
      { x: xIn, y: gutterY },
      { x: xIn, y: toY },
      { x: toX, y: toY },
    ];
  }

  return {
    id: `${fromBar.rowId}->${toBar.rowId}:${type}`,
    fromTaskId: fromBar.rowId,
    toTaskId: toBar.rowId,
    type,
    fromX,
    fromY,
    toX,
    toY,
    path: buildRoundedOrthogonalPath(points, 6),
  };
}

function resolveFitZoomTier(pxPerDay: number): ZoomLevel {
  if (pxPerDay >= 24) {
    return "day";
  }
  if (pxPerDay >= 8) {
    return "week";
  }
  if (pxPerDay >= 2.5) {
    return "month";
  }
  return "quarter";
}

function buildGroupOrderedTasks(groupTasks: readonly Task[]): Array<{
  task: Task;
  depth: number;
}> {
  const byId = new Map(groupTasks.map((t) => [t.id, t]));
  const childrenByParent = new Map<string, Task[]>();
  const roots: Task[] = [];

  for (const task of groupTasks) {
    if (task.parentId && byId.has(task.parentId)) {
      const list = childrenByParent.get(task.parentId) ?? [];
      list.push(task);
      childrenByParent.set(task.parentId, list);
    } else {
      roots.push(task);
    }
  }

  const ordered: Array<{ task: Task; depth: number }> = [];
  function visit(task: Task, depth: number): void {
    ordered.push({ task, depth });
    const children = childrenByParent.get(task.id) ?? [];
    for (const child of children) {
      visit(child, depth + 1);
    }
  }

  for (const root of roots) {
    visit(root, 1);
  }
  return ordered;
}

function taskMatchesFilters(
  task: Task,
  group: Group,
  filters: GanttFilters,
  memberMap: ReadonlyMap<string, Member>,
): boolean {
  if (filters.groupIds.length > 0 && !filters.groupIds.includes(task.groupId)) {
    return false;
  }

  if (filters.assigneeIds.length > 0) {
    const taskAssignees = task.assigneeIds ?? [];
    if (!taskAssignees.some((id) => filters.assigneeIds.includes(id))) {
      return false;
    }
  }

  if (filters.tags.length > 0) {
    const taskTags = task.tags ?? [];
    if (!taskTags.some((tag) => filters.tags.includes(tag))) {
      return false;
    }
  }

  const query = filters.searchQuery.trim().toLowerCase();
  if (query.length > 0) {
    const assigneeNames = (task.assigneeIds ?? [])
      .map((id) => memberMap.get(id)?.name ?? "")
      .join(" ");
    const haystack = [
      task.name,
      task.notes ?? "",
      ...(task.tags ?? []),
      group.name,
      assigneeNames,
    ]
      .join(" ")
      .toLowerCase();
    if (!haystack.includes(query)) {
      return false;
    }
  }

  return true;
}

function hasAnyActiveFilter(filters: GanttFilters): boolean {
  return (
    filters.assigneeIds.length > 0 ||
    filters.groupIds.length > 0 ||
    filters.tags.length > 0 ||
    filters.searchQuery.trim().length > 0
  );
}

/**
 * Pure deterministic layout engine driving both the interactive split-pane viewer
 * and the vector export pipeline (SVG, PNG, Tiled PDF).
 */
export function calculateGanttLayout(
  project: TopGanttProject,
  viewState: GanttViewState,
): GanttLayoutModel {
  const workdays = project.settings?.workdays ?? DEFAULT_WORKDAYS;
  const rowHeight = viewState.density === "compact" ? 34 : 44;
  const topTierHeight = 26;
  const bottomTierHeight = 30;
  const headerHeight = topTierHeight + bottomTierHeight;

  const memberMap = new Map<string, Member>(
    (project.members ?? []).map((m) => [m.id, m]),
  );

  // 1. Compute project calendar bounds across all tasks
  const todayDate =
    viewState.todayDate ?? project.settings?.todayDate ?? getTodayCalendarDate();
  const todayDayIdx = dateToDayIndex(todayDate);

  let minTaskDay = Infinity;
  let maxTaskDay = -Infinity;

  for (const task of project.tasks) {
    const startIdx = dateToDayIndex(task.startDate);
    const endIdx =
      task.type === "milestone" || !task.endDate
        ? startIdx
        : dateToDayIndex(task.endDate);
    if (startIdx < minTaskDay) {
      minTaskDay = startIdx;
    }
    if (endIdx > maxTaskDay) {
      maxTaskDay = endIdx;
    }
  }

  if (!Number.isFinite(minTaskDay) || !Number.isFinite(maxTaskDay)) {
    minTaskDay = todayDayIdx - 7;
    maxTaskDay = todayDayIdx + 14;
  }

  let timelineStartDay: number;
  let timelineEndDay: number;
  let pxPerDay: number;
  let effectiveHeaderZoom: ZoomLevel;

  if (viewState.dateRangeOverride) {
    timelineStartDay = dateToDayIndex(viewState.dateRangeOverride.startDate);
    timelineEndDay = dateToDayIndex(viewState.dateRangeOverride.endDate);
    if (timelineEndDay < timelineStartDay) {
      timelineEndDay = timelineStartDay;
    }
  } else {
    timelineStartDay = minTaskDay - 2;
    timelineEndDay = maxTaskDay + 2;
  }

  const baseSpanDays = timelineEndDay - timelineStartDay + 1;

  if (viewState.fitToScreen && viewState.viewportWidth && viewState.viewportWidth > 0) {
    const reservePx = viewState.viewportWidth > 420 ? RIGHT_LABEL_RESERVE_PX : 120;
    const usableWidth = Math.max(120, viewState.viewportWidth - reservePx);
    const approxPxPerDay = Math.max(0.5, usableWidth / baseSpanDays);
    if (!viewState.dateRangeOverride) {
      const extraLabelDays = Math.max(1, Math.round(reservePx / approxPxPerDay));
      timelineEndDay += extraLabelDays;
    }
    const fittedTotalDays = timelineEndDay - timelineStartDay + 1;
    pxPerDay = Math.max(0.5, viewState.viewportWidth / fittedTotalDays);
    effectiveHeaderZoom = resolveFitZoomTier(pxPerDay);
  } else {
    pxPerDay = DEFAULT_PX_PER_DAY[viewState.zoom];
    effectiveHeaderZoom = viewState.zoom;
    if (!viewState.dateRangeOverride) {
      const extraLabelDays = Math.max(4, Math.ceil(RIGHT_LABEL_RESERVE_PX / pxPerDay));
      timelineEndDay += extraLabelDays;
    }
  }

  const totalDays = timelineEndDay - timelineStartDay + 1;
  const gridWidth = totalDays * pxPerDay;

  // 2. Generate two-tier header cells & weekend bands
  const rawBuckets = generateZoomBuckets(
    timelineStartDay,
    timelineEndDay,
    effectiveHeaderZoom,
    workdays,
  );

  const topTierCells: LayoutHeaderCell[] = rawBuckets.topTierCells.map((cell) => ({
    ...cell,
    x: (cell.startDayIndex - timelineStartDay) * pxPerDay,
    y: 0,
    width: cell.dayCount * pxPerDay,
    height: topTierHeight,
  }));

  const bottomTierCells: LayoutHeaderCell[] = rawBuckets.bottomTierCells.map(
    (cell) => ({
      ...cell,
      x: (cell.startDayIndex - timelineStartDay) * pxPerDay,
      y: topTierHeight,
      width: cell.dayCount * pxPerDay,
      height: bottomTierHeight,
    }),
  );

  const weekendBands: LayoutWeekendBand[] = [];
  if (viewState.toggles.showWeekends) {
    let bandStart: number | null = null;
    for (let d = timelineStartDay; d <= timelineEndDay; d++) {
      const weekend = isWeekendDay(d, workdays);
      if (weekend && bandStart === null) {
        bandStart = d;
      } else if (!weekend && bandStart !== null) {
        weekendBands.push({
          startDayIndex: bandStart,
          endDayIndex: d - 1,
          x: (bandStart - timelineStartDay) * pxPerDay,
          width: (d - bandStart) * pxPerDay,
        });
        bandStart = null;
      }
    }
    if (bandStart !== null) {
      weekendBands.push({
        startDayIndex: bandStart,
        endDayIndex: timelineEndDay,
        x: (bandStart - timelineStartDay) * pxPerDay,
        width: (timelineEndDay - bandStart + 1) * pxPerDay,
      });
    }
  }

  const todayLineX =
    viewState.toggles.showTodayLine &&
    todayDayIdx >= timelineStartDay &&
    todayDayIdx <= timelineEndDay
      ? (todayDayIdx - timelineStartDay) * pxPerDay + pxPerDay / 2
      : null;

  // 3. Build visible rows & bars
  const tasksByGroup = new Map<string, Task[]>();
  for (const task of project.tasks) {
    const list = tasksByGroup.get(task.groupId) ?? [];
    list.push(task);
    tasksByGroup.set(task.groupId, list);
  }

  const filtersActive = hasAnyActiveFilter(viewState.filters);
  const rows: LayoutRow[] = [];
  const bars: LayoutBar[] = [];
  const barByTaskId = new Map<string, LayoutBar>();

  const taskBarHeight = viewState.density === "compact" ? 20 : 26;
  const rollupBarHeight = viewState.density === "compact" ? 12 : 14;
  const milestoneSize = viewState.density === "compact" ? 14 : 16;
  const avatarSize = viewState.density === "compact" ? 18 : 22;
  const avatarRadius = avatarSize / 2;
  const avatarStep = avatarSize - 5;

  let currentY = 0;
  let maxBarRightBoundX = gridWidth;

  for (const group of project.groups) {
    const groupTasks = tasksByGroup.get(group.id) ?? [];

    // Always compute group rollup across ALL tasks in the group (even when collapsed).
    // Date span covers every task & milestone; duration-weighted progress uses only
    // leaf non-milestone tasks so parent summaries aren't double-counted with subtasks
    // and 0%-progress milestones don't dilute completed phases.
    let rollup: LayoutGroupRollup | undefined;
    if (groupTasks.length > 0) {
      const groupTaskIds = new Set(groupTasks.map((t) => t.id));
      const parentIdsWithChildren = new Set<string>();
      for (const t of groupTasks) {
        if (t.parentId && groupTaskIds.has(t.parentId)) {
          parentIdsWithChildren.add(t.parentId);
        }
      }

      let minStart = Infinity;
      let maxEnd = -Infinity;
      let leafDuration = 0;
      let leafWeightedProgressSum = 0;
      let fallbackDuration = 0;
      let fallbackWeightedProgressSum = 0;

      for (const t of groupTasks) {
        const s = dateToDayIndex(t.startDate);
        const isMilestone = t.type === "milestone";
        const e =
          isMilestone || !t.endDate ? s : dateToDayIndex(t.endDate);
        const dur = e - s + 1;
        if (s < minStart) {
          minStart = s;
        }
        if (e > maxEnd) {
          maxEnd = e;
        }

        const prog = t.progress ?? 0;
        fallbackDuration += dur;
        fallbackWeightedProgressSum += dur * prog;

        if (!isMilestone && !parentIdsWithChildren.has(t.id)) {
          leafDuration += dur;
          leafWeightedProgressSum += dur * prog;
        }
      }

      const progress =
        leafDuration > 0
          ? Math.round(leafWeightedProgressSum / leafDuration)
          : fallbackDuration > 0
            ? Math.round(fallbackWeightedProgressSum / fallbackDuration)
            : 0;

      const startDate = dayIndexToDate(minStart);
      const endDate = dayIndexToDate(maxEnd);
      rollup = {
        startDate,
        endDate,
        startDayIndex: minStart,
        endDayIndex: maxEnd,
        durationDays: maxEnd - minStart + 1,
        workdayCount: countWorkdays(startDate, endDate, workdays),
        progress,
        taskCount: groupTasks.length,
      };
    }

    const orderedTasks = buildGroupOrderedTasks(groupTasks);
    const filterMatched = filtersActive
      ? orderedTasks.filter(({ task }) =>
          taskMatchesFilters(task, group, viewState.filters, memberMap),
        )
      : orderedTasks;

    const matchingOrdered =
      viewState.dateRangeOverride && viewState.hideOutOfRangeTasks
        ? filterMatched.filter(({ task }) => {
            const s = dateToDayIndex(task.startDate);
            const e =
              task.type === "milestone" || !task.endDate
                ? s
                : dateToDayIndex(task.endDate);
            return e >= timelineStartDay && s <= timelineEndDay;
          })
        : filterMatched;

    if (
      (filtersActive ||
        (viewState.dateRangeOverride && viewState.hideOutOfRangeTasks)) &&
      matchingOrdered.length === 0
    ) {
      continue;
    }

    const isCollapsed = viewState.collapsedGroupIds.has(group.id);
    const groupColor = normalizeHexColor(group.color ?? DEFAULT_GROUP_COLOR);

    const groupRow: LayoutRow = {
      kind: "group",
      id: group.id,
      y: currentY,
      height: rowHeight,
      depth: 0,
      group,
      isCollapsed,
      taskCountInGroup: groupTasks.length,
      visibleTaskCountInGroup: matchingOrdered.length,
      rollup,
    };
    rows.push(groupRow);

    if (viewState.toggles.showGroupRollups && rollup) {
      const rx = (rollup.startDayIndex - timelineStartDay) * pxPerDay;
      const rw = Math.max(rollup.durationDays * pxPerDay, 8);
      const ry = currentY + (rowHeight - rollupBarHeight) / 2;
      const labelText = `${rollup.progress}%`;
      const labelX = rx + rw + 8;
      const rightBoundX = labelX + estimateTextWidthPx(labelText, 11) + 12;
      if (rightBoundX > maxBarRightBoundX) {
        maxBarRightBoundX = rightBoundX;
      }

      bars.push({
        rowId: group.id,
        kind: "rollup",
        groupId: group.id,
        rollup,
        x: rx,
        y: ry,
        width: rw,
        height: rollupBarHeight,
        fillColor: groupColor,
        progress: rollup.progress,
        progressWidth: (rw * rollup.progress) / 100,
        startDate: rollup.startDate,
        endDate: rollup.endDate,
        durationDays: rollup.durationDays,
        workdayCount: rollup.workdayCount,
        labelText,
        labelPlacement: "right",
        labelX,
        labelY: currentY + rowHeight / 2,
        avatars: [],
        overflowAvatarCount: 0,
        overflowBadgeX: null,
        rightBoundX,
      });
    }

    currentY += rowHeight;

    if (isCollapsed) {
      continue;
    }

    const emittedTaskIds = new Set<string>();

    for (const { task, depth } of matchingOrdered) {
      const effectiveDepth =
        task.parentId && emittedTaskIds.has(task.parentId) ? depth : 1;
      emittedTaskIds.add(task.id);

      const isMilestone = task.type === "milestone";
      const startDayIndex = dateToDayIndex(task.startDate);
      const endDate =
        isMilestone || !task.endDate ? task.startDate : task.endDate;
      const endDayIndex = dateToDayIndex(endDate);
      const durationDays = isMilestone ? 1 : endDayIndex - startDayIndex + 1;
      const workdayCount = countWorkdays(task.startDate, endDate, workdays);
      const progress = task.progress ?? 0;
      const fillColor = normalizeHexColor(task.color ?? groupColor);

      const row: LayoutRow = {
        kind: isMilestone ? "milestone" : "task",
        id: task.id,
        y: currentY,
        height: rowHeight,
        depth: effectiveDepth,
        group,
        task,
      };
      rows.push(row);

      let bx: number;
      let bw: number;
      let by: number;
      let bh: number;

      if (isMilestone) {
        const centerX =
          (startDayIndex - timelineStartDay) * pxPerDay + pxPerDay / 2;
        bx = centerX - milestoneSize / 2;
        bw = milestoneSize;
        bh = milestoneSize;
        by = currentY + (rowHeight - milestoneSize) / 2;
      } else {
        bx = (startDayIndex - timelineStartDay) * pxPerDay;
        bw = Math.max(durationDays * pxPerDay, 6);
        bh = taskBarHeight;
        by = currentY + (rowHeight - taskBarHeight) / 2;
      }

      // When cropped to a custom date range, skip emitting bars whose spans fall
      // entirely outside the window so off-screen right-side labels don't bleed in.
      if (
        viewState.dateRangeOverride &&
        (endDayIndex < timelineStartDay || startDayIndex > timelineEndDay)
      ) {
        currentY += rowHeight;
        continue;
      }

      const rightAnchorX = bx + bw + 8;
      const avatars: LayoutAvatar[] = [];
      let overflowAvatarCount = 0;
      let overflowBadgeX: number | null = null;
      let cursorX = rightAnchorX;

      if (viewState.toggles.showAvatars && task.assigneeIds?.length) {
        const uniqueAssigneeIds = Array.from(new Set(task.assigneeIds));
        const resolvedMembers = uniqueAssigneeIds
          .map((id) => memberMap.get(id))
          .filter((m): m is Member => m !== undefined);

        const visibleMembers = resolvedMembers.slice(0, 3);
        overflowAvatarCount = Math.max(0, resolvedMembers.length - 3);

        visibleMembers.forEach((member, idx) => {
          const cx = rightAnchorX + idx * avatarStep + avatarRadius;
          const cy = currentY + rowHeight / 2;
          const avatarDataUrl =
            member.avatar && SAFE_DATA_IMAGE_RE.test(member.avatar)
              ? member.avatar
              : null;

          avatars.push({
            memberId: member.id,
            name: member.name,
            role: member.role,
            avatarDataUrl,
            initials: getMemberInitials(member.name),
            bgColor: getDeterministicMemberColor(member.id, member.color),
            cx,
            cy,
            radius: avatarRadius,
          });
        });

        if (visibleMembers.length > 0) {
          cursorX =
            rightAnchorX + (visibleMembers.length - 1) * avatarStep + avatarSize;
          if (overflowAvatarCount > 0) {
            overflowBadgeX = cursorX + 3;
            cursorX += avatarSize + 3;
          }
          cursorX += 6;
        }
      }

      const labelText =
        viewState.toggles.showProgress && !isMilestone && progress > 0
          ? `${task.name} (${progress}%)`
          : task.name;
      const labelX = cursorX;
      const rightBoundX = labelX + estimateTextWidthPx(labelText, 12) + 16;
      if (rightBoundX > maxBarRightBoundX) {
        maxBarRightBoundX = rightBoundX;
      }

      const bar: LayoutBar = {
        rowId: task.id,
        kind: isMilestone ? "milestone" : "task",
        groupId: group.id,
        task,
        x: bx,
        y: by,
        width: bw,
        height: bh,
        fillColor,
        progress,
        progressWidth: isMilestone ? 0 : (bw * progress) / 100,
        startDate: task.startDate,
        endDate,
        durationDays,
        workdayCount,
        labelText,
        labelPlacement: "right",
        labelX,
        labelY: currentY + rowHeight / 2,
        avatars,
        overflowAvatarCount,
        overflowBadgeX,
        rightBoundX,
      };

      bars.push(bar);
      barByTaskId.set(task.id, bar);
      currentY += rowHeight;
    }
  }

  // 4. Compute orthogonal dependency paths ONLY where both endpoints are visible
  const dependencies: LayoutDependency[] = [];
  if (viewState.toggles.showDependencies) {
    for (const row of rows) {
      if (!row.task?.dependencies?.length) {
        continue;
      }
      const toBar = barByTaskId.get(row.task.id);
      if (!toBar) {
        continue;
      }
      for (const dep of row.task.dependencies) {
        const fromBar = barByTaskId.get(dep.targetId);
        if (!fromBar) {
          continue; // Hidden due to collapsed group or active filter
        }
        dependencies.push(
          buildDependencyPath(fromBar, toBar, dep.type ?? "FS", rowHeight),
        );
      }
    }
  }

  const totalTimelineWidth = viewState.fitToScreen
    ? Math.max(gridWidth, viewState.viewportWidth ?? gridWidth)
    : Math.max(gridWidth, maxBarRightBoundX);

  return {
    timelineStartDay,
    timelineEndDay,
    timelineStartDate: dayIndexToDate(timelineStartDay),
    timelineEndDate: dayIndexToDate(timelineEndDay),
    totalDays,
    pxPerDay,
    effectiveHeaderZoom,
    headerHeight,
    topTierHeight,
    bottomTierHeight,
    totalTimelineWidth,
    totalBodyHeight: currentY,
    rowHeight,
    topTierCells,
    bottomTierCells,
    weekendBands,
    todayDate,
    todayLineX,
    rows,
    bars,
    barByTaskId,
    dependencies,
  };
}
