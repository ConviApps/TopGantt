import { useEffect, useRef, useState } from "react";
import {
  getDeterministicMemberColor,
  getMemberInitials,
} from "../engine/layout.ts";
import type { Member, TopGanttProject } from "../engine/types.ts";
import {
  clearMemberAvatar,
  countUnmatchedAvatars,
  isEmbeddedDataUrl,
  isSupportedImageFile,
  updateMemberAvatar,
} from "../services/avatarPipeline.ts";
import { useDialogFocusTrap } from "./useDialogFocusTrap.ts";

interface TeamRosterDrawerProps {
  open: boolean;
  darkMode: boolean;
  project: TopGanttProject;
  onClose: () => void;
  onProjectUpdated: (project: TopGanttProject) => Promise<void>;
}

function getAvatarStatus(member: Member): {
  label: string;
  tone: "embedded" | "pending" | "initials";
} {
  if (isEmbeddedDataUrl(member.avatar)) {
    return { label: "Embedded (128×128)", tone: "embedded" };
  }
  if (member.avatar) {
    return { label: `Missing file: ${member.avatar}`, tone: "pending" };
  }
  return { label: "Initials fallback", tone: "initials" };
}

export function TeamRosterDrawer({
  open,
  darkMode,
  project,
  onClose,
  onProjectUpdated,
}: TeamRosterDrawerProps) {
  const drawerRef = useRef<HTMLElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [targetMemberId, setTargetMemberId] = useState<string | null>(null);
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useDialogFocusTrap(open, drawerRef);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const members = project.members ?? [];
  const unmatchedCount = countUnmatchedAvatars(project);

  const handleUploadForMember = async (memberId: string, file: File) => {
    if (!isSupportedImageFile(file)) {
      setErrorMsg(`"${file.name}" is not a supported image format.`);
      return;
    }
    setBusyMemberId(memberId);
    setErrorMsg(null);
    try {
      const updated = await updateMemberAvatar(project, memberId, file);
      await onProjectUpdated(updated);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to process image file.",
      );
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleClearForMember = async (memberId: string) => {
    setBusyMemberId(memberId);
    setErrorMsg(null);
    try {
      const updated = clearMemberAvatar(project, memberId);
      await onProjectUpdated(updated);
    } finally {
      setBusyMemberId(null);
    }
  };

  const panelBg = darkMode
    ? "bg-slate-900 border-slate-800 text-slate-100"
    : "bg-white border-slate-200 text-slate-900";
  const mutedText = darkMode ? "text-slate-400" : "text-slate-500";
  const cardBg = darkMode
    ? "border-slate-800 bg-slate-950/60"
    : "border-slate-200 bg-slate-50/70";
  const btnSecondary = darkMode
    ? "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100";

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-black/40 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <aside
        ref={drawerRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Team Roster Drawer"
        className={`relative z-10 flex h-full w-full max-w-md flex-col border-l shadow-2xl ${panelBg}`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file && targetMemberId) {
              void handleUploadForMember(targetMemberId, file);
            }
            e.target.value = "";
          }}
        />

        <div
          className={`flex items-center justify-between border-b px-5 py-4 ${
            darkMode ? "border-slate-800" : "border-slate-200"
          }`}
        >
          <div>
            <h2 className="text-base font-semibold">Team Roster</h2>
            <p className={`text-xs ${mutedText}`}>
              {members.length}{" "}
              {members.length === 1 ? "member" : "members"} ·{" "}
              {unmatchedCount === 0
                ? "All avatars embedded"
                : `${unmatchedCount} using initials / unmatched`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close team roster drawer"
            className={`rounded-lg p-1.5 transition-colors cursor-pointer ${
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

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {errorMsg && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                darkMode
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
                  : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              {errorMsg}
            </div>
          )}

          {members.length === 0 ? (
            <div className={`rounded-xl border p-6 text-center text-xs ${cardBg} ${mutedText}`}>
              No team members are defined in this project JSON.
            </div>
          ) : (
            members.map((member) => {
              const status = getAvatarStatus(member);
              const embedded = isEmbeddedDataUrl(member.avatar);
              const bg = getDeterministicMemberColor(member.id, member.color);
              const isBusy = busyMemberId === member.id;

              const badgeClass =
                status.tone === "embedded"
                  ? darkMode
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                    : "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : status.tone === "pending"
                    ? darkMode
                      ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                      : "bg-amber-50 text-amber-700 border-amber-200"
                    : darkMode
                      ? "bg-slate-800 text-slate-300 border-slate-700"
                      : "bg-slate-100 text-slate-600 border-slate-200";

              return (
                <div
                  key={member.id}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const file = e.dataTransfer.files?.[0];
                    if (file) {
                      void handleUploadForMember(member.id, file);
                    }
                  }}
                  className={`flex items-center gap-3.5 rounded-xl border p-3.5 transition-colors ${cardBg}`}
                >
                  {/* Avatar Preview */}
                  {embedded ? (
                    <img
                      src={member.avatar!}
                      alt={member.name}
                      className="h-11 w-11 shrink-0 rounded-full object-cover ring-2 ring-indigo-500/20"
                    />
                  ) : (
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
                      style={{ backgroundColor: bg }}
                    >
                      {getMemberInitials(member.name)}
                    </div>
                  )}

                  {/* Member Metadata */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold">
                        {member.name}
                      </span>
                      <span
                        className={`text-[10px] font-mono ${mutedText}`}
                      >
                        {member.id}
                      </span>
                    </div>
                    {member.role && (
                      <div className={`truncate text-xs ${mutedText}`}>
                        {member.role}
                      </div>
                    )}
                    <div className="mt-1.5">
                      <span
                        className={`inline-block max-w-full truncate rounded-full border px-2 py-0.5 text-[10px] font-medium ${badgeClass}`}
                      >
                        {status.label}
                      </span>
                    </div>
                  </div>

                  {/* Upload / Clear Actions */}
                  <div className="flex shrink-0 flex-col gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setTargetMemberId(member.id);
                        fileInputRef.current?.click();
                      }}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${btnSecondary}`}
                    >
                      {isBusy ? "Saving..." : embedded ? "Replace" : "Upload"}
                    </button>
                    {member.avatar && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleClearForMember(member.id)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                          darkMode
                            ? "border-slate-800 text-slate-400 hover:text-rose-300 hover:border-rose-500/40"
                            : "border-slate-200 text-slate-500 hover:text-rose-600 hover:border-rose-200"
                        }`}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div
          className={`border-t px-5 py-3 text-[11px] ${
            darkMode
              ? "border-slate-800 text-slate-400 bg-slate-950/40"
              : "border-slate-200 text-slate-500 bg-slate-50"
          }`}
        >
          Uploaded photos are center-cropped to 128×128 WebP Data URLs and stored
          directly inside your local project JSON for offline &amp; export portability.
        </div>
      </aside>
    </div>
  );
}
