import type {
  GanttLayoutModel,
  LayoutAvatar,
  LayoutBar,
  LayoutDependency,
  LayoutRow,
} from "../engine/layout.ts";
import type { TopGanttProject } from "../engine/types.ts";
import { isEmbeddedDataUrl } from "../services/avatarPipeline.ts";

export type ExportThemeMode = "light" | "dark";

export interface SvgRenderOptions {
  project: TopGanttProject;
  layout: GanttLayoutModel;
  theme?: ExportThemeMode;
  includeHeader?: boolean;
  includeLegend?: boolean;
  showProgress?: boolean;
  leftColWidth?: number;
}

export interface PdfRowTile {
  rowIndex: number;
  startRowIdx: number;
  endRowIdx: number; // inclusive
  y: number;
  height: number;
}

export interface PdfColTile {
  colIndex: number;
  x: number;
  width: number;
}

export interface TileSvgRenderOptions extends SvgRenderOptions {
  rowTile: PdfRowTile;
  colTile: PdfColTile;
  pageNumber: number;
  totalPages: number;
  totalRowTiles: number;
  totalColTiles: number;
  footerHeight?: number;
  /** Optional explicit width for the tile SVG (pads right margin if wider than colTile.width). */
  targetWidth?: number;
}

interface SvgThemePalette {
  bg: string;
  headerBg: string;
  groupRowBg: string;
  weekendBg: string;
  border: string;
  gridLine: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  badgeBg: string;
  badgeText: string;
  depStroke: string;
  todayLine: string;
  ringBg: string;
}

const LIGHT_PALETTE: SvgThemePalette = {
  bg: "#FFFFFF",
  headerBg: "#F8FAFC",
  groupRowBg: "#F8FAFC",
  weekendBg: "#F1F5F9",
  border: "#E2E8F0",
  gridLine: "#E2E8F0",
  textPrimary: "#0F172A",
  textSecondary: "#334155",
  textMuted: "#64748B",
  badgeBg: "#E2E8F0",
  badgeText: "#475569",
  depStroke: "#94A3B8",
  todayLine: "#F43F5E",
  ringBg: "#FFFFFF",
};

const DARK_PALETTE: SvgThemePalette = {
  bg: "#020617",
  headerBg: "#0F172A",
  groupRowBg: "#0F172A",
  weekendBg: "#0F172A",
  border: "#1E293B",
  gridLine: "#1E293B",
  textPrimary: "#F8FAFC",
  textSecondary: "#CBD5E1",
  textMuted: "#94A3B8",
  badgeBg: "#1E293B",
  badgeText: "#CBD5E1",
  depStroke: "#64748B",
  todayLine: "#F43F5E",
  ringBg: "#020617",
};

const FONT_FAMILY =
  "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

export const DEFAULT_EXPORT_LEFT_COL_WIDTH = 300;
export const EXPORT_BANNER_HEIGHT = 64;
export const EXPORT_LEGEND_HEIGHT = 34;
export const EXPORT_FOOTER_HEIGHT = 28;

/**
 * Escapes XML special characters for safe SVG text nodes and attributes.
 */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncateText(
  text: string,
  maxWidthPx: number,
  fontSizePx: number,
): string {
  const approxCharWidth = fontSizePx * 0.56;
  const maxChars = Math.max(3, Math.floor(maxWidthPx / approxCharWidth));
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars - 1)}…`;
}

function getPalette(theme: ExportThemeMode): SvgThemePalette {
  return theme === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
}

function renderTitleBanner(
  project: TopGanttProject,
  width: number,
  bannerHeight: number,
  palette: SvgThemePalette,
  clipPrefix: string,
): string {
  if (bannerHeight <= 0) {
    return "";
  }

  const hasLogo = isEmbeddedDataUrl(project.project.logo);
  const textX = hasLogo ? 92 : 16;
  const parts: string[] = [];

  parts.push(
    `<rect x="0" y="0" width="${width}" height="${bannerHeight}" fill="${palette.headerBg}" />`,
  );
  parts.push(
    `<line x1="0" y1="${bannerHeight}" x2="${width}" y2="${bannerHeight}" stroke="${palette.border}" stroke-width="1" />`,
  );

  if (hasLogo) {
    const logoClipId = `${clipPrefix}-logo-clip`;
    parts.push(
      `<defs><clipPath id="${logoClipId}"><rect x="16" y="12" width="64" height="40" rx="6" /></clipPath></defs>`,
    );
    parts.push(
      `<image x="16" y="12" width="64" height="40" href="${escapeXml(
        project.project.logo!,
      )}" preserveAspectRatio="xMidYMid meet" clip-path="url(#${logoClipId})" />`,
    );
  }

  const titleY = project.project.subtitle ? 29 : 38;
  parts.push(
    `<text x="${textX}" y="${titleY}" fill="${palette.textPrimary}" font-family="${FONT_FAMILY}" font-size="16" font-weight="700">${escapeXml(
      project.project.title,
    )}</text>`,
  );

  if (project.project.subtitle) {
    parts.push(
      `<text x="${textX}" y="48" fill="${palette.textMuted}" font-family="${FONT_FAMILY}" font-size="12" font-weight="400">${escapeXml(
        project.project.subtitle,
      )}</text>`,
    );
  }

  return parts.join("\n  ");
}

