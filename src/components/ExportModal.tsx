import { useEffect, useMemo, useRef, useState } from "react";
import { isValidCalendarDate, dateToDayIndex } from "../engine/dateMath.ts";
import {
  calculateGanttLayout,
  type GanttFilters,
  type GanttToggles,
  type RowDensity,
} from "../engine/layout.ts";
import type { TopGanttProject, ZoomLevel } from "../engine/types.ts";
import {
  calculatePdfTiles,
  exportGanttPdf,
  type PdfOrientation,
  type PdfPaperSize,
} from "../export/pdfExporter.ts";
import {
  downloadGanttSvg,
  evaluatePngGuardrail,
  exportGanttPng,
  parseSvgDimensions,
} from "../export/pngExporter.ts";
import { printGanttSvg } from "../export/printExporter.ts";
import {
  EXPORT_BANNER_HEIGHT,
  EXPORT_LEGEND_HEIGHT,
  renderGanttSvg,
  type ExportThemeMode,
} from "../export/svgRenderer.ts";
import { downloadProjectJson } from "../services/localDb.ts";
import { useDialogFocusTrap } from "./useDialogFocusTrap.ts";

export type ExportFormat = "svg" | "png" | "pdf" | "print" | "json";

interface ExportModalProps {
  open: boolean;
  project: TopGanttProject;
  viewerZoom: ZoomLevel;
  viewerDensity: RowDensity;
  viewerDarkMode: boolean;
  collapsedGroupIds: ReadonlySet<string>;
  filters: GanttFilters;
  viewerToggles: GanttToggles;
  onClose: () => void;
}

const FORMAT_OPTIONS: Array<{
  id: ExportFormat;
  label: string;
  desc: string;
}> = [
  {
    id: "svg",
    label: "Single-Sheet SVG",
    desc: "Infinite vector quality for Figma, Illustrator, and web",
  },
  {
    id: "png",
    label: "Single-Sheet PNG",
    desc: "High-DPI raster image with automatic pixel-limit guardrails",
  },
  {
    id: "pdf",
    label: "Multi-Page Tiled PDF",
    desc: "Vector PDF repeating task columns & headers on every page",
  },
  {
    id: "print",
    label: "Print / System PDF",
    desc: "Best for CJK, Arabic, or custom system fonts via browser print",
  },
  {
    id: "json",
    label: "Self-Contained JSON",
    desc: "Portable backup with all embedded 128×128 Base64 avatars",
  },
];

const ZOOM_SCALE_OPTIONS: Array<{ value: ZoomLevel; label: string }> = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "quarter", label: "Quarter" },
];

export function ExportModal(props: ExportModalProps) {
  if (!props.open) {
    return null;
  }
  return <ExportModalContent {...props} />;
}

