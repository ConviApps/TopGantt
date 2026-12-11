import { useEffect, useRef, useState } from "react";
import type { DriveFileMetadata } from "../services/googleDrive.ts";
import type { StoredProjectRecord } from "../services/localDb.ts";

interface DriveMenuProps {
  darkMode: boolean;
  isConfigured: boolean;
  isSignedIn: boolean;
  authExpired: boolean;
  isBusy: boolean;
  folderName: string | null;
  driveFiles: DriveFileMetadata[];
  activeRecord: StoredProjectRecord | null;
  pendingCount: number;
  statusMessage: string | null;
  errorMessage: string | null;
  onConnectSync: () => void;
  onSignOut: () => void;
  onSyncActiveProject: () => Promise<void>;
  onSyncAllPending: () => Promise<void>;
  onRefreshList: () => Promise<void>;
  onLoadDriveFile: (file: DriveFileMetadata) => Promise<void>;
}

function formatDriveDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function DriveMenu({
  darkMode,
  isConfigured,
  isSignedIn,
  authExpired,
  isBusy,
  folderName,
  driveFiles,
  activeRecord,
  pendingCount,
  statusMessage,
  errorMessage,
  onConnectSync,
  onSignOut,
  onSyncActiveProject,
  onSyncAllPending,
  onRefreshList,
  onLoadDriveFile,
}: DriveMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [open]);

  const btnBase = darkMode
    ? "border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50";
  const popoverBg = darkMode
    ? "bg-slate-900 border-slate-700 text-slate-100 shadow-black/60"
    : "bg-white border-slate-200 text-slate-900 shadow-slate-900/15";
  const mutedText = darkMode ? "text-slate-400" : "text-slate-500";
  const cardBg = darkMode
    ? "border-slate-800 bg-slate-950/60"
    : "border-slate-200 bg-slate-50";

  const privacyUrl = `${import.meta.env.BASE_URL}privacy.html`;
  const termsUrl = `${import.meta.env.BASE_URL}terms.html`;

  const dotColor = authExpired
    ? "bg-amber-500"
    : isSignedIn
      ? "bg-emerald-500"
      : "bg-slate-400";

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${btnBase}`}
        title="Google Drive dedicated folder sync"
      >
        <span className={`h-2 w-2 rounded-full ${dotColor}`} />
        <span className="hidden sm:inline">Google Drive</span>
        <span className="sm:hidden">Drive</span>
      </button>

      {open && (
        <div
          className={`absolute right-0 mt-2 w-84 rounded-xl border p-4 shadow-xl z-50 space-y-3 ${popoverBg}`}
        >
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-semibold">Google Drive Sync</div>
              <div className={`text-[11px] ${mutedText}`}>
                {isSignedIn
                  ? `Connected · My Drive / ${folderName ?? "TopGantt"}`
                  : "Optional cloud backup (drive.file scope)"}
              </div>
            </div>
            {isSignedIn && (
              <button
                type="button"
                onClick={onSignOut}
                className={`text-[11px] font-medium hover:underline cursor-pointer ${mutedText}`}
              >
                Sign Out
              </button>
            )}
          </div>

          {!isConfigured ? (
            <div className={`rounded-lg border p-3 text-xs space-y-1.5 ${cardBg}`}>
              <div className="font-semibold">Setup Required</div>
              <p className={mutedText}>
                <code>VITE_GOOGLE_CLIENT_ID</code> is not configured in this
                build. TopGantt continues to work 100% offline with IndexedDB
                and local JSON exports.
              </p>
            </div>
          ) : !isSignedIn ? (
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={onConnectSync}
                className="w-full rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 transition-colors cursor-pointer"
              >
                {authExpired
                  ? "Reconnect Google Drive"
                  : "Connect Google Drive"}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onSyncActiveProject()}
                className="w-full rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60 transition-colors cursor-pointer"
              >
                {isBusy
                  ? "Syncing with Drive..."
                  : activeRecord?.driveFileId
                    ? "Sync Active Project Now"
                    : "Save Active Project to Drive"}
              </button>

              {pendingCount > 0 && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void onSyncAllPending()}
                  className={`w-full rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-60 cursor-pointer ${btnBase}`}
                >
                  Sync All Pending ({pendingCount})
                </button>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span
                    className={`text-[11px] font-semibold uppercase tracking-wider ${mutedText}`}
                  >
                    Drive Folder ({driveFiles.length})
                  </span>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onRefreshList()}
                    className="text-[11px] font-medium text-indigo-500 hover:underline disabled:opacity-50 cursor-pointer"
                  >
                    Refresh
                  </button>
                </div>

                {driveFiles.length === 0 ? (
                  <div
                    className={`rounded-lg border p-3 text-center text-[11px] ${cardBg} ${mutedText}`}
                  >
                    No TopGantt JSON files in Drive yet.
                  </div>
                ) : (
                  <div className="max-h-48 overflow-y-auto space-y-1.5 pr-0.5">
                    {driveFiles.map((file) => {
                      const isLinkedActive =
                        activeRecord?.driveFileId === file.id;
                      return (
                        <div
                          key={file.id}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 ${cardBg}`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-medium">
                                {file.name}
                              </span>
                              {isLinkedActive && (
                                <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-500">
                                  Active
                                </span>
                              )}
                            </div>
                            <div className={`text-[10px] ${mutedText}`}>
                              {formatDriveDate(file.modifiedTime)}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              void onLoadDriveFile(file);
                              setOpen(false);
                            }}
                            className={`shrink-0 rounded-md border px-2 py-1 text-[11px] font-medium cursor-pointer ${btnBase}`}
                          >
                            Load
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {statusMessage && (
            <div
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                darkMode
                  ? "border-indigo-500/30 bg-indigo-500/10 text-indigo-200"
                  : "border-indigo-200 bg-indigo-50 text-indigo-800"
              }`}
            >
              {statusMessage}
            </div>
          )}

          {errorMessage && (
            <div
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                darkMode
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
                  : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              {errorMessage}
            </div>
          )}

          <div
            className={`border-t pt-2.5 text-[10px] leading-relaxed ${
              darkMode
                ? "border-slate-800 text-slate-400"
                : "border-slate-200 text-slate-500"
            }`}
          >
            <strong>Scope note:</strong> Under <code>drive.file</code>, TopGantt
            only sees files it created. External <code>.json</code> files
            manually dropped into <code>My Drive/TopGantt</code> via Google
            Drive must be imported via TopGantt&apos;s <strong>Import</strong>{" "}
            drawer first.{" "}
            <a
              href={privacyUrl}
              target="_blank"
              rel="noreferrer"
              className="text-indigo-500 underline"
            >
              Privacy Policy
            </a>{" "}
            ·{" "}
            <a
              href={termsUrl}
              target="_blank"
              rel="noreferrer"
              className="text-indigo-500 underline"
            >
              Terms of Service
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