function renderTopLeftCornerHeader(
  leftColWidth: number,
  headerHeight: number,
  visibleTaskCount: number,
  palette: SvgThemePalette,
): string {
  const parts: string[] = [];
  parts.push(
    `<rect x="0" y="0" width="${leftColWidth}" height="${headerHeight}" fill="${palette.headerBg}" />`,
  );
  parts.push(
    `<line x1="0" y1="${headerHeight}" x2="${leftColWidth}" y2="${headerHeight}" stroke="${palette.border}" stroke-width="1" />`,
  );
  parts.push(
    `<line x1="${leftColWidth}" y1="0" x2="${leftColWidth}" y2="${headerHeight}" stroke="${palette.border}" stroke-width="1" />`,
  );
  parts.push(
    `<text x="14" y="${headerHeight - 12}" fill="${palette.textMuted}" font-family="${FONT_FAMILY}" font-size="11" font-weight="700">TASK / GROUP</text>`,
  );
  parts.push(
    `<text x="${leftColWidth - 12}" y="${headerHeight - 12}" text-anchor="end" fill="${palette.textMuted}" font-family="${FONT_FAMILY}" font-size="11" font-weight="500">${visibleTaskCount} visible</text>`,
  );
  return parts.join("\n  ");
}

interface TileViewport {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function renderCalendarHeader(
  layout: GanttLayoutModel,
  palette: SvgThemePalette,
  xRange?: { minX: number; maxX: number },
): string {
  const parts: string[] = [];
  const bgX = xRange ? xRange.minX : 0;
  const bgW = xRange ? xRange.maxX - xRange.minX : layout.totalTimelineWidth;
  parts.push(
    `<rect x="${bgX}" y="0" width="${bgW}" height="${layout.headerHeight}" fill="${palette.headerBg}" />`,
  );

  for (const cell of layout.topTierCells) {
    if (xRange && (cell.x + cell.width < xRange.minX || cell.x > xRange.maxX)) {
      continue;
    }
    parts.push(
      `<rect x="${cell.x}" y="${cell.y}" width="${cell.width}" height="${cell.height}" fill="${palette.headerBg}" stroke="${palette.border}" stroke-width="1" />`,
    );
    if (cell.width >= 24) {
      const label = truncateText(cell.label, cell.width - 12, 11);
      parts.push(
        `<text x="${cell.x + 8}" y="${cell.y + 17}" fill="${palette.textSecondary}" font-family="${FONT_FAMILY}" font-size="11" font-weight="600">${escapeXml(
          label,
        )}</text>`,
      );
    }
  }

  for (const cell of layout.bottomTierCells) {
    if (xRange && (cell.x + cell.width < xRange.minX || cell.x > xRange.maxX)) {
      continue;
    }
    const cellFill = cell.isWeekend ? palette.weekendBg : palette.headerBg;
    parts.push(
      `<rect x="${cell.x}" y="${cell.y}" width="${cell.width}" height="${cell.height}" fill="${cellFill}" stroke="${palette.border}" stroke-width="1" />`,
    );
    if (cell.width >= 14) {
      const fullLabel =
        cell.subLabel && cell.width >= 26
          ? `${cell.label} ${cell.subLabel}`
          : cell.label;
      const clipped = truncateText(fullLabel, cell.width - 4, 11);
      parts.push(
        `<text x="${cell.x + cell.width / 2}" y="${cell.y + 19}" text-anchor="middle" fill="${palette.textMuted}" font-family="${FONT_FAMILY}" font-size="11" font-weight="500">${escapeXml(
          clipped,
        )}</text>`,
      );
    }
  }

  if (
    layout.todayLineX !== null &&
    (!xRange ||
      (layout.todayLineX + 24 >= xRange.minX &&
        layout.todayLineX - 24 <= xRange.maxX))
  ) {
    const pillW = 38;
    const pillH = 15;
    const pillX = layout.todayLineX - pillW / 2;
    const pillY = layout.headerHeight - pillH - 2;
    parts.push(
      `<rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="7.5" fill="${palette.todayLine}" />`,
    );
    parts.push(
      `<text x="${layout.todayLineX}" y="${pillY + 11}" text-anchor="middle" fill="#FFFFFF" font-family="${FONT_FAMILY}" font-size="9" font-weight="700">TODAY</text>`,
    );
  }

  return parts.join("\n  ");
}

function renderLeftRows(
  rows: readonly LayoutRow[],
  leftColWidth: number,
  showProgress: boolean,
  palette: SvgThemePalette,
): string {
  const parts: string[] = [];

  for (const row of rows) {
    if (row.kind === "group") {
      const groupColor = row.group.color ?? "#4F46E5";
      const countLabel =
        row.visibleTaskCountInGroup !== undefined &&
        row.taskCountInGroup !== undefined &&
        row.visibleTaskCountInGroup !== row.taskCountInGroup
          ? `${row.visibleTaskCountInGroup}/${row.taskCountInGroup}`
          : `${row.taskCountInGroup ?? 0}`;

      parts.push(
        `<rect x="0" y="${row.y}" width="${leftColWidth}" height="${row.height}" fill="${palette.groupRowBg}" />`,
      );
      parts.push(
        `<line x1="0" y1="${row.y + row.height}" x2="${leftColWidth}" y2="${row.y + row.height}" stroke="${palette.border}" stroke-width="1" />`,
      );
      parts.push(
        `<rect x="10" y="${row.y + (row.height - 16) / 2}" width="4" height="16" rx="2" fill="${groupColor}" />`,
      );

      // Small chevron triangle
      const cx = 24;
      const cy = row.y + row.height / 2;
      const chevronPath = row.isCollapsed
        ? `M ${cx - 2} ${cy - 4} L ${cx + 3} ${cy} L ${cx - 2} ${cy + 4} Z`
        : `M ${cx - 4} ${cy - 2} L ${cx + 4} ${cy - 2} L ${cx} ${cy + 3} Z`;
      parts.push(`<path d="${chevronPath}" fill="${palette.textMuted}" />`);

      const label = truncateText(row.group.name, leftColWidth - 78, 12);
      parts.push(
        `<text x="36" y="${cy + 4}" fill="${palette.textPrimary}" font-family="${FONT_FAMILY}" font-size="12" font-weight="600">${escapeXml(
          label,
        )}</text>`,
      );

      const pillW = Math.max(22, countLabel.length * 7 + 10);
      const pillX = leftColWidth - pillW - 10;
      const pillY = cy - 8.5;
      parts.push(
        `<rect x="${pillX}" y="${pillY}" width="${pillW}" height="17" rx="8.5" fill="${palette.badgeBg}" />`,
      );
      parts.push(
        `<text x="${pillX + pillW / 2}" y="${cy + 3.5}" text-anchor="middle" fill="${palette.badgeText}" font-family="${FONT_FAMILY}" font-size="10" font-weight="600">${escapeXml(
          countLabel,
        )}</text>`,
      );
      continue;
    }

    const task = row.task!;
    const isMilestone = row.kind === "milestone";
    const progress = task.progress ?? 0;
    const indentPx = Math.max(0, row.depth - 1) * 18;
    const accentColor = task.color ?? row.group.color ?? "#4F46E5";
    const cy = row.y + row.height / 2;

    parts.push(
      `<rect x="0" y="${row.y}" width="${leftColWidth}" height="${row.height}" fill="${palette.bg}" />`,
    );
    parts.push(
      `<line x1="0" y1="${row.y + row.height}" x2="${leftColWidth}" y2="${row.y + row.height}" stroke="${palette.border}" stroke-width="1" />`,
    );

    if (row.depth >= 2) {
      const connX = 14 + indentPx - 11;
      parts.push(
        `<path d="M ${connX} ${row.y} L ${connX} ${cy} L ${connX + 8} ${cy}" fill="none" stroke="${palette.border}" stroke-width="1" />`,
      );
    }

    const iconCx = 18 + indentPx;
    if (isMilestone) {
      parts.push(
        `<polygon points="${iconCx},${cy - 5} ${iconCx + 5},${cy} ${iconCx},${cy + 5} ${iconCx - 5},${cy}" fill="${accentColor}" />`,
      );
    } else {
      parts.push(
        `<circle cx="${iconCx}" cy="${cy}" r="4" fill="${accentColor}" />`,
      );
    }

    const showPill = showProgress && !isMilestone;
    const reserveRight = showPill ? 52 : 16;
    const textX = iconCx + 11;
    const label = truncateText(
      task.name,
      leftColWidth - textX - reserveRight,
      12,
    );

    parts.push(
      `<text x="${textX}" y="${cy + 4}" fill="${
        row.depth >= 2 ? palette.textSecondary : palette.textPrimary
      }" font-family="${FONT_FAMILY}" font-size="12" font-weight="${
        row.depth >= 2 ? "400" : "500"
      }">${escapeXml(label)}</text>`,
    );

    if (showPill) {
      const pctText = `${progress}%`;
      const pillW = Math.max(30, pctText.length * 6.5 + 10);
      const pillX = leftColWidth - pillW - 10;
      const pillY = cy - 8.5;
      parts.push(
        `<rect x="${pillX}" y="${pillY}" width="${pillW}" height="17" rx="4" fill="${palette.badgeBg}" />`,
      );
      parts.push(
        `<text x="${pillX + pillW / 2}" y="${cy + 3.5}" text-anchor="middle" fill="${palette.badgeText}" font-family="${FONT_FAMILY}" font-size="10" font-weight="600">${pctText}</text>`,
      );
    }
  }

  return parts.join("\n  ");
}

function renderAvatarNode(
  avatar: LayoutAvatar,
  rowKey: string,
  palette: SvgThemePalette,
  clipDefs: string[],
): string {
  const parts: string[] = [];
  if (avatar.avatarDataUrl) {
    const clipId = `clip-av-${rowKey}-${avatar.memberId}`.replace(
      /[^a-zA-Z0-9_-]/g,
      "_",
    );
    clipDefs.push(
      `<clipPath id="${clipId}"><circle cx="${avatar.cx}" cy="${avatar.cy}" r="${avatar.radius}" /></clipPath>`,
    );
    parts.push(
      `<circle cx="${avatar.cx}" cy="${avatar.cy}" r="${avatar.radius + 1}" fill="${palette.ringBg}" />`,
    );
    parts.push(
      `<image x="${avatar.cx - avatar.radius}" y="${
        avatar.cy - avatar.radius
      }" width="${avatar.radius * 2}" height="${
        avatar.radius * 2
      }" href="${escapeXml(
        avatar.avatarDataUrl,
      )}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})" />`,
    );
  } else {
    parts.push(
      `<circle cx="${avatar.cx}" cy="${avatar.cy}" r="${avatar.radius}" fill="${avatar.bgColor}" stroke="${palette.ringBg}" stroke-width="1.5" />`,
    );
    parts.push(
      `<text x="${avatar.cx}" y="${avatar.cy + 3.2}" text-anchor="middle" fill="#FFFFFF" font-family="${FONT_FAMILY}" font-size="9" font-weight="700">${escapeXml(
        avatar.initials,
      )}</text>`,
    );
  }
  return parts.join("\n    ");
}

function renderDependencyArrowhead(
  dep: LayoutDependency,
  palette: SvgThemePalette,
): string {
  const pointsRight = dep.type === "FS" || dep.type === "SS";
  const tipX = dep.toX;
  const tipY = dep.toY;
  const baseX = pointsRight ? tipX - 6 : tipX + 6;
  return `<polygon points="${baseX},${tipY - 3.2} ${tipX},${tipY} ${baseX},${
    tipY + 3.2
  }" fill="${palette.depStroke}" />`;
}

function renderTimelineBody(
  layout: GanttLayoutModel,
  showProgress: boolean,
  palette: SvgThemePalette,
  clipPrefix: string,
  viewport?: TileViewport,
): { defs: string; body: string } {
  const parts: string[] = [];
  const clipDefs: string[] = [];
  const bodyH = Math.max(layout.totalBodyHeight, 1);

  const minX = viewport ? viewport.minX : 0;
  const maxX = viewport ? viewport.maxX : layout.totalTimelineWidth;
  const minY = viewport ? viewport.minY : 0;
  const maxY = viewport ? viewport.maxY : bodyH;
  const spanX = Math.max(maxX - minX, 0);
  const spanY = Math.max(maxY - minY, 0);

  // Weekend shading bands
  for (const band of layout.weekendBands) {
    if (viewport && (band.x + band.width < minX || band.x > maxX)) {
      continue;
    }
    parts.push(
      `<rect x="${band.x}" y="${minY}" width="${band.width}" height="${spanY}" fill="${palette.weekendBg}" fill-opacity="0.7" />`,
    );
  }

  // Vertical column gridlines
  for (const cell of layout.bottomTierCells) {
    const lineX = cell.x + cell.width;
    if (viewport && (lineX < minX - 1 || lineX > maxX + 1)) {
      continue;
    }
    parts.push(
      `<line x1="${lineX}" y1="${minY}" x2="${lineX}" y2="${maxY}" stroke="${palette.gridLine}" stroke-width="1" stroke-opacity="0.75" />`,
    );
  }

  // Horizontal row stripes & dividers
  for (const row of layout.rows) {
    if (viewport && (row.y + row.height < minY || row.y > maxY)) {
      continue;
    }
    if (row.kind === "group") {
      parts.push(
        `<rect x="${minX}" y="${row.y}" width="${spanX}" height="${row.height}" fill="${palette.groupRowBg}" fill-opacity="0.55" />`,
      );
    }
    parts.push(
      `<line x1="${minX}" y1="${row.y + row.height}" x2="${maxX}" y2="${
        row.y + row.height
      }" stroke="${palette.border}" stroke-width="1" />`,
    );
  }

  // Today vertical line
  if (
    layout.todayLineX !== null &&
    (!viewport || (layout.todayLineX >= minX - 2 && layout.todayLineX <= maxX + 2))
  ) {
    parts.push(
      `<line x1="${layout.todayLineX}" y1="${minY}" x2="${layout.todayLineX}" y2="${maxY}" stroke="${palette.todayLine}" stroke-width="1.5" stroke-opacity="0.85" />`,
    );
  }

  // Orthogonal dependency paths + vector arrowheads (culled to tile viewport + stub/gutter margin)
  const depPadX = 20;
  const depPadY = layout.rowHeight;
  for (const dep of layout.dependencies) {
    if (viewport) {
      const depMinX = Math.min(dep.fromX, dep.toX) - depPadX;
      const depMaxX = Math.max(dep.fromX, dep.toX) + depPadX;
      const depMinY = Math.min(dep.fromY, dep.toY) - depPadY;
      const depMaxY = Math.max(dep.fromY, dep.toY) + depPadY;
      if (
        depMaxX < minX ||
        depMinX > maxX ||
        depMaxY < minY ||
        depMinY > maxY
      ) {
        continue;
      }
    }
    parts.push(
      `<path d="${dep.path}" fill="none" stroke="${palette.depStroke}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />`,
    );
    parts.push(renderDependencyArrowhead(dep, palette));
  }

  // Bars, rollups, milestones, avatars, and right-side labels (culled to tile viewport)
  for (const bar of layout.bars) {
    if (viewport) {
      const barMinX = bar.x - 6;
      const barMaxX = Math.max(bar.x + bar.width, bar.rightBoundX) + 12;
      const barMinY = Math.min(bar.y, bar.labelY - 14) - 4;
      const barMaxY = Math.max(bar.y + bar.height, bar.labelY + 14) + 6;
      if (
        barMaxX < minX ||
        barMinX > maxX ||
        barMaxY < minY ||
        barMinY > maxY
      ) {
        continue;
      }
    }
    parts.push(renderBarNode(bar, showProgress, palette, clipDefs, clipPrefix));
  }

  return {
    defs: clipDefs.join("\n  "),
    body: parts.join("\n  "),
  };
}

function renderBarNode(
  bar: LayoutBar,
  showProgress: boolean,
  palette: SvgThemePalette,
  clipDefs: string[],
  clipPrefix: string,
): string {
  const parts: string[] = [];

  if (bar.kind === "rollup") {
    const r = bar.height / 2;
    parts.push(
      `<rect x="${bar.x}" y="${bar.y}" width="${bar.width}" height="${bar.height}" rx="${r}" fill="${bar.fillColor}" fill-opacity="0.2" stroke="${bar.fillColor}" stroke-opacity="0.45" stroke-width="1" />`,
    );
    if (showProgress && bar.progressWidth > 0) {
      parts.push(
        `<rect x="${bar.x}" y="${bar.y}" width="${bar.progressWidth}" height="${bar.height}" rx="${r}" fill="${bar.fillColor}" />`,
      );
    }
    // Rollup bracket end-ticks
    parts.push(
      `<rect x="${bar.x}" y="${bar.y + bar.height - 1}" width="4" height="5" rx="1" fill="${bar.fillColor}" />`,
    );
    parts.push(
      `<rect x="${bar.x + bar.width - 4}" y="${
        bar.y + bar.height - 1
      }" width="4" height="5" rx="1" fill="${bar.fillColor}" />`,
    );
    parts.push(
      `<text x="${bar.labelX}" y="${bar.labelY + 3.5}" fill="${palette.textMuted}" font-family="${FONT_FAMILY}" font-size="11" font-weight="600">${escapeXml(
        bar.labelText,
      )}</text>`,
    );
    return parts.join("\n  ");
  }

  if (bar.kind === "milestone") {
    const cx = bar.x + bar.width / 2;
    const cy = bar.y + bar.height / 2;
    const half = bar.width / 2;
    parts.push(
      `<polygon points="${cx},${cy - half} ${cx + half},${cy} ${cx},${
        cy + half
      } ${cx - half},${cy}" fill="${bar.fillColor}" stroke="${palette.ringBg}" stroke-width="1.5" />`,
    );
  } else {
    parts.push(
      `<rect x="${bar.x}" y="${bar.y}" width="${bar.width}" height="${
        bar.height
      }" rx="6" fill="${bar.fillColor}" fill-opacity="${
        showProgress ? "0.78" : "1"
      }" />`,
    );
    if (showProgress && bar.progressWidth > 0) {
      const clipId = `${clipPrefix}-bar-${bar.rowId}`.replace(
        /[^a-zA-Z0-9_-]/g,
        "_",
      );
      clipDefs.push(
        `<clipPath id="${clipId}"><rect x="${bar.x}" y="${bar.y}" width="${bar.width}" height="${bar.height}" rx="6" /></clipPath>`,
      );
      parts.push(
        `<rect x="${bar.x}" y="${bar.y}" width="${bar.progressWidth}" height="${bar.height}" fill="${bar.fillColor}" clip-path="url(#${clipId})" />`,
      );
      parts.push(
        `<rect x="${bar.x}" y="${bar.y}" width="${bar.progressWidth}" height="${bar.height}" fill="#000000" fill-opacity="0.14" clip-path="url(#${clipId})" />`,
      );
    }
  }

  for (const avatar of bar.avatars) {
    parts.push(
      renderAvatarNode(avatar, `${clipPrefix}-${bar.rowId}`, palette, clipDefs),
    );
  }

  if (bar.overflowAvatarCount > 0 && bar.overflowBadgeX !== null) {
    const radius = bar.avatars[0]?.radius ?? 10;
    const cx = bar.overflowBadgeX + radius;
    parts.push(
      `<circle cx="${cx}" cy="${bar.labelY}" r="${radius}" fill="${palette.badgeBg}" stroke="${palette.ringBg}" stroke-width="1.5" />`,
    );
    parts.push(
      `<text x="${cx}" y="${bar.labelY + 3}" text-anchor="middle" fill="${palette.badgeText}" font-family="${FONT_FAMILY}" font-size="9" font-weight="600">+${bar.overflowAvatarCount}</text>`,
    );
  }

  parts.push(
    `<text x="${bar.labelX}" y="${bar.labelY + 4}" fill="${palette.textSecondary}" font-family="${FONT_FAMILY}" font-size="12" font-weight="500">${escapeXml(
      bar.labelText,
    )}</text>`,
  );

  return parts.join("\n  ");
}

function renderLegendStrip(
  project: TopGanttProject,
  width: number,
  y: number,
  palette: SvgThemePalette,
): string {
  const parts: string[] = [];
  parts.push(
    `<rect x="0" y="${y}" width="${width}" height="${EXPORT_LEGEND_HEIGHT}" fill="${palette.headerBg}" />`,
  );
  parts.push(
    `<line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="${palette.border}" stroke-width="1" />`,
  );

  const cy = y + EXPORT_LEGEND_HEIGHT / 2;
  let cursorX = 14;
  const maxCursorX = width - 220;

  parts.push(
    `<text x="${cursorX}" y="${cy + 3.5}" fill="${palette.textMuted}" font-family="${FONT_FAMILY}" font-size="10" font-weight="700">LEGEND</text>`,
  );
  cursorX += 52;

  for (const group of project.groups) {
    if (cursorX > maxCursorX) {
      break;
    }
    const color = group.color ?? "#4F46E5";
    const label = truncateText(group.name, 140, 10);
    parts.push(
      `<rect x="${cursorX}" y="${cy - 4.5}" width="10" height="9" rx="2" fill="${color}" />`,
    );
    cursorX += 14;
    parts.push(
      `<text x="${cursorX}" y="${cy + 3.5}" fill="${palette.textSecondary}" font-family="${FONT_FAMILY}" font-size="10" font-weight="500">${escapeXml(
        label,
      )}</text>`,
    );
    cursorX += Math.ceil(label.length * 10 * 0.56) + 14;
  }

  // Milestone diamond + dependency key on right side of legend strip
  const rightItems = [
    "◆ Milestone",
    "→ Dependencies (FS / SS / FF / SF)",
  ];
  const rightText = rightItems.join("   ·   ");
  if (width >= 420) {
    parts.push(
      `<text x="${width - 14}" y="${cy + 3.5}" text-anchor="end" fill="${palette.textMuted}" font-family="${FONT_FAMILY}" font-size="10" font-weight="500">${escapeXml(
        rightText,
      )}</text>`,
    );
  }

  return parts.join("\n  ");
}

/**
 * Generates a completely self-contained, standalone `<svg>` document directly from
 * `calculateGanttLayout()`, using inline SVG attributes only (no Tailwind classes, no foreignObject).
 */
export function renderGanttSvg(options: SvgRenderOptions): string {
  const {
    project,
    layout,
    theme = "light",
    includeHeader = true,
    includeLegend = false,
    showProgress = true,
    leftColWidth = DEFAULT_EXPORT_LEFT_COL_WIDTH,
  } = options;

  const palette = getPalette(theme);
  const bannerHeight = includeHeader ? EXPORT_BANNER_HEIGHT : 0;
  const legendHeight = includeLegend ? EXPORT_LEGEND_HEIGHT : 0;
  const totalWidth = leftColWidth + layout.totalTimelineWidth;
  const bodyHeight = Math.max(layout.totalBodyHeight, 1);
  const totalHeight =
    bannerHeight + layout.headerHeight + bodyHeight + legendHeight;
  const visibleTaskCount = layout.rows.filter((r) => r.kind !== "group").length;

  const { defs: timelineClipDefs, body: timelineBodySvg } = renderTimelineBody(
    layout,
    showProgress,
    palette,
    "full",
  );

  const leftClipId = "full-left-col-clip";
  const bodyClipId = "full-timeline-body-clip";
  const headerClipId = "full-timeline-header-clip";

  const bannerSvg = renderTitleBanner(
    project,
    totalWidth,
    bannerHeight,
    palette,
    "full",
  );

  const cornerSvg = renderTopLeftCornerHeader(
    leftColWidth,
    layout.headerHeight,
    visibleTaskCount,
    palette,
  );
  const calendarHeaderSvg = renderCalendarHeader(layout, palette);
  const leftRowsSvg = renderLeftRows(
    layout.rows,
    leftColWidth,
    showProgress,
    palette,
  );
  const legendSvg = includeLegend
    ? renderLegendStrip(
        project,
        totalWidth,
        bannerHeight + layout.headerHeight + bodyHeight,
        palette,
      )
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${totalHeight}" viewBox="0 0 ${totalWidth} ${totalHeight}">
  <defs>
    <clipPath id="${leftClipId}">
      <rect x="0" y="0" width="${leftColWidth}" height="${bodyHeight}" />
    </clipPath>
    <clipPath id="${headerClipId}">
      <rect x="0" y="0" width="${layout.totalTimelineWidth}" height="${layout.headerHeight}" />
    </clipPath>
    <clipPath id="${bodyClipId}">
      <rect x="0" y="0" width="${layout.totalTimelineWidth}" height="${bodyHeight}" />
    </clipPath>
    ${timelineClipDefs}
  </defs>
  <rect x="0" y="0" width="${totalWidth}" height="${totalHeight}" fill="${palette.bg}" />
  ${bannerSvg}
  <g transform="translate(0, ${bannerHeight})">
    ${cornerSvg}
  </g>
  <g transform="translate(${leftColWidth}, ${bannerHeight})" clip-path="url(#${headerClipId})">
    ${calendarHeaderSvg}
  </g>
  <g transform="translate(0, ${bannerHeight + layout.headerHeight})" clip-path="url(#${leftClipId})">
    ${leftRowsSvg}
    <line x1="${leftColWidth}" y1="0" x2="${leftColWidth}" y2="${bodyHeight}" stroke="${palette.border}" stroke-width="1" />
  </g>
  <g transform="translate(${leftColWidth}, ${bannerHeight + layout.headerHeight})" clip-path="url(#${bodyClipId})">
    ${timelineBodySvg}
  </g>
  ${legendSvg}
  <rect x="0.5" y="0.5" width="${totalWidth - 1}" height="${totalHeight - 1}" fill="none" stroke="${palette.border}" stroke-width="1" />
</svg>`;
}

/**
 * Generates a cropped tile `<svg>` for Multi-Page Tiled Vector PDF export,
 * repeating the Top-Left corner header, Left Task Column, and Top Calendar Header
 * on every tile along with a page coordinate footer.
 */
export function renderGanttTileSvg(options: TileSvgRenderOptions): string {
  const {
    project,
    layout,
    theme = "light",
    includeHeader = true,
    showProgress = true,
    leftColWidth = DEFAULT_EXPORT_LEFT_COL_WIDTH,
    rowTile,
    colTile,
    pageNumber,
    totalPages,
    totalRowTiles,
    totalColTiles,
    footerHeight = EXPORT_FOOTER_HEIGHT,
    targetWidth,
  } = options;

  const palette = getPalette(theme);
  const bannerHeight =
    includeHeader && rowTile.rowIndex === 0 ? EXPORT_BANNER_HEIGHT : 0;
  const contentWidth = leftColWidth + colTile.width;
  const svgWidth = Math.max(contentWidth, targetWidth ?? contentWidth);
  const svgHeight =
    bannerHeight + layout.headerHeight + rowTile.height + footerHeight;

  const clipPrefix = `tile-r${rowTile.rowIndex}-c${colTile.colIndex}`;
  const visibleTaskCount = layout.rows.filter((r) => r.kind !== "group").length;

  const tileViewport: TileViewport = {
    minX: colTile.x,
    maxX: colTile.x + colTile.width,
    minY: rowTile.y,
    maxY: rowTile.y + rowTile.height,
  };

  const { defs: timelineClipDefs, body: timelineBodySvg } = renderTimelineBody(
    layout,
    showProgress,
    palette,
    clipPrefix,
    tileViewport,
  );

  const tileRows = layout.rows.slice(rowTile.startRowIdx, rowTile.endRowIdx + 1);
  const leftRowsSvg = renderLeftRows(
    tileRows,
    leftColWidth,
    showProgress,
    palette,
  );

  const cornerSvg = renderTopLeftCornerHeader(
    leftColWidth,
    layout.headerHeight,
    visibleTaskCount,
    palette,
  );
  const calendarHeaderSvg = renderCalendarHeader(layout, palette, {
    minX: colTile.x,
    maxX: colTile.x + colTile.width,
  });
  const bannerSvg = renderTitleBanner(
    project,
    svgWidth,
    bannerHeight,
    palette,
    clipPrefix,
  );

  const leftClipId = `${clipPrefix}-left-clip`;
  const headerClipId = `${clipPrefix}-header-clip`;
  const bodyClipId = `${clipPrefix}-body-clip`;

  const footerText = `${project.project.title} — Page ${pageNumber} of ${totalPages} (Row ${
    rowTile.rowIndex + 1
  }/${totalRowTiles}, Col ${colTile.colIndex + 1}/${totalColTiles})`;
  const footerY =
    bannerHeight + layout.headerHeight + rowTile.height + footerHeight - 9;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidth}" height="${svgHeight}" viewBox="0 0 ${svgWidth} ${svgHeight}">
  <defs>
    <clipPath id="${leftClipId}">
      <rect x="0" y="0" width="${leftColWidth}" height="${rowTile.height}" />
    </clipPath>
    <clipPath id="${headerClipId}">
      <rect x="0" y="0" width="${colTile.width}" height="${layout.headerHeight}" />
    </clipPath>
    <clipPath id="${bodyClipId}">
      <rect x="0" y="0" width="${colTile.width}" height="${rowTile.height}" />
    </clipPath>
    ${timelineClipDefs}
  </defs>
  <rect x="0" y="0" width="${svgWidth}" height="${svgHeight}" fill="${palette.bg}" />
  ${bannerSvg}
  <g transform="translate(0, ${bannerHeight})">
    ${cornerSvg}
  </g>
  <g transform="translate(${leftColWidth}, ${bannerHeight})" clip-path="url(#${headerClipId})">
    <g transform="translate(${-colTile.x}, 0)">
      ${calendarHeaderSvg}
    </g>
    <line x1="${colTile.width}" y1="0" x2="${colTile.width}" y2="${layout.headerHeight}" stroke="${palette.border}" stroke-width="1" />
  </g>
  <g transform="translate(0, ${bannerHeight + layout.headerHeight})" clip-path="url(#${leftClipId})">
    <g transform="translate(0, ${-rowTile.y})">
      ${leftRowsSvg}
    </g>
    <line x1="${leftColWidth}" y1="0" x2="${leftColWidth}" y2="${rowTile.height}" stroke="${palette.border}" stroke-width="1" />
  </g>
  <g transform="translate(${leftColWidth}, ${bannerHeight + layout.headerHeight})" clip-path="url(#${bodyClipId})">
    <g transform="translate(${-colTile.x}, ${-rowTile.y})">
      ${timelineBodySvg}
    </g>
    <line x1="${colTile.width}" y1="0" x2="${colTile.width}" y2="${rowTile.height}" stroke="${palette.border}" stroke-width="1" />
  </g>
  <rect x="0.5" y="0.5" width="${contentWidth - 1}" height="${
    bannerHeight + layout.headerHeight + rowTile.height - 1
  }" fill="none" stroke="${palette.border}" stroke-width="1" />
  <text x="4" y="${footerY}" fill="${palette.textMuted}" font-family="${FONT_FAMILY}" font-size="10" font-weight="500">${escapeXml(
    footerText,
  )}</text>
</svg>`;
}