function ExportModalContent({
  project,
  viewerZoom,
  viewerDensity,
  viewerDarkMode,
  collapsedGroupIds,
  filters,
  viewerToggles,
  onClose,
}: ExportModalProps) {
  const projectDateBounds = useMemo(() => {
    let minDate = "";
    let maxDate = "";
    for (const t of project.tasks) {
      if (!minDate || t.startDate < minDate) {
        minDate = t.startDate;
      }
      const end = t.type === "milestone" || !t.endDate ? t.startDate : t.endDate;
      if (!maxDate || end > maxDate) {
        maxDate = end;
      }
    }
    return {
      minDate: minDate || "2026-01-01",
      maxDate: maxDate || "2026-12-31",
    };
  }, [project]);

  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(true, dialogRef);

  const [format, setFormat] = useState<ExportFormat>("pdf");
  const [exportZoom, setExportZoom] = useState<ZoomLevel>(viewerZoom);
  const [themeChoice, setThemeChoice] = useState<"light" | "match">("light");
  const [useCustomRange, setUseCustomRange] = useState(false);
  const [hideOutOfRangeTasks, setHideOutOfRangeTasks] = useState(false);
  const [fromDate, setFromDate] = useState(projectDateBounds.minDate);
  const [toDate, setToDate] = useState(projectDateBounds.maxDate);
  const [includeHeader, setIncludeHeader] = useState(true);
  const [includeLegend, setIncludeLegend] = useState(true);
  const [exportToggles, setExportToggles] =
    useState<GanttToggles>(viewerToggles);
  const [paperSize, setPaperSize] = useState<PdfPaperSize>("a4");
  const [orientation, setOrientation] = useState<PdfOrientation>("landscape");
  const [isExporting, setIsExporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isExporting) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [isExporting, onClose]);

  const dateRangeError = useMemo(() => {
    if (!useCustomRange) {
      return null;
    }
    if (!isValidCalendarDate(fromDate) || !isValidCalendarDate(toDate)) {
      return "Enter valid YYYY-MM-DD dates.";
    }
    if (dateToDayIndex(toDate) < dateToDayIndex(fromDate)) {
      return "End date cannot be earlier than start date.";
    }
    return null;
  }, [useCustomRange, fromDate, toDate]);

  const resolvedTheme: ExportThemeMode =
    themeChoice === "match" && viewerDarkMode ? "dark" : "light";

  const exportLayout = useMemo(() => {
    const dateRangeOverride =
      useCustomRange && !dateRangeError
        ? { startDate: fromDate, endDate: toDate }
        : undefined;

    return calculateGanttLayout(project, {
      zoom: exportZoom,
      density: viewerDensity,
      collapsedGroupIds,
      filters,
      toggles: exportToggles,
      dateRangeOverride,
      hideOutOfRangeTasks: useCustomRange && hideOutOfRangeTasks,
    });
  }, [
    project,
    exportZoom,
    viewerDensity,
    collapsedGroupIds,
    filters,
    exportToggles,
    useCustomRange,
    hideOutOfRangeTasks,
    dateRangeError,
    fromDate,
    toDate,
  ]);

  const estimatedSvgWidth = 300 + exportLayout.totalTimelineWidth;
  const legendExtraHeight =
    format !== "pdf" && includeLegend ? EXPORT_LEGEND_HEIGHT : 0;
  const estimatedSvgHeight =
    (includeHeader ? EXPORT_BANNER_HEIGHT : 0) +
    exportLayout.headerHeight +
    Math.max(exportLayout.totalBodyHeight, 1) +
    legendExtraHeight;

  const pngGuardrail = useMemo(
    () => evaluatePngGuardrail(estimatedSvgWidth, estimatedSvgHeight),
    [estimatedSvgWidth, estimatedSvgHeight],
  );

  const pdfPlan = useMemo(
    () =>
      calculatePdfTiles(exportLayout, paperSize, orientation, includeHeader),
    [exportLayout, paperSize, orientation, includeHeader],
  );

  const handleExport = async () => {
    if (dateRangeError) {
      return;
    }
    setErrorMessage(null);
    setStatusMessage(null);

    if (format === "json") {
      downloadProjectJson(project);
      setStatusMessage("Downloaded self-contained JSON.");
      return;
    }

    const svgMarkup = renderGanttSvg({
      project,
      layout: exportLayout,
      theme: resolvedTheme,
      includeHeader,
      includeLegend,
      showProgress: exportToggles.showProgress,
    });

    if (format === "print") {
      onClose();
      printGanttSvg(svgMarkup);
      return;
    }

    if (format === "svg") {
      downloadGanttSvg(svgMarkup, project.project.title);
      setStatusMessage("Downloaded standalone SVG.");
      return;
    }

    if (format === "png") {
      setIsExporting(true);
      setStatusMessage("Rasterizing high-DPI PNG...");
      try {
        const dims = parseSvgDimensions(svgMarkup);
        const res = await exportGanttPng(svgMarkup, project.project.title);
        if (!res.ok) {
          setErrorMessage(res.error ?? "PNG export blocked by canvas limits.");
          setStatusMessage(null);
        } else {
          setStatusMessage(
            `Downloaded PNG (${res.guardrail.outputWidth.toLocaleString()} × ${res.guardrail.outputHeight.toLocaleString()} px at ${res.guardrail.dpr}× DPR from ${Math.ceil(
              dims.width,
            ).toLocaleString()} × ${Math.ceil(dims.height).toLocaleString()} SVG).`,
          );
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "PNG export failed.",
        );
        setStatusMessage(null);
      } finally {
        setIsExporting(false);
      }
      return;
    }

    // Multi-Page Tiled Vector PDF
    setIsExporting(true);
    setStatusMessage(`Preparing ${pdfPlan.totalPages} vector PDF pages...`);
    try {
      await exportGanttPdf({
        project,
        layout: exportLayout,
        paperSize,
        orientation,
        theme: resolvedTheme,
        includeHeader,
        showProgress: exportToggles.showProgress,
        onProgress: (page, total) => {
          setStatusMessage(`Rendering vector PDF page ${page} of ${total}...`);
        },
      });
      setStatusMessage(
        `Downloaded ${pdfPlan.totalPages}-page vector PDF (${paperSize.toUpperCase()} ${orientation}).`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "PDF export failed.",
      );
      setStatusMessage(null);
    } finally {
      setIsExporting(false);
    }
  };

  const modalBg = viewerDarkMode
    ? "bg-slate-900 border-slate-800 text-slate-100"
    : "bg-white border-slate-200 text-slate-900";
  const mutedText = viewerDarkMode ? "text-slate-400" : "text-slate-500";
  const cardBg = viewerDarkMode
    ? "border-slate-800 bg-slate-950/60"
    : "border-slate-200 bg-slate-50/70";
  const inputCls = viewerDarkMode
    ? "border-slate-700 bg-slate-800 text-slate-100"
    : "border-slate-200 bg-white text-slate-900";

  const exportBlocked =
    Boolean(dateRangeError) || (format === "png" && !pngGuardrail.allowed);

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
        onClick={() => !isExporting && onClose()}
      />

      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Export Gantt Chart"
        className={`relative z-10 flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl ${modalBg}`}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between border-b px-6 py-4 ${
            viewerDarkMode ? "border-slate-800" : "border-slate-200"
          }`}
        >
          <div>
            <h2 className="text-base font-semibold">Export Gantt Chart</h2>
            <p className={`text-xs ${mutedText}`}>
              {project.project.title} · {exportZoom.toUpperCase()} scale
            </p>
          </div>
          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            aria-label="Close export modal"
            className={`rounded-lg p-1.5 transition-colors cursor-pointer ${
              viewerDarkMode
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

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Format Selector */}
          <div>
            <div className="text-xs font-semibold mb-2">Export Format</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {FORMAT_OPTIONS.map((opt) => {
                const selected = format === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setFormat(opt.id);
                      setErrorMessage(null);
                      setStatusMessage(null);
                    }}
                    className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                      selected
                        ? viewerDarkMode
                          ? "border-indigo-500 bg-indigo-500/15"
                          : "border-indigo-600 bg-indigo-50/70"
                        : cardBg
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.label}</div>
                    <div className={`mt-0.5 text-[11px] ${mutedText}`}>
                      {opt.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {format !== "json" && (
            <>
              {/* Timeline Scale (Day / Week / Month / Quarter) */}
              <div className={`rounded-xl border p-3.5 ${cardBg}`}>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold">Timeline Scale</span>
                  <span className={`text-[11px] ${mutedText}`}>
                    Controls bar spacing &amp; calendar columns
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {ZOOM_SCALE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setExportZoom(opt.value)}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                        exportZoom === opt.value
                          ? "border-indigo-500 bg-indigo-600 text-white"
                          : inputCls
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Theme & Date Range */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className={`rounded-xl border p-3.5 ${cardBg}`}>
                  <div className="text-xs font-semibold mb-2">Export Theme</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        ["light", "Light (Print)"],
                        ["match", "Match Viewer"],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setThemeChoice(val)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                          themeChoice === val
                            ? "border-indigo-500 bg-indigo-600 text-white"
                            : inputCls
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className={`rounded-xl border p-3.5 ${cardBg}`}>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold">Date Range</span>
                    <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={useCustomRange}
                        onChange={(e) => setUseCustomRange(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      <span>Custom crop</span>
                    </label>
                  </div>
                  {useCustomRange ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="date"
                          value={fromDate}
                          onChange={(e) => setFromDate(e.target.value)}
                          aria-label="Export start date"
                          className={`rounded-lg border px-2 py-1 text-xs ${inputCls}`}
                        />
                        <input
                          type="date"
                          value={toDate}
                          onChange={(e) => setToDate(e.target.value)}
                          aria-label="Export end date"
                          className={`rounded-lg border px-2 py-1 text-xs ${inputCls}`}
                        />
                      </div>
                      <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={hideOutOfRangeTasks}
                          onChange={(e) =>
                            setHideOutOfRangeTasks(e.target.checked)
                          }
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        <span>Hide tasks outside range</span>
                      </label>
                    </div>
                  ) : (
                    <div className={`text-xs ${mutedText}`}>
                      Full project ({projectDateBounds.minDate} to{" "}
                      {projectDateBounds.maxDate})
                    </div>
                  )}
                  {dateRangeError && (
                    <p className="mt-1.5 text-[11px] text-rose-500">
                      {dateRangeError}
                    </p>
                  )}
                </div>
              </div>

              {/* PDF Paper Setup */}
              {format === "pdf" && (
                <div className={`rounded-xl border p-3.5 ${cardBg}`}>
                  <div className="text-xs font-semibold mb-2">
                    PDF Page Setup
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        className={`block text-[11px] font-medium mb-1 ${mutedText}`}
                      >
                        Paper Size
                      </label>
                      <select
                        value={paperSize}
                        onChange={(e) =>
                          setPaperSize(e.target.value as PdfPaperSize)
                        }
                        className={`w-full rounded-lg border px-2.5 py-1.5 text-xs ${inputCls}`}
                      >
                        <option value="a4">A4</option>
                        <option value="a3">A3</option>
                        <option value="letter">Letter</option>
                      </select>
                    </div>
                    <div>
                      <label
                        className={`block text-[11px] font-medium mb-1 ${mutedText}`}
                      >
                        Orientation
                      </label>
                      <select
                        value={orientation}
                        onChange={(e) =>
                          setOrientation(e.target.value as PdfOrientation)
                        }
                        className={`w-full rounded-lg border px-2.5 py-1.5 text-xs ${inputCls}`}
                      >
                        <option value="landscape">Landscape (Recommended)</option>
                        <option value="portrait">Portrait</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* Display Toggles */}
              <div className={`rounded-xl border p-3.5 ${cardBg}`}>
                <div className="text-xs font-semibold mb-2">
                  Included Elements
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeHeader}
                      onChange={(e) => setIncludeHeader(e.target.checked)}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>Title Header</span>
                  </label>
                  {format !== "pdf" && (
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeLegend}
                        onChange={(e) => setIncludeLegend(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      <span>Legend</span>
                    </label>
                  )}
                  {(
                    [
                      ["showAvatars", "Avatars"],
                      ["showProgress", "Progress %"],
                      ["showDependencies", "Dependencies"],
                      ["showGroupRollups", "Rollups"],
                      ["showWeekends", "Weekends"],
                      ["showTodayLine", "Today Line"],
                    ] as Array<[keyof GanttToggles, string]>
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex items-center gap-1.5 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={exportToggles[key]}
                        onChange={() =>
                          setExportToggles((prev) => ({
                            ...prev,
                            [key]: !prev[key],
                          }))
                        }
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Live Preview Summary */}
              <div
                className={`rounded-xl border p-3.5 text-xs ${
                  format === "png" && !pngGuardrail.allowed
                    ? viewerDarkMode
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
                      : "border-rose-200 bg-rose-50 text-rose-900"
                    : format === "png" && pngGuardrail.downgradedFrom2x
                      ? viewerDarkMode
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                        : "border-amber-200 bg-amber-50 text-amber-900"
                      : cardBg
                }`}
              >
                <div className="font-semibold mb-1">Export Preview Summary</div>
                {format === "svg" && (
                  <p className={mutedText}>
                    Standalone vector SVG:{" "}
                    <strong>
                      {Math.ceil(estimatedSvgWidth).toLocaleString()} ×{" "}
                      {Math.ceil(estimatedSvgHeight).toLocaleString()} px
                    </strong>{" "}
                    ({exportLayout.rows.length} visible rows,{" "}
                    {exportLayout.totalDays} days). Immune to browser pixel
                    limits.
                  </p>
                )}
                {format === "png" && (
                  <div className="space-y-1">
                    {pngGuardrail.allowed ? (
                      <p>
                        Raster output:{" "}
                        <strong>
                          {pngGuardrail.outputWidth.toLocaleString()} ×{" "}
                          {pngGuardrail.outputHeight.toLocaleString()} px
                        </strong>{" "}
                        ({pngGuardrail.dpr}× DPR).
                      </p>
                    ) : null}
                    {pngGuardrail.reason && <p>{pngGuardrail.reason}</p>}
                  </div>
                )}
                {format === "print" && (
                  <p className={mutedText}>
                    System Print / PDF vector sheet:{" "}
                    <strong>
                      {Math.ceil(estimatedSvgWidth).toLocaleString()} ×{" "}
                      {Math.ceil(estimatedSvgHeight).toLocaleString()} px
                    </strong>{" "}
                    ({exportZoom.toUpperCase()} scale, {resolvedTheme} theme,{" "}
                    {exportLayout.rows.length} visible rows). Uses your OS/browser
                    fonts for full CJK, Arabic, and Unicode coverage.
                  </p>
                )}
                {format === "pdf" && (
                  <p className={mutedText}>
                    Tile grid:{" "}
                    <strong>
                      {pdfPlan.rowTiles.length}{" "}
                      {pdfPlan.rowTiles.length === 1 ? "row" : "rows"} ×{" "}
                      {pdfPlan.colTiles.length}{" "}
                      {pdfPlan.colTiles.length === 1 ? "col" : "cols"} ={" "}
                      {pdfPlan.totalPages}{" "}
                      {pdfPlan.totalPages === 1 ? "page" : "pages"}
                    </strong>{" "}
                    ({paperSize.toUpperCase()} {orientation}). Left task column
                    &amp; top calendar header repeat on every page.
                  </p>
                )}
              </div>
            </>
          )}

          {statusMessage && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                viewerDarkMode
                  ? "border-indigo-500/30 bg-indigo-500/10 text-indigo-200"
                  : "border-indigo-200 bg-indigo-50 text-indigo-800"
              }`}
            >
              {statusMessage}
            </div>
          )}

          {errorMessage && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                viewerDarkMode
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
                  : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              {errorMessage}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div
          className={`flex items-center justify-end gap-2.5 border-t px-6 py-3.5 ${
            viewerDarkMode ? "border-slate-800" : "border-slate-200"
          }`}
        >
          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            className={`rounded-lg border px-4 py-2 text-xs font-medium cursor-pointer ${inputCls}`}
          >
            Close
          </button>
          <button
            type="button"
            disabled={isExporting || exportBlocked}
            onClick={() => void handleExport()}
            className={`rounded-lg px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors ${
              isExporting || exportBlocked
                ? "bg-indigo-400 cursor-not-allowed opacity-60"
                : "bg-indigo-600 hover:bg-indigo-700 cursor-pointer"
            }`}
          >
            {isExporting
              ? "Exporting..."
              : format === "print"
                ? "Open Print Dialog"
                : format === "json"
                  ? "Download JSON"
                  : `Download ${format.toUpperCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
}
