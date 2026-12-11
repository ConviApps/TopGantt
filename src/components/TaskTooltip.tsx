import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import type { LayoutBar } from "../engine/layout.ts";
import type { Member } from "../engine/types.ts";
import { getDeterministicMemberColor, getMemberInitials } from "../engine/layout.ts";

export interface HoveredBarInfo {
  bar: LayoutBar;
  groupName: string;
  members: Member[];
  clientX: number;
  clientY: number;
}

export interface TaskTooltipHandle {
  show: (info: HoveredBarInfo) => void;
  move: (clientX: number, clientY: number) => void;
  hide: () => void;
}

interface TaskTooltipProps {
  hovered?: HoveredBarInfo | null;
  darkMode: boolean;
}

export function computeTooltipPosition(
  clientX: number,
  clientY: number,
  viewportWidth: number,
  viewportHeight: number,
  tooltipWidth = 320,
  estimatedHeight = 250,
): { left: number; top: number } {
  const left = Math.min(
    Math.max(12, clientX + 14),
    Math.max(12, viewportWidth - tooltipWidth - 12),
  );
  const top =
    clientY + estimatedHeight + 18 > viewportHeight
      ? Math.max(12, clientY - estimatedHeight - 10)
      : clientY + 14;
  return { left, top };
}

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function formatPrettyDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return `${SHORT_MONTHS[m - 1]} ${d}, ${y}`;
}

function getStatusBadge(
  progress: number,
  isMilestone: boolean,
  darkMode: boolean,
): { label: string; className: string } {
  if (progress >= 100) {
    return {
      label: "Completed",
      className: darkMode
        ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
        : "bg-emerald-50 text-emerald-700 border-emerald-200",
    };
  }
  if (isMilestone) {
    return {
      label: "Milestone",
      className: darkMode
        ? "bg-amber-500/20 text-amber-300 border-amber-500/30"
        : "bg-amber-50 text-amber-700 border-amber-200",
    };
  }
  if (progress > 0) {
    return {
      label: "In Progress",
      className: darkMode
        ? "bg-indigo-500/20 text-indigo-300 border-indigo-500/30"
        : "bg-indigo-50 text-indigo-700 border-indigo-200",
    };
  }
  return {
    label: "Not Started",
    className: darkMode
      ? "bg-slate-700 text-slate-300 border-slate-600"
      : "bg-slate-100 text-slate-600 border-slate-200",
  };
}

