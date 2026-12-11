import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GanttLayoutModel, LayoutBar } from "../engine/layout.ts";
import type { Member, TopGanttProject } from "../engine/types.ts";
import { normalizeHexColor } from "../engine/validator.ts";
import { TaskTooltip, type TaskTooltipHandle } from "./TaskTooltip.tsx";

export function computeHorizontalScrollbarHeight(
  offsetHeight: number,
  clientHeight: number,
): number {
  return Math.max(0, Math.round(offsetHeight - clientHeight));
}

function withHexAlpha(color: string, alphaHex: string): string {
  return `${normalizeHexColor(color)}${alphaHex}`;
}

interface GanttViewerProps {
  project: TopGanttProject;
  layout: GanttLayoutModel;
  darkMode: boolean;
  showProgress: boolean;
  leftPaneWidth: number;
  onLeftPaneWidthChange: (width: number) => void;
  onToggleGroupCollapse: (groupId: string) => void;
  onTimelineViewportWidthChange: (width: number) => void;
}

const MIN_LEFT_PANE_WIDTH = 200;
const MAX_LEFT_PANE_WIDTH = 520;

export function GanttViewer({
  project,
  layout,
  darkMode,
  showProgress,
  leftPaneWidth,
  onLeftPaneWidthChange,
  onToggleGroupCollapse,
  onTimelineViewportWidthChange,
}: GanttViewerProps) {
  const leftBodyRef = useRef<HTMLDivElement>(null);
  const rightHeaderRef = useRef<HTMLDivElement>(null);
  const rightBodyRef = useRef<HTMLDivElement>(null);
  const scrollSyncLock = useRef<"left" | "right" | null>(null);

  const tooltipRef = useRef<TaskTooltipHandle>(null);
  const [isDraggingSplitter, setIsDraggingSplitter] = useState(false);
  const [rightScrollbarHeight, setRightScrollbarHeight] = useState(0);

  const memberMap = useMemo(
    () => new Map<string, Member>((project.members ?? []).map((m) => [m.id, m])),
    [project.members],
  );
  const groupNameMap = useMemo(
    () => new Map<string, string>(project.groups.map((g) => [g.id, g.name])),
    [project.groups],
  );

  // Measure available right-pane viewport width & horizontal scrollbar height
  useEffect(() => {
    const el = rightBodyRef.current;
    if (!el) {
      return;
    }

    const reportMetrics = () => {
      onTimelineViewportWidthChange(el.clientWidth);
      setRightScrollbarHeight(
        computeHorizontalScrollbarHeight(el.offsetHeight, el.clientHeight),
      );
    };
    reportMetrics();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", reportMetrics);
      return () => window.removeEventListener("resize", reportMetrics);
    }

    const observer = new ResizeObserver(() => {
      reportMetrics();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [
    onTimelineViewportWidthChange,
    layout.totalTimelineWidth,
    layout.totalBodyHeight,
  ]);

  // Synchronized vertical scroll between left task tree and right timeline
  const handleLeftScroll = useCallback(() => {
    if (scrollSyncLock.current === "right") {
      scrollSyncLock.current = null;
      return;
    }
    const leftEl = leftBodyRef.current;
    const rightEl = rightBodyRef.current;
    if (!leftEl || !rightEl) {
      return;
    }
    if (Math.abs(rightEl.scrollTop - leftEl.scrollTop) > 0.5) {
      scrollSyncLock.current = "left";
      rightEl.scrollTop = leftEl.scrollTop;
    }
  }, []);

  const handleRightScroll = useCallback(() => {
    const rightEl = rightBodyRef.current;
    const leftEl = leftBodyRef.current;
    const headerEl = rightHeaderRef.current;
    if (!rightEl) {
      return;
    }

    if (headerEl && Math.abs(headerEl.scrollLeft - rightEl.scrollLeft) > 0.5) {
      headerEl.scrollLeft = rightEl.scrollLeft;
    }

    if (scrollSyncLock.current === "left") {
      scrollSyncLock.current = null;
      return;
    }
    if (leftEl && Math.abs(leftEl.scrollTop - rightEl.scrollTop) > 0.5) {
      scrollSyncLock.current = "right";
      leftEl.scrollTop = rightEl.scrollTop;
    }
  }, []);

  // Draggable vertical splitter supporting mouse/touch pointer events + keyboard arrows
  const handleSplitterPointerDown = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = leftPaneWidth;
      setIsDraggingSplitter(true);

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const delta = moveEvent.clientX - startX;
        const clamped = Math.min(
          MAX_LEFT_PANE_WIDTH,
          Math.max(MIN_LEFT_PANE_WIDTH, startWidth + delta),
        );
        onLeftPaneWidthChange(clamped);
      };

      const handlePointerUp = () => {
        setIsDraggingSplitter(false);
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerUp);
        window.removeEventListener("pointercancel", handlePointerUp);
      };

      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerUp);
      window.addEventListener("pointercancel", handlePointerUp);
    },
    [leftPaneWidth, onLeftPaneWidthChange],
  );

  const handleSplitterKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const step = e.shiftKey ? 32 : 16;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        onLeftPaneWidthChange(
          Math.max(MIN_LEFT_PANE_WIDTH, leftPaneWidth - step),
        );
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        onLeftPaneWidthChange(
          Math.min(MAX_LEFT_PANE_WIDTH, leftPaneWidth + step),
        );
      } else if (e.key === "Home") {
        e.preventDefault();
        onLeftPaneWidthChange(MIN_LEFT_PANE_WIDTH);
      } else if (e.key === "End") {
        e.preventDefault();
        onLeftPaneWidthChange(MAX_LEFT_PANE_WIDTH);
      }
    },
    [leftPaneWidth, onLeftPaneWidthChange],
  );

  const openBarTooltip = useCallback(
    (bar: LayoutBar, clientX: number, clientY: number) => {
      const groupName = groupNameMap.get(bar.groupId) ?? "Group";
      const members = (bar.task?.assigneeIds ?? [])
        .map((id) => memberMap.get(id))
        .filter((m): m is Member => m !== undefined);

      tooltipRef.current?.show({
        bar,
        groupName,
        members,
        clientX,
        clientY,
      });
    },
    [groupNameMap, memberMap],
  );

  const openBarTooltipFromFocus = useCallback(
    (bar: LayoutBar, target: HTMLElement) => {
      const rect = target.getBoundingClientRect();
      openBarTooltip(bar, rect.left + rect.width / 2, rect.bottom);
    },
    [openBarTooltip],
  );

  const moveBarTooltip = useCallback((clientX: number, clientY: number) => {
    tooltipRef.current?.move(clientX, clientY);
  }, []);

  const closeBarTooltip = useCallback(() => {
    tooltipRef.current?.hide();
  }, []);

  const borderColor = darkMode ? "border-slate-800" : "border-slate-200";
  const headerBg = darkMode ? "bg-slate-900" : "bg-slate-50";
  const surfaceBg = darkMode ? "bg-slate-950" : "bg-white";
  const groupRowBg = darkMode ? "bg-slate-900/65" : "bg-slate-50/90";
  const mutedText = darkMode ? "text-slate-400" : "text-slate-500";

  return (
    <div
      className={`print-scroll-reset relative flex flex-1 min-h-0 overflow-hidden select-none ${surfaceBg} ${
        darkMode ? "text-slate-100" : "text-slate-900"
      }`}
    >
      {/* Left Pane: Task Tree */}
      <div
        style={{ width: leftPaneWidth }}
        className={`flex shrink-0 flex-col border-r ${borderColor} ${surfaceBg}`}
      >
        {/* Left Header */}
        <div
          style={{ height: layout.headerHeight }}
          className={`flex shrink-0 items-end justify-between border-b px-3.5 pb-2.5 text-xs font-semibold uppercase tracking-wider ${borderColor} ${headerBg} ${mutedText}`}
        >
          <span>Task / Group</span>
          <span className="text-[11px] font-medium normal-case tracking-normal">
            {layout.rows.filter((r) => r.kind !== "group").length} visible
          </span>
        </div>

        {/* Left Body (Synchronized Vertical Scroll) */}
        <div
          ref={leftBodyRef}
          onScroll={handleLeftScroll}
          className="print-scroll-reset flex-1 overflow-y-auto overflow-x-hidden no-scrollbar"
        >
          {layout.rows.length === 0 ? (
            <div className={`p-6 text-center text-xs ${mutedText}`}>
              No tasks match current filters.
            </div>
          ) : (
            <div style={{ height: layout.totalBodyHeight }} className="relative">
              {layout.rows.map((row) => {
                if (row.kind === "group") {
                  const groupColor = row.group.color ?? "#4F46E5";
                  const countLabel =
                    row.visibleTaskCountInGroup !== undefined &&
                    row.taskCountInGroup !== undefined &&
                    row.visibleTaskCountInGroup !== row.taskCountInGroup
                      ? `${row.visibleTaskCountInGroup}/${row.taskCountInGroup}`
                      : `${row.taskCountInGroup ?? 0}`;

                  return (
                    <div
                      key={row.id}
                      style={{ height: row.height }}
                      onClick={() => onToggleGroupCollapse(row.group.id)}
                      className={`group flex cursor-pointer items-center gap-2 border-b px-2.5 transition-colors ${borderColor} ${groupRowBg} ${
                        darkMode
                          ? "hover:bg-slate-800/80"
                          : "hover:bg-slate-100/80"
                      }`}
                    >
                      <span
                        className="h-4 w-1 shrink-0 rounded-full"
                        style={{ backgroundColor: groupColor }}
                      />
                      <button
                        type="button"
                        aria-label={
                          row.isCollapsed
                            ? `Expand ${row.group.name}`
                            : `Collapse ${row.group.name}`
                        }
                        aria-expanded={!row.isCollapsed}
                        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded transition-transform ${mutedText}`}
                      >
                        <svg
                          viewBox="0 0 16 16"
                          className={`h-3.5 w-3.5 transition-transform duration-150 ${
                            row.isCollapsed ? "-rotate-90" : "rotate-0"
                          }`}
                          fill="currentColor"
                        >
                          <path
                            fillRule="evenodd"
                            d="M4.22 6.22a.75.75 0 0 1 1.06 0L8 8.94l2.72-2.72a.75.75 0 1 1 1.06 1.06l-3.25 3.25a.75.75 0 0 1-1.06 0L4.22 7.28a.75.75 0 0 1 0-1.06Z"
                            clipRule="evenodd"
                          />
                        </svg>
                      </button>
                      <span className="flex-1 truncate text-xs font-semibold">
                        {row.group.name}
                      </span>
                      <span
                        className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                          darkMode
                            ? "bg-slate-800 text-slate-300"
                            : "bg-slate-200/70 text-slate-600"
                        }`}
                      >
                        {countLabel}
                      </span>
                    </div>
                  );
                }

                const task = row.task!;
                const isMilestone = row.kind === "milestone";
                const progress = task.progress ?? 0;
                const indentPx = Math.max(0, row.depth - 1) * 18;
                const accentColor =
                  task.color ?? row.group.color ?? "#4F46E5";

                return (
                  <div
                    key={row.id}
                    style={{
                      height: row.height,
                      paddingLeft: 14 + indentPx,
                    }}
                    className={`relative flex items-center gap-2 border-b pr-3 text-xs transition-colors ${borderColor} ${
                      darkMode
                        ? "hover:bg-slate-900/80"
                        : "hover:bg-slate-50"
                    }`}
                  >
                    {/* Tree connector line for nested subtasks */}
                    {row.depth >= 2 && (
                      <span
                        aria-hidden="true"
                        style={{ left: 14 + indentPx - 11 }}
                        className={`absolute top-0 bottom-1/2 w-2.5 border-l border-b rounded-bl-sm ${
                          darkMode ? "border-slate-700" : "border-slate-300"
                        }`}
                      />
                    )}

                    {isMilestone ? (
                      <span
                        className="inline-block h-2.5 w-2.5 shrink-0 rotate-45 rounded-[2px]"
                        style={{ backgroundColor: accentColor }}
                      />
                    ) : (
                      <span
                        className="inline-block h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: accentColor }}
                      />
                    )}

                    <span
                      title={task.name}
                      className={`flex-1 truncate ${
                        row.depth >= 2
                          ? darkMode
                            ? "text-slate-300"
                            : "text-slate-700"
                          : "font-medium"
                      }`}
                    >
                      {task.name}
                    </span>

                    {showProgress && !isMilestone && (
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
                          progress >= 100
                            ? darkMode
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "bg-emerald-50 text-emerald-700"
                            : darkMode
                              ? "bg-slate-800 text-slate-400"
                              : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {progress}%
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {rightScrollbarHeight > 0 && (
            <div
              aria-hidden="true"
              style={{ height: rightScrollbarHeight }}
              className="shrink-0"
            />
          )}
        </div>
      </div>

      {/* Draggable & Keyboard-Accessible Vertical Splitter */}
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="Resize task list panel"
        aria-valuemin={MIN_LEFT_PANE_WIDTH}
        aria-valuemax={MAX_LEFT_PANE_WIDTH}
        aria-valuenow={leftPaneWidth}
        onPointerDown={handleSplitterPointerDown}
        onKeyDown={handleSplitterKeyDown}
        className={`relative z-20 w-1.5 shrink-0 cursor-col-resize touch-none transition-colors focus:outline-none focus:bg-indigo-500 ${
          isDraggingSplitter
            ? "bg-indigo-500"
            : darkMode
              ? "bg-slate-900 hover:bg-indigo-500/70"
              : "bg-slate-100 hover:bg-indigo-400/70"
        }`}
      />

      {/* Right Pane: Timeline Header + Scrollable Grid & SVG Overlay */}
      <div className="print-scroll-reset flex flex-1 min-w-0 flex-col overflow-hidden">
        {/* Sticky Two-Tier Calendar Header */}
        <div
          ref={rightHeaderRef}
          style={{ height: layout.headerHeight }}
          className={`shrink-0 overflow-hidden border-b ${borderColor} ${headerBg}`}
        >
          <div
            style={{
              width: layout.totalTimelineWidth,
              height: layout.headerHeight,
            }}
            className="relative"
          >
            {/* Top Tier */}
            {layout.topTierCells.map((cell) => (
              <div
                key={cell.key}
                style={{
                  left: cell.x,
                  top: cell.y,
                  width: cell.width,
                  height: cell.height,
                }}
                className={`absolute flex items-center border-b border-r px-2 text-[11px] font-semibold tracking-tight truncate ${borderColor} ${
                  darkMode ? "text-slate-200" : "text-slate-700"
                }`}
              >
                <span className="truncate">{cell.label}</span>
              </div>
            ))}

            {/* Bottom Tier */}
            {layout.bottomTierCells.map((cell) => (
              <div
                key={cell.key}
                style={{
                  left: cell.x,
                  top: cell.y,
                  width: cell.width,
                  height: cell.height,
                }}
                className={`absolute flex items-center justify-center gap-1 border-r px-1 text-[11px] truncate ${borderColor} ${
                  cell.isWeekend
                    ? darkMode
                      ? "bg-slate-800/50 text-slate-500"
                      : "bg-slate-100/90 text-slate-400"
                    : darkMode
                      ? "text-slate-400"
                      : "text-slate-600"
                }`}
              >
                <span className="font-medium truncate">{cell.label}</span>
                {cell.subLabel && cell.width >= 26 && (
                  <span
                    className={`text-[10px] ${
                      darkMode ? "text-slate-500" : "text-slate-400"
                    }`}
                  >
                    {cell.subLabel}
                  </span>
                )}
              </div>
            ))}

            {/* Today Pill at Header Bottom */}
            {layout.todayLineX !== null && (
              <div
                style={{ left: layout.todayLineX }}
                className="absolute bottom-0.5 -translate-x-1/2 z-10 pointer-events-none"
              >
                <span className="inline-block rounded-full bg-rose-500 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white shadow-sm">
                  Today
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Scrollable Timeline Body */}
        <div
          ref={rightBodyRef}
          onScroll={handleRightScroll}
          className="print-scroll-reset flex-1 overflow-auto relative"
        >
          <div
            style={{
              width: layout.totalTimelineWidth,
              height: Math.max(layout.totalBodyHeight, 1),
            }}
            className="relative"
          >
            {/* Weekend Shading Bands */}
            {layout.weekendBands.map((band) => (
              <div
                key={`${band.startDayIndex}-${band.endDayIndex}`}
                style={{
                  left: band.x,
                  width: band.width,
                  height: layout.totalBodyHeight,
                }}
                className={`absolute top-0 pointer-events-none ${
                  darkMode ? "bg-slate-900/55" : "bg-slate-100/70"
                }`}
              />
            ))}

            {/* Vertical Column Gridlines */}
            {layout.bottomTierCells.map((cell) => (
              <div
                key={`grid-${cell.key}`}
                style={{
                  left: cell.x,
                  width: cell.width,
                  height: layout.totalBodyHeight,
                }}
                className={`absolute top-0 border-r pointer-events-none ${
                  darkMode ? "border-slate-800/70" : "border-slate-200/70"
                }`}
              />
            ))}

            {/* Horizontal Row Stripes & Dividers */}
            {layout.rows.map((row) => (
              <div
                key={`row-bg-${row.id}`}
                style={{
                  top: row.y,
                  height: row.height,
                  width: layout.totalTimelineWidth,
                }}
                className={`absolute left-0 border-b pointer-events-none ${borderColor} ${
                  row.kind === "group"
                    ? darkMode
                      ? "bg-slate-900/35"
                      : "bg-slate-50/75"
                    : ""
                }`}
              />
            ))}

            {/* Today Vertical Line */}
            {layout.todayLineX !== null && (
              <div
                style={{
                  left: layout.todayLineX,
                  height: layout.totalBodyHeight,
                }}
                className="absolute top-0 w-[1.5px] bg-rose-500/85 pointer-events-none z-10"
              />
            )}

            {/* Synchronized SVG Overlay for Orthogonal Dependency Paths */}
            {layout.dependencies.length > 0 && (
              <svg
                width={layout.totalTimelineWidth}
                height={layout.totalBodyHeight}
                className="absolute inset-0 pointer-events-none z-10 overflow-visible"
              >
                <defs>
                  <marker
                    id="topgantt-arrow"
                    viewBox="0 0 10 10"
                    refX="8.5"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path
                      d="M 1 1.5 L 8.5 5 L 1 8.5 z"
                      fill={darkMode ? "#94A3B8" : "#64748B"}
                    />
                  </marker>
                </defs>
                {layout.dependencies.map((dep) => (
                  <path
                    key={dep.id}
                    d={dep.path}
                    fill="none"
                    stroke={darkMode ? "#64748B" : "#94A3B8"}
                    strokeWidth={1.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    markerEnd="url(#topgantt-arrow)"
                  />
                ))}
              </svg>
            )}

            {/* Bars, Group Rollups, Milestones, Avatars & Right-Side Labels */}
            {layout.bars.map((bar) => {
              if (bar.kind === "rollup") {
                return (
                  <div key={`bar-${bar.rowId}`}>
                    <div
                      tabIndex={0}
                      aria-label={`Group summary: ${bar.progress}%`}
                      style={{
                        left: bar.x,
                        top: bar.y,
                        width: bar.width,
                        height: bar.height,
                      }}
                      onMouseEnter={(e) =>
                        openBarTooltip(bar, e.clientX, e.clientY)
                      }
                      onMouseMove={(e) =>
                        moveBarTooltip(e.clientX, e.clientY)
                      }
                      onMouseLeave={closeBarTooltip}
                      onFocus={(e) =>
                        openBarTooltipFromFocus(bar, e.currentTarget)
                      }
                      onBlur={closeBarTooltip}
                      className="absolute z-20 cursor-pointer group focus:outline-none focus:ring-2 focus:ring-indigo-400 rounded-full"
                    >
                      {/* Rollup Track */}
                      <div
                        className="h-full w-full rounded-full overflow-hidden relative"
                        style={{
                          backgroundColor: withHexAlpha(bar.fillColor, "33"),
                          border: `1px solid ${withHexAlpha(bar.fillColor, "66")}`,
                        }}
                      >
                        {showProgress && (
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${bar.progress}%`,
                              backgroundColor: bar.fillColor,
                            }}
                          />
                        )}
                      </div>
                      {/* Subtle TeamGantt Rollup Bracket End-Ticks */}
                      <span
                        className="absolute -bottom-1 left-0 h-1.5 w-1 rounded-b-sm"
                        style={{ backgroundColor: bar.fillColor }}
                      />
                      <span
                        className="absolute -bottom-1 right-0 h-1.5 w-1 rounded-b-sm"
                        style={{ backgroundColor: bar.fillColor }}
                      />
                    </div>

                    <span
                      style={{
                        left: bar.labelX,
                        top: bar.labelY,
                      }}
                      className={`absolute -translate-y-1/2 z-20 pointer-events-none whitespace-nowrap text-[11px] font-semibold tabular-nums ${
                        darkMode ? "text-slate-400" : "text-slate-500"
                      }`}
                    >
                      {bar.labelText}
                    </span>
                  </div>
                );
              }

              const isMilestone = bar.kind === "milestone";

              return (
                <div key={`bar-${bar.rowId}`}>
                  {/* Task Bar or Milestone Diamond */}
                  {isMilestone ? (
                    <div
                      tabIndex={0}
                      aria-label={`Milestone: ${bar.task?.name ?? bar.labelText} (${bar.startDate})`}
                      style={{
                        left: bar.x,
                        top: bar.y,
                        width: bar.width,
                        height: bar.height,
                        backgroundColor: bar.fillColor,
                      }}
                      onMouseEnter={(e) =>
                        openBarTooltip(bar, e.clientX, e.clientY)
                      }
                      onMouseMove={(e) =>
                        moveBarTooltip(e.clientX, e.clientY)
                      }
                      onMouseLeave={closeBarTooltip}
                      onFocus={(e) =>
                        openBarTooltipFromFocus(bar, e.currentTarget)
                      }
                      onBlur={closeBarTooltip}
                      className={`absolute z-20 cursor-pointer rotate-45 rounded-[3px] shadow-sm transition-transform hover:scale-110 focus:scale-110 focus:outline-none ring-2 ${
                        darkMode ? "ring-slate-950" : "ring-white"
                      }`}
                    />
                  ) : (
                    <div
                      tabIndex={0}
                      aria-label={`Task: ${bar.task?.name ?? bar.labelText} (${bar.startDate} to ${bar.endDate}, ${bar.progress}%)`}
                      style={{
                        left: bar.x,
                        top: bar.y,
                        width: bar.width,
                        height: bar.height,
                        backgroundColor: showProgress
                          ? withHexAlpha(bar.fillColor, "CC")
                          : normalizeHexColor(bar.fillColor),
                      }}
                      onMouseEnter={(e) =>
                        openBarTooltip(bar, e.clientX, e.clientY)
                      }
                      onMouseMove={(e) =>
                        moveBarTooltip(e.clientX, e.clientY)
                      }
                      onMouseLeave={closeBarTooltip}
                      onFocus={(e) =>
                        openBarTooltipFromFocus(bar, e.currentTarget)
                      }
                      onBlur={closeBarTooltip}
                      className="absolute z-20 cursor-pointer overflow-hidden rounded-[6px] shadow-sm transition-shadow hover:ring-2 hover:ring-indigo-400/80 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                    >
                      {showProgress && bar.progressWidth > 0 && (
                        <div
                          style={{
                            width: bar.progressWidth,
                            backgroundColor: bar.fillColor,
                          }}
                          className="h-full relative"
                        >
                          <div className="absolute inset-0 bg-black/15" />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Stacked Circular Avatars (Right of Bar) */}
                  {bar.avatars.map((avatar, idx) => {
                    const size = avatar.radius * 2;
                    return (
                      <div
                        key={avatar.memberId}
                        title={`${avatar.name}${avatar.role ? ` — ${avatar.role}` : ""}`}
                        style={{
                          left: avatar.cx - avatar.radius,
                          top: avatar.cy - avatar.radius,
                          width: size,
                          height: size,
                          zIndex: 25 + idx,
                          backgroundColor: avatar.bgColor,
                        }}
                        className={`absolute rounded-full flex items-center justify-center text-[9px] font-bold text-white ring-2 pointer-events-none overflow-hidden ${
                          darkMode ? "ring-slate-950" : "ring-white"
                        }`}
                      >
                        {avatar.avatarDataUrl ? (
                          <img
                            src={avatar.avatarDataUrl}
                            alt={avatar.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <span>{avatar.initials}</span>
                        )}
                      </div>
                    );
                  })}

                  {/* +N Overflow Avatar Badge */}
                  {bar.overflowAvatarCount > 0 &&
                    bar.overflowBadgeX !== null && (
                      <div
                        style={{
                          left: bar.overflowBadgeX,
                          top: bar.labelY,
                          width: bar.avatars[0]?.radius
                            ? bar.avatars[0].radius * 2
                            : 20,
                          height: bar.avatars[0]?.radius
                            ? bar.avatars[0].radius * 2
                            : 20,
                          zIndex: 29,
                        }}
                        className={`absolute -translate-y-1/2 rounded-full flex items-center justify-center text-[9px] font-semibold ring-2 pointer-events-none ${
                          darkMode
                            ? "bg-slate-800 text-slate-200 ring-slate-950"
                            : "bg-slate-200 text-slate-700 ring-white"
                        }`}
                      >
                        +{bar.overflowAvatarCount}
                      </div>
                    )}

                  {/* Smart Right-Side Label (Never Clips on 1-Day Tasks) */}
                  <span
                    style={{
                      left: bar.labelX,
                      top: bar.labelY,
                    }}
                    className={`absolute -translate-y-1/2 z-20 pointer-events-none whitespace-nowrap text-xs font-medium ${
                      darkMode ? "text-slate-200" : "text-slate-700"
                    }`}
                  >
                    {bar.labelText}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Hover Tooltip Popover (imperatively positioned — zero chart re-renders on hover/move) */}
      <TaskTooltip ref={tooltipRef} darkMode={darkMode} />
    </div>
  );
}
