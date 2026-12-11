import { useEffect, useRef, useState } from "react";
import sampleProjectRaw from "../../fixtures/sample-project.json";
import sampleTemplateRaw from "../../fixtures/sample-project-template.json";
import type { TopGanttProject } from "../engine/types.ts";
import {
  validateProject,
  validateProjectJson,
  type ValidationIssue,
} from "../engine/validator.ts";
import {
  applyBatchAvatarFiles,
  isSupportedImageFile,
} from "../services/avatarPipeline.ts";
import { useDialogFocusTrap } from "./useDialogFocusTrap.ts";

interface ImportDrawerProps {
  open: boolean;
  darkMode: boolean;
  activeProject: TopGanttProject;
  onClose: () => void;
  onProjectImported: (project: TopGanttProject) => Promise<"saved" | "collision">;
  onAvatarsUpdated: (project: TopGanttProject) => Promise<void>;
}

interface ImportFeedback {
  kind: "success" | "error";
  title: string;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  details?: string;
}

function downloadTemplateJson(): void {
  const json = JSON.stringify(sampleTemplateRaw, null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "sample-project-template.json";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ImportDrawer({
  open,
  darkMode,
  activeProject,
  onClose,
  onProjectImported,
  onAvatarsUpdated,
}: ImportDrawerProps) {
  const drawerRef = useRef<HTMLElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [feedback, setFeedback] = useState<ImportFeedback | null>(null);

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

  const processFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) {
      return;
    }

    setIsProcessing(true);
    setFeedback(null);

    try {
      const jsonFiles = files.filter((f) =>
        f.name.toLowerCase().endsWith(".json"),
      );
      const imageFiles = files.filter((f) => isSupportedImageFile(f));

      if (jsonFiles.length > 1) {
        setFeedback({
          kind: "error",
          title: "Multiple JSON files selected",
          errors: [
            {
              path: "(root)",
              message:
                "Please drop only one .json project file at a time (alongside any number of image files).",
            },
          ],
          warnings: [],
        });
        return;
      }

      if (jsonFiles.length === 0 && imageFiles.length === 0) {
        setFeedback({
          kind: "error",
          title: "Unsupported file types",
          errors: [
            {
              path: "(root)",
              message:
                "Drop a TopGantt .json project file and/or profile images (.png, .jpg, .webp, .gif).",
            },
          ],
          warnings: [],
        });
        return;
      }

      // If only images were dropped, batch-match them against the currently open project
      if (jsonFiles.length === 0) {
        const batch = await applyBatchAvatarFiles(activeProject, imageFiles);
        await onAvatarsUpdated(batch.project);
        const failedWarnings: ValidationIssue[] = batch.failedFiles.map((f) => ({
          path: `image(${f.filename})`,
          message: `Skipped unreadable image: ${f.reason}`,
        }));
        setFeedback({
          kind: "success",
          title: "Avatars matched to active project",
          errors: [],
          warnings: failedWarnings,
          details: `Matched ${batch.matchedMemberIds.length} of ${
            batch.project.members?.length ?? 0
          } member avatars (${batch.unmatchedMemberIds.length} remaining).`,
        });
        return;
      }

      const rawText = await jsonFiles[0].text();
      const result = validateProjectJson(rawText);

      if (!result.valid || !result.data) {
        setFeedback({
          kind: "error",
          title: `Validation failed (${result.errors.length} ${
            result.errors.length === 1 ? "error" : "errors"
          })`,
          errors: result.errors,
          warnings: result.warnings,
        });
        return;
      }

      const batch = await applyBatchAvatarFiles(result.data, imageFiles);
      const importOutcome = await onProjectImported(batch.project);

      const failedWarnings: ValidationIssue[] = batch.failedFiles.map((f) => ({
        path: `image(${f.filename})`,
        message: `Skipped unreadable image: ${f.reason}`,
      }));
      const allWarnings = [...result.warnings, ...failedWarnings];

      if (importOutcome === "collision") {
        setFeedback({
          kind: "success",
          title: `Project ID "${batch.project.project.id}" already exists`,
          errors: [],
          warnings: allWarnings,
          details:
            "Choose Keep Both, Replace Existing, or Cancel in the confirmation dialog.",
        });
        return;
      }

      const memberCount = batch.project.members?.length ?? 0;
      const avatarSummary =
        memberCount > 0
          ? ` Avatars ready: ${batch.matchedMemberIds.length}/${memberCount}.`
          : "";

      setFeedback({
        kind: "success",
        title: `Imported "${batch.project.project.title}"`,
        errors: [],
        warnings: allWarnings,
        details: `${batch.project.tasks.length} tasks across ${batch.project.groups.length} groups loaded.${avatarSummary}`,
      });
    } catch (err) {
      setFeedback({
        kind: "error",
        title: "Import failed",
        errors: [
          {
            path: "(root)",
            message:
              err instanceof Error
                ? err.message
                : "Unexpected error reading dropped files.",
          },
        ],
        warnings: [],
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleLoadSample = async () => {
    setIsProcessing(true);
    setFeedback(null);
    try {
      const result = validateProject(sampleProjectRaw);
      if (!result.valid || !result.data) {
        setFeedback({
          kind: "error",
          title: "Sample project validation failed",
          errors: result.errors,
          warnings: result.warnings,
        });
        return;
      }
      const importOutcome = await onProjectImported(result.data);
      setFeedback({
        kind: "success",
        title:
          importOutcome === "collision"
            ? `Project ID "${result.data.project.id}" already exists`
            : `Loaded "${result.data.project.title}"`,
        errors: [],
        warnings: result.warnings,
        details:
          importOutcome === "collision"
            ? "Choose Keep Both, Replace Existing, or Cancel in the confirmation dialog."
            : `${result.data.tasks.length} tasks loaded from bundled sample fixture.`,
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const panelBg = darkMode
    ? "bg-slate-900 border-slate-800 text-slate-100"
    : "bg-white border-slate-200 text-slate-900";
  const mutedText = darkMode ? "text-slate-400" : "text-slate-500";
  const btnSecondary = darkMode
    ? "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50";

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
        aria-label="Import Project Drawer"
        className={`relative z-10 flex h-full w-full max-w-md flex-col border-l shadow-2xl ${panelBg}`}
      >
        <div
          className={`flex items-center justify-between border-b px-5 py-4 ${
            darkMode ? "border-slate-800" : "border-slate-200"
          }`}
        >
          <div>
            <h2 className="text-base font-semibold">Import Project &amp; Avatars</h2>
            <p className={`text-xs ${mutedText}`}>
              Drop a TopGantt JSON file alongside team photos
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close import drawer"
            className={`rounded-lg p-1.5 transition-colors cursor-pointer ${
              darkMode ? "hover:bg-slate-800 text-slate-400" : "hover:bg-slate-100 text-slate-500"
            }`}
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.75">
              <path d="M4 4l8 8M12 4l-8 8" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Drag and Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              void processFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors cursor-pointer ${
              isDragging
                ? "border-indigo-500 bg-indigo-500/10"
                : darkMode
                  ? "border-slate-700 bg-slate-950/60 hover:border-slate-600"
                  : "border-slate-300 bg-slate-50 hover:border-indigo-400"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".json,application/json,image/*"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) {
                  void processFiles(e.target.files);
                  e.target.value = "";
                }
              }}
            />

            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-indigo-500/15 text-indigo-500">
              <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M10 13V4m0 0-3 3m3-3 3 3" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M4 13.5v1.75A1.75 1.75 0 0 0 5.75 17h8.5A1.75 1.75 0 0 0 16 15.25V13.5" strokeLinecap="round" />
              </svg>
            </div>
            <p className="text-sm font-medium">
              {isProcessing
                ? "Validating & rasterizing..."
                : "Drop JSON + profile images here"}
            </p>
            <p className={`mt-1 text-xs ${mutedText}`}>
              or click to browse multiple files (.json, .png, .jpg, .webp)
            </p>
          </div>

          {/* Starter Quick Actions */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => void handleLoadSample()}
              className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${btnSecondary}`}
            >
              Load Sample Project
            </button>
            <button
              type="button"
              onClick={downloadTemplateJson}
              className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${btnSecondary}`}
            >
              Download JSON Template
            </button>
          </div>

          {/* Matching Rules Help */}
          <div
            className={`rounded-xl border p-3.5 text-xs space-y-1.5 ${
              darkMode
                ? "border-slate-800 bg-slate-950/60 text-slate-300"
                : "border-slate-200 bg-slate-50 text-slate-600"
            }`}
          >
            <div className="font-semibold">Batch Avatar Matching Rules</div>
            <p>
              Dropped images are cropped &amp; rasterized to safe 128×128 WebP
              Data URLs and matched automatically by:
            </p>
            <ol className="list-decimal pl-4 space-y-0.5">
              <li>Exact filename (`sarah.jpg` → `Sarah.JPG`)</li>
              <li>Filename stem (`sarah.jpg` → `sarah.png`)</li>
              <li>Member ID or slugified name (`m_david.png`, `elena-rostova.jpg`)</li>
            </ol>
          </div>

          {/* Validation Feedback & Errors */}
          {feedback && (
            <div
              className={`rounded-xl border p-4 text-xs ${
                feedback.kind === "success"
                  ? darkMode
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                    : "border-emerald-200 bg-emerald-50 text-emerald-900"
                  : darkMode
                    ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
                    : "border-rose-200 bg-rose-50 text-rose-900"
              }`}
            >
              <div className="font-semibold text-sm">{feedback.title}</div>
              {feedback.details && (
                <p className="mt-1 opacity-90">{feedback.details}</p>
              )}

              {feedback.errors.length > 0 && (
                <ul className="mt-2.5 space-y-1.5 max-h-60 overflow-y-auto pr-1">
                  {feedback.errors.map((err, i) => (
                    <li
                      key={i}
                      className={`rounded-md px-2 py-1.5 font-mono text-[11px] break-words ${
                        darkMode ? "bg-rose-950/60" : "bg-white/80"
                      }`}
                    >
                      <span className="font-semibold">{err.path}:</span>{" "}
                      {err.message}
                    </li>
                  ))}
                </ul>
              )}

              {feedback.warnings.length > 0 && (
                <div className="mt-3 pt-2.5 border-t border-current/15">
                  <div className="font-semibold mb-1">
                    Warnings ({feedback.warnings.length})
                  </div>
                  <ul className="space-y-1 text-[11px] opacity-90">
                    {feedback.warnings.map((warn, i) => (
                      <li key={i}>
                        <span className="font-mono font-semibold">
                          {warn.path}:
                        </span>{" "}
                        {warn.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
