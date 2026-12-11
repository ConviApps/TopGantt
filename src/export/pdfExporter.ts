import type { GanttLayoutModel } from "../engine/layout.ts";
import type { TopGanttProject } from "../engine/types.ts";
import { slugifyProjectTitle } from "../services/localDb.ts";
import {
  DEFAULT_EXPORT_LEFT_COL_WIDTH,
  EXPORT_BANNER_HEIGHT,
  EXPORT_FOOTER_HEIGHT,
  renderGanttTileSvg,
  type ExportThemeMode,
  type PdfColTile,
  type PdfRowTile,
} from "./svgRenderer.ts";

export type PdfPaperSize = "a4" | "a3" | "letter";
export type PdfOrientation = "landscape" | "portrait";

export interface PdfTilingPlan {
  paperSize: PdfPaperSize;
  orientation: PdfOrientation;
  pageWidthPt: number;
  pageHeightPt: number;
  marginPt: number;
  pxToPt: number;
  leftColWidth: number;
  rowTiles: PdfRowTile[];
  colTiles: PdfColTile[];
  totalPages: number;
}

export interface PdfExportOptions {
  project: TopGanttProject;
  layout: GanttLayoutModel;
  paperSize?: PdfPaperSize;
  orientation?: PdfOrientation;
  theme?: ExportThemeMode;
  includeHeader?: boolean;
  showProgress?: boolean;
  leftColWidth?: number;
  onProgress?: (currentPage: number, totalPages: number) => void;
}

const PAPER_DIMENSIONS_PORTRAIT_PT: Record<PdfPaperSize, [number, number]> = {
  a4: [595.28, 841.89],
  a3: [841.89, 1190.55],
  letter: [612, 792],
};

const PDF_MARGIN_PT = 24;
const DEFAULT_PX_TO_PT = 0.75; // 96 CSS px = 72 PDF pt

export function getPaperDimensionsPt(
  paperSize: PdfPaperSize,
  orientation: PdfOrientation,
): { widthPt: number; heightPt: number } {
  const [w, h] = PAPER_DIMENSIONS_PORTRAIT_PT[paperSize];
  return orientation === "landscape"
    ? { widthPt: h, heightPt: w }
    : { widthPt: w, heightPt: h };
}

/**
 * Computes deterministic vertical (whole-row) and horizontal (timeline-chunk) tile
 * boundaries for Multi-Page Tiled Vector PDF export.
 */
export function calculatePdfTiles(
  layout: GanttLayoutModel,
  paperSize: PdfPaperSize = "a4",
  orientation: PdfOrientation = "landscape",
  includeHeader = true,
  leftColWidth: number = DEFAULT_EXPORT_LEFT_COL_WIDTH,
): PdfTilingPlan {
  const { widthPt: pageWidthPt, heightPt: pageHeightPt } =
    getPaperDimensionsPt(paperSize, orientation);
  const marginPt = PDF_MARGIN_PT;
  const pxToPt = DEFAULT_PX_TO_PT;

  const printableWidthPx = (pageWidthPt - marginPt * 2) / pxToPt;
  const printableHeightPx = (pageHeightPt - marginPt * 2) / pxToPt;

  const effectiveLeftColWidth = Math.min(
    leftColWidth,
    Math.max(180, Math.floor(printableWidthPx * 0.42)),
  );
  const maxTimelineSliceWidthPx = Math.max(
    140,
    printableWidthPx - effectiveLeftColWidth,
  );

  // 1. Vertical partitioning strictly on whole row boundaries (never splits a task bar)
  const rowTiles: PdfRowTile[] = [];
  const totalRows = layout.rows.length;

  if (totalRows === 0) {
    rowTiles.push({
      rowIndex: 0,
      startRowIdx: 0,
      endRowIdx: -1,
      y: 0,
      height: Math.max(layout.rowHeight, 1),
    });
  } else {
    let startIdx = 0;
    let tileIndex = 0;

    while (startIdx < totalRows) {
      const bannerPx =
        includeHeader && tileIndex === 0 ? EXPORT_BANNER_HEIGHT : 0;
      const maxBodyHeightPx = Math.max(
        layout.rows[startIdx].height,
        printableHeightPx -
          bannerPx -
          layout.headerHeight -
          EXPORT_FOOTER_HEIGHT,
      );

      let endIdx = startIdx;
      let usedHeight = layout.rows[startIdx].height;

      while (endIdx + 1 < totalRows) {
        const nextHeight = layout.rows[endIdx + 1].height;
        if (usedHeight + nextHeight > maxBodyHeightPx) {
          break;
        }
        usedHeight += nextHeight;
        endIdx += 1;
      }

      rowTiles.push({
        rowIndex: tileIndex,
        startRowIdx: startIdx,
        endRowIdx: endIdx,
        y: layout.rows[startIdx].y,
        height: usedHeight,
      });

      startIdx = endIdx + 1;
      tileIndex += 1;
    }
  }

  // 2. Horizontal partitioning aligned cleanly to bottomTierCells where possible
  const colTiles: PdfColTile[] = [];
  const totalTimelineWidth = Math.max(layout.totalTimelineWidth, 1);

  if (totalTimelineWidth <= maxTimelineSliceWidthPx) {
    colTiles.push({
      colIndex: 0,
      x: 0,
      width: totalTimelineWidth,
    });
  } else {
    let cursorX = 0;
    let colIndex = 0;

    while (cursorX < totalTimelineWidth - 0.5) {
      const maxEndX = Math.min(
        totalTimelineWidth,
        cursorX + maxTimelineSliceWidthPx,
      );

      // Snap to the rightmost calendar column boundary inside [cursorX + 60, maxEndX]
      let snappedEndX: number | null = null;
      for (const cell of layout.bottomTierCells) {
        const cellEnd = cell.x + cell.width;
        if (cellEnd > cursorX + 40 && cellEnd <= maxEndX + 0.01) {
          snappedEndX = cellEnd;
        }
      }

      let sliceEndX =
        snappedEndX !== null && maxEndX < totalTimelineWidth
          ? snappedEndX
          : maxEndX;

      if (sliceEndX <= cursorX + 1) {
        sliceEndX = maxEndX;
      }

      colTiles.push({
        colIndex,
        x: cursorX,
        width: sliceEndX - cursorX,
      });

      cursorX = sliceEndX;
      colIndex += 1;
    }
  }

  return {
    paperSize,
    orientation,
    pageWidthPt,
    pageHeightPt,
    marginPt,
    pxToPt,
    leftColWidth: effectiveLeftColWidth,
    rowTiles,
    colTiles,
    totalPages: rowTiles.length * colTiles.length,
  };
}

