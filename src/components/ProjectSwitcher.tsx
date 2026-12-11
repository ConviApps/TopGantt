import { useEffect, useRef, useState } from "react";
import type { TopGanttProject } from "../engine/types.ts";
import {
  downloadProjectJson,
  type StoredProjectRecord,
  type SyncStatus,
} from "../services/localDb.ts";
import {
  encodeProjectShareUrl,
  type ShareUrlEncodeResult,
} from "../services/shareUrl.ts";

export interface CopyShareLinkResult {
  status: "copied" | "too_long" | "clipboard_unavailable";
  message: string;
  url: string;
}

export async function copyProjectShareLink(
  project: TopGanttProject,
  baseUrl?: string,
  clipboard: Pick<Clipboard, "writeText"> | undefined = typeof navigator !==
  "undefined"
    ? navigator.clipboard
    : undefined,
  encoder: (
    proj: TopGanttProject,
    opts: { baseUrl?: string; stripAvatars?: boolean },
  ) => Promise<ShareUrlEncodeResult> = encodeProjectShareUrl,
): Promise<CopyShareLinkResult> {
  const hasEmbeddedMedia =
    Boolean(project.project.logo?.startsWith("data:")) ||
    Boolean(project.members?.some((m) => m.avatar?.startsWith("data:")));

  const res = await encoder(project, {
    baseUrl,
    stripAvatars: true,
  });

  if (res.exceedsRecommendedLength) {
    return {
      status: "too_long",
      url: res.url,
      message: `Share URL (${res.urlLength.toLocaleString()} chars) exceeds the 32,000-char safe browser limit. Use Download JSON instead.`,
    };
  }

  if (!clipboard?.writeText) {
    return {
      status: "clipboard_unavailable",
      url: res.url,
      message:
        "Clipboard access is unavailable in this browser context. Use Download JSON instead.",
    };
  }

  try {
    await clipboard.writeText(res.url);
    return {
      status: "copied",
      url: res.url,
      message: hasEmbeddedMedia
        ? "Link copied! (Avatars/logo omitted to keep URL compact.)"
        : "Share link copied to clipboard!",
    };
  } catch {
    return {
      status: "clipboard_unavailable",
      url: res.url,
      message:
        "Clipboard write was blocked by the browser. Use Download JSON instead.",
    };
  }
}

interface ProjectSwitcherProps {
  projects: StoredProjectRecord[];
  activeRecord: StoredProjectRecord | null;
  activeProject: TopGanttProject;
  darkMode: boolean;
  onSelectProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => Promise<void>;
}

const SYNC_BADGE_MAP: Record<
  SyncStatus,
  { label: string; lightClass: string; darkClass: string }
> = {
  local: {
    label: "Local Only",
    lightClass: "bg-slate-100 text-slate-600 border-slate-200",
    darkClass: "bg-slate-800 text-slate-300 border-slate-700",
  },
  pending: {
    label: "Pending",
    lightClass: "bg-amber-50 text-amber-700 border-amber-200",
    darkClass: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  },
  synced: {
    label: "Synced",
    lightClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    darkClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  },
  conflict: {
    label: "Conflict",
    lightClass: "bg-rose-50 text-rose-700 border-rose-200",
    darkClass: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  },
};