export const TaskTooltip = forwardRef<TaskTooltipHandle, TaskTooltipProps>(
  function TaskTooltip({ hovered: controlledHovered, darkMode }, ref) {
    const [internalHovered, setInternalHovered] =
      useState<HoveredBarInfo | null>(null);
    const elRef = useRef<HTMLDivElement>(null);

    const hovered =
      controlledHovered !== undefined ? controlledHovered : internalHovered;

    useImperativeHandle(
      ref,
      () => ({
        show: (info: HoveredBarInfo) => {
          setInternalHovered((prev) =>
            prev?.bar.rowId === info.bar.rowId && prev.bar === info.bar
              ? prev
              : info,
          );
          const el = elRef.current;
          if (el && typeof window !== "undefined") {
            const pos = computeTooltipPosition(
              info.clientX,
              info.clientY,
              window.innerWidth,
              window.innerHeight,
              320,
              el.offsetHeight || 250,
            );
            el.style.left = `${pos.left}px`;
            el.style.top = `${pos.top}px`;
          }
        },
        move: (clientX: number, clientY: number) => {
          const el = elRef.current;
          if (!el || typeof window === "undefined") {
            return;
          }
          const pos = computeTooltipPosition(
            clientX,
            clientY,
            window.innerWidth,
            window.innerHeight,
            320,
            el.offsetHeight || 250,
          );
          el.style.left = `${pos.left}px`;
          el.style.top = `${pos.top}px`;
        },
        hide: () => {
          setInternalHovered(null);
        },
      }),
      [],
    );

    if (!hovered) {
      return null;
    }

    const { bar, groupName, members, clientX, clientY } = hovered;
    const isRollup = bar.kind === "rollup";
    const isMilestone = bar.kind === "milestone";
    const title = isRollup ? groupName : (bar.task?.name ?? groupName);
    const status = getStatusBadge(bar.progress, isMilestone, darkMode);

    const tooltipWidth = 320;
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
    const vh = typeof window !== "undefined" ? window.innerHeight : 800;
    const { left, top } = computeTooltipPosition(
      clientX,
      clientY,
      vw,
      vh,
      tooltipWidth,
    );

    const dateLabel =
      bar.startDate === bar.endDate
        ? formatPrettyDate(bar.startDate)
        : `${formatPrettyDate(bar.startDate)} – ${formatPrettyDate(bar.endDate)}`;

    const dayWord = bar.durationDays === 1 ? "calendar day" : "calendar days";
    const workdayWord = bar.workdayCount === 1 ? "workday" : "workdays";

    return (
      <div
        ref={elRef}
        role="tooltip"
        style={{ left, top, width: tooltipWidth }}
        className={`fixed z-50 pointer-events-none rounded-xl border p-3.5 shadow-xl transition-opacity duration-75 ${
          darkMode
            ? "bg-slate-900/95 border-slate-700 text-slate-100 shadow-black/50"
            : "bg-white/95 border-slate-200 text-slate-900 shadow-slate-900/10"
        } backdrop-blur-sm`}
      >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: bar.fillColor }}
            />
            <span
              className={`text-[11px] font-medium truncate ${
                darkMode ? "text-slate-400" : "text-slate-500"
              }`}
            >
              {isRollup ? "Group Summary" : groupName}
            </span>
          </div>
          <h4 className="mt-0.5 text-sm font-semibold leading-snug break-words">
            {title}
          </h4>
        </div>
        <span
          className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${status.className}`}
        >
          {status.label}
        </span>
      </div>

      <div
        className={`mt-2.5 space-y-1 text-xs ${
          darkMode ? "text-slate-300" : "text-slate-600"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium">{dateLabel}</span>
          {isRollup && bar.rollup && (
            <span className={darkMode ? "text-slate-400" : "text-slate-500"}>
              {bar.rollup.taskCount}{" "}
              {bar.rollup.taskCount === 1 ? "item" : "items"}
            </span>
          )}
        </div>
        <div className={darkMode ? "text-slate-400" : "text-slate-500"}>
          {bar.durationDays} {dayWord} · {bar.workdayCount} {workdayWord}
        </div>
      </div>

      <div className="mt-3">
        <div className="flex items-center justify-between text-[11px] font-medium mb-1">
          <span className={darkMode ? "text-slate-400" : "text-slate-500"}>
            Progress
          </span>
          <span>{bar.progress}%</span>
        </div>
        <div
          className={`h-1.5 w-full overflow-hidden rounded-full ${
            darkMode ? "bg-slate-800" : "bg-slate-100"
          }`}
        >
          <div
            className="h-full rounded-full transition-all"
            style={{
              width: `${bar.progress}%`,
              backgroundColor: bar.fillColor,
            }}
          />
        </div>
      </div>

      {members.length > 0 && (
        <div className="mt-3 pt-2.5 border-t border-slate-200/70 dark:border-slate-800">
          <div
            className={`text-[11px] font-medium mb-1.5 ${
              darkMode ? "text-slate-400" : "text-slate-500"
            }`}
          >
            Assignees
          </div>
          <div className="space-y-1.5">
            {members.map((member) => {
              const hasDataUrl =
                member.avatar &&
                /^data:image\/(webp|png|jpeg);base64,/i.test(member.avatar);
              const bg = getDeterministicMemberColor(member.id, member.color);
              return (
                <div key={member.id} className="flex items-center gap-2 text-xs">
                  {hasDataUrl ? (
                    <img
                      src={member.avatar!}
                      alt={member.name}
                      className="h-5 w-5 rounded-full object-cover shrink-0"
                    />
                  ) : (
                    <span
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white"
                      style={{ backgroundColor: bg }}
                    >
                      {getMemberInitials(member.name)}
                    </span>
                  )}
                  <span className="font-medium truncate">{member.name}</span>
                  {member.role && (
                    <span
                      className={`ml-auto text-[11px] truncate ${
                        darkMode ? "text-slate-400" : "text-slate-500"
                      }`}
                    >
                      {member.role}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {bar.task?.tags && bar.task.tags.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1">
          {bar.task.tags.map((tag) => (
            <span
              key={tag}
              className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                darkMode
                  ? "bg-slate-800 text-slate-300"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              #{tag}
            </span>
          ))}
        </div>
      )}

      {bar.task?.notes && (
        <p
          className={`mt-2.5 pt-2 border-t text-xs leading-relaxed ${
            darkMode
              ? "border-slate-800 text-slate-300"
              : "border-slate-100 text-slate-600"
          }`}
        >
          {bar.task.notes}
        </p>
      )}
    </div>
  );
});