/**
 * Generates and downloads a Multi-Page Tiled Vector PDF using lazy-loaded
 * `jspdf` and `svg2pdf.js` so initial bundle size stays minimal.
 */
export async function exportGanttPdf(options: PdfExportOptions): Promise<void> {
  const {
    project,
    layout,
    paperSize = "a4",
    orientation = "landscape",
    theme = "light",
    includeHeader = true,
    showProgress = true,
    leftColWidth = DEFAULT_EXPORT_LEFT_COL_WIDTH,
    onProgress,
  } = options;

  const [{ jsPDF }, { svg2pdf }] = await Promise.all([
    import("jspdf"),
    import("svg2pdf.js"),
  ]);

  const plan = calculatePdfTiles(
    layout,
    paperSize,
    orientation,
    includeHeader,
    leftColWidth,
  );

  const doc = new jsPDF({
    orientation: plan.orientation,
    unit: "pt",
    format: plan.paperSize,
    compress: true,
  });

  const parser = new DOMParser();
  let pageNumber = 0;

  for (const rowTile of plan.rowTiles) {
    for (const colTile of plan.colTiles) {
      pageNumber += 1;
      onProgress?.(pageNumber, plan.totalPages);

      if (pageNumber > 1) {
        doc.addPage(plan.paperSize, plan.orientation);
      }

      const tileSvg = renderGanttTileSvg({
        project,
        layout,
        theme,
        includeHeader,
        showProgress,
        leftColWidth: plan.leftColWidth,
        rowTile,
        colTile,
        pageNumber,
        totalPages: plan.totalPages,
        totalRowTiles: plan.rowTiles.length,
        totalColTiles: plan.colTiles.length,
      });

      const parsedDoc = parser.parseFromString(tileSvg, "image/svg+xml");
      const svgEl = parsedDoc.documentElement;
      const bannerH =
        includeHeader && rowTile.rowIndex === 0 ? EXPORT_BANNER_HEIGHT : 0;
      const svgW = plan.leftColWidth + colTile.width;
      const svgH =
        bannerH + layout.headerHeight + rowTile.height + EXPORT_FOOTER_HEIGHT;

      await svg2pdf(svgEl, doc, {
        x: plan.marginPt,
        y: plan.marginPt,
        width: svgW * plan.pxToPt,
        height: svgH * plan.pxToPt,
      });
    }
  }

  doc.save(`${slugifyProjectTitle(project.project.title)}.pdf`);
}