function formatTimestamp(iso: string): string {
  try {
    const date = new Date(iso);
    return date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function ProjectSwitcher({
  projects,
  activeRecord,
  activeProject,
  darkMode,
  onSelectProject,
  onDeleteProject,
}: ProjectSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [linkFeedback, setLinkFeedback] = useState<{
    kind: "success" | "warn";
    message: string;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setConfirmDeleteId(null);
      setLinkFeedback(null);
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

  const activeStatus: SyncStatus = activeRecord?.syncStatus ?? "local";
  const badge = SYNC_BADGE_MAP[activeStatus];
  const mutedText = darkMode ? "text-slate-400" : "text-slate-500";

  return (
    <div ref={containerRef} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className={`flex items-center gap-2 rounded-lg px-2 py-1 text-left transition-colors cursor-pointer max-w-full ${
          darkMode ? "hover:bg-slate-800" : "hover:bg-slate-100"
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-sm font-semibold tracking-tight max-w-[210px] sm:max-w-[280px]">
              {activeProject.project.title}
            </h1>
            <span
              title={
                activeStatus === "local"
                  ? "Local Only — Export JSON or Connect Google Drive to back up"
                  : undefined
              }
              className={`hidden sm:inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium shrink-0 ${
                darkMode ? badge.darkClass : badge.lightClass
              }`}
            >
              {badge.label}
            </span>
          </div>
          {activeProject.project.subtitle && (
            <p className={`truncate text-[11px] max-w-[260px] ${mutedText}`}>
              {activeProject.project.subtitle}
            </p>
          )}
        </div>

        <svg
          viewBox="0 0 16 16"
          className={`h-3.5 w-3.5 shrink-0 transition-transform ${
            open ? "rotate-180" : ""
          } ${mutedText}`}
          fill="currentColor"
        >
          <path
            fillRule="evenodd"
            d="M4.22 6.22a.75.75 0 0 1 1.06 0L8 8.94l2.72-2.72a.75.75 0 1 1 1.06 1.06l-3.25 3.25a.75.75 0 0 1-1.06 0L4.22 7.28a.75.75 0 0 1 0-1.06Z"
            clipRule="evenodd"
          />
        </svg>
      </button>

      {open && (
        <div
          className={`absolute left-0 mt-2 w-80 rounded-xl border p-2.5 shadow-xl z-50 ${
            darkMode
              ? "bg-slate-900 border-slate-700 text-slate-100 shadow-black/60"
              : "bg-white border-slate-200 text-slate-900 shadow-slate-900/15"
          }`}
        >
          <div className="flex items-center justify-between px-2 py-1 mb-1.5">
            <span className={`text-[11px] font-semibold uppercase tracking-wider ${mutedText}`}>
              Saved Projects ({projects.length})
            </span>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    const baseUrl =
                      typeof window !== "undefined"
                        ? `${window.location.origin}${window.location.pathname}`
                        : undefined;
                    const outcome = await copyProjectShareLink(
                      activeProject,
                      baseUrl,
                    );
                    setLinkFeedback({
                      kind: outcome.status === "copied" ? "success" : "warn",
                      message: outcome.message,
                    });
                    setTimeout(() => setLinkFeedback(null), 4000);
                  })();
                }}
                className="text-[11px] font-medium text-indigo-500 hover:underline cursor-pointer"
                title="Copy compact #data= share URL for this project (omits embedded avatars)"
              >
                {linkFeedback?.kind === "success" ? "Copied!" : "Copy Link"}
              </button>
              <button
                type="button"
                onClick={() => {
                  downloadProjectJson(activeProject);
                  setOpen(false);
                }}
                className="text-[11px] font-medium text-indigo-500 hover:underline cursor-pointer"
              >
                Download JSON
              </button>
            </div>
          </div>

          {linkFeedback && (
            <div
              role="status"
              className={`mx-1 mb-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                linkFeedback.kind === "warn"
                  ? darkMode
                    ? "border-amber-500/30 bg-amber-500/15 text-amber-200"
                    : "border-amber-200 bg-amber-50 text-amber-900"
                  : darkMode
                    ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-200"
                    : "border-emerald-200 bg-emerald-50 text-emerald-900"
              }`}
            >
              {linkFeedback.message}
            </div>
          )}

          <div className="max-h-64 overflow-y-auto space-y-1">
            {projects.map((rec) => {
              const isActive = rec.id === activeProject.project.id;
              const recBadge = SYNC_BADGE_MAP[rec.syncStatus];
              return (
                <div
                  key={rec.id}
                  className={`group flex items-center gap-2 rounded-lg border px-2.5 py-2 transition-colors ${
                    isActive
                      ? darkMode
                        ? "border-indigo-500/50 bg-indigo-500/15"
                        : "border-indigo-200 bg-indigo-50/70"
                      : darkMode
                        ? "border-transparent hover:bg-slate-800"
                        : "border-transparent hover:bg-slate-50"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectProject(rec.id);
                      setOpen(false);
                    }}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold">
                        {rec.title}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[10px]">
                      <span
                        className={`rounded-full border px-1.5 py-0.25 font-medium ${
                          darkMode ? recBadge.darkClass : recBadge.lightClass
                        }`}
                      >
                        {recBadge.label}
                      </span>
                      <span className={mutedText}>
                        {formatTimestamp(rec.updatedAt)}
                      </span>
                    </div>
                  </button>

                  {projects.length > 1 &&
                    (confirmDeleteId === rec.id ? (
                      <div
                        className="flex items-center gap-1 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          aria-label={`Confirm delete ${rec.title}`}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            void onDeleteProject(rec.id);
                          }}
                          className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-700 cursor-pointer"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          aria-label={`Cancel delete ${rec.title}`}
                          onClick={() => setConfirmDeleteId(null)}
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium cursor-pointer ${
                            darkMode
                              ? "bg-slate-800 text-slate-300 hover:bg-slate-700"
                              : "bg-slate-200 text-slate-700 hover:bg-slate-300"
                          }`}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Delete ${rec.title}`}
                        title={`Delete ${rec.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteId(rec.id);
                        }}
                        className={`rounded p-1 opacity-70 hover:opacity-100 transition-colors cursor-pointer ${
                          darkMode
                            ? "text-slate-400 hover:bg-slate-700 hover:text-rose-300"
                            : "text-slate-400 hover:bg-slate-200 hover:text-rose-600"
                        }`}
                      >
                        <svg
                          viewBox="0 0 16 16"
                          className="h-3.5 w-3.5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                        >
                          <path
                            d="M3 4.5h10M6.5 4.5V3h3v1.5M5 4.5l.5 8.5h5l.5-8.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                    ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
