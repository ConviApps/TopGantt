import { slugifyProjectTitle } from "../services/localDb.ts";

export interface PngGuardrailResult {
  allowed: boolean;
  dpr: number;
  outputWidth: number;
  outputHeight: number;
  maxDimension: number;
  maxPixels: number;
  downgradedFrom2x: boolean;
  reason?: string;
}

export const DESKTOP_CANVAS_MAX_DIMENSION = 16_384;
export const DESKTOP_CANVAS_MAX_PIXELS = 16_384 * 16_384; // 268,435,456 px
export const MOBILE_CANVAS_MAX_DIMENSION = 4_096;
export const MOBILE_CANVAS_MAX_PIXELS = 4_096 * 4_096; // 16,777,216 px

const DPR_CANDIDATES = [2, 1.5, 1] as const;

export function detectMobileDevice(
  uaOverride?: string,
  maxTouchPointsOverride?: number,
): boolean {
  const ua =
    uaOverride ??
    (typeof navigator !== "undefined" ? navigator.userAgent || "" : "");
  const touchPoints =
    maxTouchPointsOverride ??
    (typeof navigator !== "undefined" ? navigator.maxTouchPoints || 0 : 0);

  if (/iPhone|iPad|iPod|Android/i.test(ua)) {
    return true;
  }
  // iPadOS 13+ reports a Macintosh user agent with multi-touch support.
  return touchPoints > 1 && /Macintosh/i.test(ua);
}

/**
 * Evaluates browser `<canvas>` pixel-limit guardrails and selects the highest safe DPR
 * (`2 -> 1.5 -> 1`). Blocks export with an actionable message if even `1x` exceeds limits.
 */
export function evaluatePngGuardrail(
  svgWidth: number,
  svgHeight: number,
  isMobile: boolean = detectMobileDevice(),
): PngGuardrailResult {
  const maxDimension = isMobile
    ? MOBILE_CANVAS_MAX_DIMENSION
    : DESKTOP_CANVAS_MAX_DIMENSION;
  const maxPixels = isMobile
    ? MOBILE_CANVAS_MAX_PIXELS
    : DESKTOP_CANVAS_MAX_PIXELS;

  const safeW = Math.max(1, Math.ceil(svgWidth));
  const safeH = Math.max(1, Math.ceil(svgHeight));

  for (const dpr of DPR_CANDIDATES) {
    const outW = Math.ceil(safeW * dpr);
    const outH = Math.ceil(safeH * dpr);
    if (
      outW <= maxDimension &&
      outH <= maxDimension &&
      outW * outH <= maxPixels
    ) {
      return {
        allowed: true,
        dpr,
        outputWidth: outW,
        outputHeight: outH,
        maxDimension,
        maxPixels,
        downgradedFrom2x: dpr < 2,
        reason:
          dpr < 2
            ? `Scaled PNG down from 2× to ${dpr}× (${outW.toLocaleString()} × ${outH.toLocaleString()} px) to stay within browser canvas limits.`
            : undefined,
      };
    }
  }

  return {
    allowed: false,
    dpr: 1,
    outputWidth: safeW,
    outputHeight: safeH,
    maxDimension,
    maxPixels,
    downgradedFrom2x: true,
    reason:
      `Chart dimensions (${safeW.toLocaleString()} × ${safeH.toLocaleString()} px) exceed this device's safe PNG canvas limit (${maxDimension.toLocaleString()} px). ` +
      `Use Single-Sheet SVG, Multi-Page Tiled PDF, switch to Month/Quarter zoom, or enable Date Range Cropping.`,
  };
}

/**
 * Parses `width` and `height` numeric attributes from a standalone SVG string.
 */
export function parseSvgDimensions(svgMarkup: string): {
  width: number;
  height: number;
} {
  const widthMatch = /\bwidth="(\d+(?:\.\d+)?)"/.exec(svgMarkup);
  const heightMatch = /\bheight="(\d+(?:\.\d+)?)"/.exec(svgMarkup);
  return {
    width: widthMatch ? Number(widthMatch[1]) : 1200,
    height: heightMatch ? Number(heightMatch[1]) : 600,
  };
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Triggers download of a standalone `.svg` file.
 */
export function downloadGanttSvg(
  svgMarkup: string,
  projectTitle: string,
): void {
  const blob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
  triggerDownload(blob, `${slugifyProjectTitle(projectTitle)}.svg`);
}

export interface PngExportOutcome {
  ok: boolean;
  guardrail: PngGuardrailResult;
  error?: string;
}

/**
 * Serializes a standalone SVG to a Blob URL, rasterizes it onto an offscreen `<canvas>`
 * respecting browser pixel-limit guardrails, and triggers a `.png` download.
 */
export async function exportGanttPng(
  svgMarkup: string,
  projectTitle: string,
  isMobile: boolean = detectMobileDevice(),
): Promise<PngExportOutcome> {
  const { width, height } = parseSvgDimensions(svgMarkup);
  const guardrail = evaluatePngGuardrail(width, height, isMobile);

  if (!guardrail.allowed) {
    return {
      ok: false,
      guardrail,
      error: guardrail.reason,
    };
  }

  const svgBlob = new Blob([svgMarkup], {
    type: "image/svg+xml;charset=utf-8",
  });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () =>
        reject(new Error("Failed to load serialized SVG into image element."));
      image.src = svgUrl;
    });

    const canvas = document.createElement("canvas");
    canvas.width = guardrail.outputWidth;
    canvas.height = guardrail.outputHeight;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return {
        ok: false,
        guardrail,
        error: "Unable to acquire 2D canvas context for PNG export.",
      };
    }

    ctx.scale(guardrail.dpr, guardrail.dpr);
    ctx.drawImage(img, 0, 0, width, height);

    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );

    if (!pngBlob) {
      return {
        ok: false,
        guardrail,
        error:
          "Browser returned an empty PNG canvas. Try exporting as SVG or Multi-Page Tiled PDF.",
      };
    }

    triggerDownload(pngBlob, `${slugifyProjectTitle(projectTitle)}.png`);
    return { ok: true, guardrail };
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}
