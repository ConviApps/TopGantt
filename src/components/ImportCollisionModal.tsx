import { useEffect, useRef } from "react";
import type { TopGanttProject } from "../engine/types.ts";
import type { StoredProjectRecord } from "../services/localDb.ts";
import { useDialogFocusTrap } from "./useDialogFocusTrap.ts";

interface ImportCollisionModalProps {
  open: boolean;
  darkMode: boolean;
  sourceLabel: string;
  incomingProject: TopGanttProject | null;
  existingRecord: StoredProjectRecord | null;
  isBusy?: boolean;
  onKeepBoth: () => Promise<void>;
  onReplace: () => Promise<void>;
  onCancel: () => void;
}

function formatIso(iso: string | null | undefined): string {
  if (!iso) {
    return "Unknown";
  }
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

export function ImportCollisionModal({
  open,
  darkMode,
  sourceLabel,
  incomingProject,
  existingRecord,
  isBusy = false,
  onKeepBoth,
  onReplace,
  onCancel,
}: ImportCollisionModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, dialogRef);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isBusy) {
        onCancel();
      }
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [open, isBusy, onCancel]);

  if (!open || !incomingProject || !existingRecord) {
    return null;
  }

  const modalBg = darkMode
    ? "bg-slate-900 border-slate-800 text-slate-100"
    : "bg-white border-slate-200 text-slate-900";
  const cardBg = darkMode
    ? "border-slate-800 bg-slate-950/60"
    : "border-slate-200 bg-slate-50";
  const mutedText = darkMode ? "text-slate-400" : "text-slate-500";
  const btnSecondary = darkMode
    ? "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50";

  return (
    <div className="no-print fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
        onClick={() => !isBusy && onCancel()}
      />

      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Project ID Already Exists"
        className={`relative z-10 w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden ${modalBg}`}
      >
        <div
          className={`flex items-center justify-between border-b px-5 py-4 ${
            darkMode ? "border-slate-800" : "border-slate-200"
          }`}
        >
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-amber-500/15 text-amber-500 text-sm font-bold">
              !
            </span>
            <div>
              <h2 className="text-sm font-semibold">
                Project ID Already Exists
              </h2>
              <p className={`text-xs ${mutedText}`}>
                {sourceLabel} uses ID{" "}
                <span className="font-mono">{incomingProject.project.id}</span>,
                which matches an existing saved project.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            aria-label="Cancel import"
            className={`rounded-lg p-1.5 cursor-pointer ${
              darkMode
                ? "hover:bg-slate-800 text-slate-400"
                : "hover:bg-slate-100 text-slate-500"
            }`}
          >
            <svg
              viewBox="0 0 16 16"
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
            >
              <path d="M4 4l8 8M12 4l-8 8" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className={`rounded-xl border p-3.5 ${cardBg}`}>
              <div className="font-semibold mb-1">Existing Saved Project</div>
              <div className="font-medium truncate">{existingRecord.title}</div>
              <div className={`mt-1 ${mutedText}`}>
                Tasks: {existingRecord.data.tasks.length} · Groups:{" "}
                {existingRecord.data.groups.length}
              </div>
              <div className={`mt-1 ${mutedText}`}>
                Updated: {formatIso(existingRecord.updatedAt)}
              </div>
              {existingRecord.driveFileId && (
                <div className="mt-1 text-[11px] text-amber-500">
                  Linked to Google Drive ({existingRecord.syncStatus})
                </div>
              )}
            </div>

            <div className={`rounded-xl border p-3.5 ${cardBg}`}>
              <div className="font-semibold mb-1">Incoming ({sourceLabel})</div>
              <div className="font-medium truncate">
                {incomingProject.project.title}
              </div>
              <div className={`mt-1 ${mutedText}`}>
                Tasks: {incomingProject.tasks.length} · Groups:{" "}
                {incomingProject.groups.length}
              </div>
              <div className={`mt-1 font-mono text-[10px] truncate ${mutedText}`}>
                ID: {incomingProject.project.id}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onKeepBoth()}
              className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-left text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
            >
              <div>1. Keep Both (Save as New Copy) — Recommended</div>
              <div className="mt-0.5 text-[11px] font-normal text-indigo-100">
                Assigns a new unique ID to the incoming project so your existing
                project stays untouched.
              </div>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onReplace()}
              className={`w-full rounded-xl border px-4 py-2.5 text-left text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer ${btnSecondary}`}
            >
              <div>2. Replace Existing Project</div>
              <div className={`mt-0.5 text-[11px] font-normal ${mutedText}`}>
                Overwrites the saved local copy with the incoming project
                {existingRecord.driveFileId
                  ? " (previous Drive link will be cleared unless loaded from Drive)"
                  : ""}
                .
              </div>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={onCancel}
              className={`w-full rounded-xl border px-4 py-2 text-center text-xs font-medium transition-colors disabled:opacity-60 cursor-pointer ${btnSecondary}`}
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
