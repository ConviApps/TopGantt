import { useEffect, useRef } from "react";
import type { DriveFileMetadata } from "../services/googleDrive.ts";
import type { StoredProjectRecord } from "../services/localDb.ts";
import { useDialogFocusTrap } from "./useDialogFocusTrap.ts";

interface ConflictModalProps {
  open: boolean;
  darkMode: boolean;
  localRecord: StoredProjectRecord | null;
  remoteFile: DriveFileMetadata | null;
  isBusy: boolean;
  onClose: () => void;
  onOverwriteCloud: () => Promise<void>;
  onPullCloud: () => Promise<void>;
  onSaveConflictCopy: () => Promise<void>;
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

export function ConflictModal({
  open,
  darkMode,
  localRecord,
  remoteFile,
  isBusy,
  onClose,
  onOverwriteCloud,
  onPullCloud,
  onSaveConflictCopy,
}: ConflictModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, dialogRef);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isBusy) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [open, isBusy, onClose]);

  if (!open || !localRecord || !remoteFile) {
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
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
        onClick={() => !isBusy && onClose()}
      />

      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Google Drive Sync Conflict"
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
                Google Drive Sync Conflict
              </h2>
              <p className={`text-xs ${mutedText}`}>
                {remoteFile.name} was modified on another device.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Close conflict modal"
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
              <div className="font-semibold mb-1">Local Browser Copy</div>
              <div className={mutedText}>
                Modified: {formatIso(localRecord.updatedAt)}
              </div>
              <div className={`mt-1 ${mutedText}`}>
                Tasks: {localRecord.data.tasks.length}
              </div>
              <div className={`mt-1 font-mono text-[10px] truncate ${mutedText}`}>
                Last synced MD5: {localRecord.driveMd5Checksum ?? "none"}
              </div>
            </div>

            <div className={`rounded-xl border p-3.5 ${cardBg}`}>
              <div className="font-semibold mb-1">Google Drive Copy</div>
              <div className={mutedText}>
                Modified: {formatIso(remoteFile.modifiedTime)}
              </div>
              <div className={`mt-1 ${mutedText}`}>
                File: {remoteFile.name}
              </div>
              <div className={`mt-1 font-mono text-[10px] truncate ${mutedText}`}>
                Remote MD5: {remoteFile.md5Checksum ?? "unavailable"}
              </div>
            </div>
          </div>

          <p className={`text-xs ${mutedText}`}>
            Choose how to resolve this conflict without losing data:
          </p>

          <div className="space-y-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onOverwriteCloud()}
              className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-left text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
            >
              <div>1. Overwrite Cloud</div>
              <div className="mt-0.5 text-[11px] font-normal text-indigo-100">
                Push your local version and replace the file in Google Drive.
              </div>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onPullCloud()}
              className={`w-full rounded-xl border px-4 py-2.5 text-left text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer ${btnSecondary}`}
            >
              <div>2. Pull Cloud Version</div>
              <div className={`mt-0.5 text-[11px] font-normal ${mutedText}`}>
                Discard unpushed local changes and load the Google Drive copy.
              </div>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onSaveConflictCopy()}
              className={`w-full rounded-xl border px-4 py-2.5 text-left text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer ${btnSecondary}`}
            >
              <div>3. Save as Conflict Copy</div>
              <div className={`mt-0.5 text-[11px] font-normal ${mutedText}`}>
                Upload your local version as a separate timestamped file in
                My Drive/TopGantt/.
              </div>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
