import { describe, expect, it } from "vitest";
import sampleProjectRaw from "../../fixtures/sample-project.json";
import { calculateGanttLayout, type GanttViewState } from "../engine/layout.ts";
import type { TopGanttProject } from "../engine/types.ts";
import { calculatePdfTiles } from "./pdfExporter.ts";
import {
  DESKTOP_CANVAS_MAX_DIMENSION,
  MOBILE_CANVAS_MAX_DIMENSION,
  detectMobileDevice,
  evaluatePngGuardrail,
} from "./pngExporter.ts";

const sampleProject = sampleProjectRaw as TopGanttProject;

function createViewState(
  overrides: Partial<GanttViewState> = {},
): GanttViewState {
  return {
    zoom: "day",
    density: "comfortable",
    collapsedGroupIds: new Set<string>(),
    filters: {
      assigneeIds: [],
      groupIds: [],
      tags: [],
      searchQuery: "",
    },
    toggles: {
      showAvatars: true,
      showProgress: true,
      showDependencies: true,
      showGroupRollups: true,
      showWeekends: true,
      showTodayLine: true,
    },
    ...overrides,
  };
}

describe("exportMath — PNG guardrails & PDF tiling geometry", () => {
  it("steps down PNG DPR (2 -> 1.5 -> 1) and blocks oversized canvases safely", () => {
    // 2x Retina allowed on normal desktop chart
    const normal = evaluatePngGuardrail(1400, 800, false);
    expect(normal.allowed).toBe(true);
    expect(normal.dpr).toBe(2);
    expect(normal.outputWidth).toBe(2800);
    expect(normal.outputHeight).toBe(1600);
    expect(normal.downgradedFrom2x).toBe(false);

    // 10,000px width -> 2x is 20,000 (>16,384), steps down to 1.5x (15,000)
    const step15 = evaluatePngGuardrail(10_000, 2000, false);
    expect(step15.allowed).toBe(true);
    expect(step15.dpr).toBe(1.5);
    expect(step15.outputWidth).toBe(15_000);
    expect(step15.downgradedFrom2x).toBe(true);

    // 14,000px width -> 1.5x is 21,000, steps down to 1x (14,000)
    const step1 = evaluatePngGuardrail(14_000, 2000, false);
    expect(step1.allowed).toBe(true);
    expect(step1.dpr).toBe(1);
    expect(step1.outputWidth).toBe(14_000);
    expect(step1.downgradedFrom2x).toBe(true);

    // >16,384px width -> blocked cleanly with actionable message
    const blockedDesktop = evaluatePngGuardrail(
      DESKTOP_CANVAS_MAX_DIMENSION + 500,
      1200,
      false,
    );
    expect(blockedDesktop.allowed).toBe(false);
    expect(blockedDesktop.reason).toContain("Single-Sheet SVG");
    expect(blockedDesktop.reason).toContain("Multi-Page Tiled PDF");

    // Mobile 4,096px guardrail
    const mobileStep = evaluatePngGuardrail(2500, 1000, true);
    expect(mobileStep.allowed).toBe(true);
    expect(mobileStep.dpr).toBe(1.5);

    const mobileBlocked = evaluatePngGuardrail(
      MOBILE_CANVAS_MAX_DIMENSION + 100,
      1000,
      true,
    );
    expect(mobileBlocked.allowed).toBe(false);

    // iPadOS Safari reports a Macintosh UA with touch points > 1 (L5)
    expect(
      detectMobileDevice(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
        5,
      ),
    ).toBe(true);
    expect(
      detectMobileDevice(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
        0,
      ),
    ).toBe(false);
  });

  it("partitions PDF pages strictly on whole row boundaries and contiguous horizontal timeline tiles", () => {
    // Expand project tasks so it spans multiple vertical row tiles as well as horizontal tiles
    const manyTasksProject: TopGanttProject = JSON.parse(
      JSON.stringify(sampleProject),
    ) as TopGanttProject;
    for (let i = 0; i < 20; i++) {
      manyTasksProject.tasks.push({
        ...sampleProject.tasks[0],
        id: `t_extra_${i}`,
        name: `Extra Task ${i + 1}`,
      });
    }

    const layout = calculateGanttLayout(manyTasksProject, createViewState());
    const plan = calculatePdfTiles(layout, "a4", "landscape", true, 300);

    expect(plan.rowTiles.length).toBeGreaterThanOrEqual(2);
    expect(plan.colTiles.length).toBeGreaterThanOrEqual(3);
    expect(plan.totalPages).toBe(plan.rowTiles.length * plan.colTiles.length);

    // Verify whole-row vertical partitioning with zero gaps or mid-row splits
    let expectedStartRow = 0;
    let totalCoveredHeight = 0;
    for (const tile of plan.rowTiles) {
      expect(tile.startRowIdx).toBe(expectedStartRow);
      expect(tile.endRowIdx).toBeGreaterThanOrEqual(tile.startRowIdx);

      const sliceRows = layout.rows.slice(tile.startRowIdx, tile.endRowIdx + 1);
      const sliceSum = sliceRows.reduce((acc, r) => acc + r.height, 0);
      expect(tile.height).toBe(sliceSum);
      expect(tile.y).toBe(sliceRows[0].y);

      expectedStartRow = tile.endRowIdx + 1;
      totalCoveredHeight += tile.height;
    }
    expect(expectedStartRow).toBe(layout.rows.length);
    expect(totalCoveredHeight).toBe(layout.totalBodyHeight);

    // Verify contiguous horizontal column tiling covering [0, totalTimelineWidth]
    let expectedX = 0;
    for (const col of plan.colTiles) {
      expect(col.x).toBeCloseTo(expectedX, 5);
      expect(col.width).toBeGreaterThan(0);
      expectedX = col.x + col.width;
    }
    expect(expectedX).toBeCloseTo(layout.totalTimelineWidth, 5);
  });
});
