import { describe, expect, it } from "vitest";
import sampleProjectRaw from "../../fixtures/sample-project.json";
import { calculateGanttLayout, type GanttViewState } from "../engine/layout.ts";
import type { TopGanttProject } from "../engine/types.ts";
import { calculatePdfTiles } from "./pdfExporter.ts";
import { escapeXml, renderGanttSvg, renderGanttTileSvg } from "./svgRenderer.ts";

const sampleProject = sampleProjectRaw as TopGanttProject;

function createViewState(
  overrides: Partial<GanttViewState> = {},
): GanttViewState {
  return {
    zoom: "week",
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

describe("svgRenderer — standalone & tiled vector SVG generation", () => {
  it("generates valid standalone SVG without foreignObject and escapes XML special characters", () => {
    const xssProject: TopGanttProject = JSON.parse(
      JSON.stringify(sampleProject),
    ) as TopGanttProject;
    xssProject.project.title = 'Launch <script>alert("xss")</script> & Plan';
    xssProject.groups[0].name = "Phase <1> & Strategy";
    xssProject.tasks[0].name = `Kickoff <img src=x onerror="alert(1)">`;

    const layout = calculateGanttLayout(xssProject, createViewState());
    const svg = renderGanttSvg({
      project: xssProject,
      layout,
      theme: "light",
      includeHeader: true,
      showProgress: true,
    });

    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg.trimEnd().endsWith("</svg>")).toBe(true);
    expect(svg.toLowerCase()).not.toContain("<foreignobject");
    expect(svg).not.toContain("<script>");
    expect(svg).toContain(
      "Launch &lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; Plan",
    );
    expect(svg).toContain("Phase &lt;1&gt; &amp; Strategy");
  });

  it("renders embedded Base64 avatar clipPath + image alongside initials fallback", () => {
    const proj: TopGanttProject = JSON.parse(
      JSON.stringify(sampleProject),
    ) as TopGanttProject;
    const sampleDataUrl =
      "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
    proj.project.logo = sampleDataUrl;
    proj.members![0].avatar = sampleDataUrl; // Sarah Chen embedded

    const layout = calculateGanttLayout(proj, createViewState());
    const svg = renderGanttSvg({ project: proj, layout, theme: "dark" });

    expect(svg).toContain("<clipPath id=");
    expect(svg).toContain(`href="${sampleDataUrl}"`);
    expect(svg).toContain('preserveAspectRatio="xMidYMid meet"');
    // Marcus Rivera has no embedded Data URL -> deterministic initials fallback
    expect(svg).toContain(">MR</text>");
  });

  it("renders a compact group & dependency legend strip when includeLegend is enabled", () => {
    const layout = calculateGanttLayout(sampleProject, createViewState());
    const withoutLegend = renderGanttSvg({
      project: sampleProject,
      layout,
      includeLegend: false,
    });
    const withLegend = renderGanttSvg({
      project: sampleProject,
      layout,
      includeLegend: true,
    });

    expect(withoutLegend).not.toContain(">LEGEND</text>");
    expect(withLegend).toContain(">LEGEND</text>");
    expect(withLegend).toContain("1. Discovery");
    expect(withLegend).toContain("Dependencies (FS / SS / FF / SF)");
  });

  it("supports custom dateRangeOverride cropping and tiled SVG rendering", () => {
    const fullLayout = calculateGanttLayout(sampleProject, createViewState());
    const croppedLayout = calculateGanttLayout(
      sampleProject,
      createViewState({
        dateRangeOverride: {
          startDate: "2026-04-01",
          endDate: "2026-04-15",
        },
      }),
    );

    expect(croppedLayout.totalTimelineWidth).toBeLessThan(
      fullLayout.totalTimelineWidth,
    );

    const tileSvg = renderGanttTileSvg({
      project: sampleProject,
      layout: fullLayout,
      theme: "light",
      includeHeader: true,
      showProgress: true,
      rowTile: {
        rowIndex: 0,
        startRowIdx: 0,
        endRowIdx: 4,
        y: 0,
        height: fullLayout.rowHeight * 5,
      },
      colTile: {
        colIndex: 1,
        x: 400,
        width: 500,
      },
      pageNumber: 2,
      totalPages: 4,
      totalRowTiles: 2,
      totalColTiles: 2,
    });

    expect(tileSvg).toContain("TASK / GROUP");
    expect(tileSvg).toContain(
      "Nova Platform — Web Redesign &amp; Launch — Page 2 of 4 (Row 1/2, Col 2/2)",
    );
  });

  it("culls off-tile SVG elements in renderGanttTileSvg to avoid duplicating the full chart per page (H5)", () => {
    const dayLayout = calculateGanttLayout(
      sampleProject,
      createViewState({ zoom: "day" }),
    );
    const fullSvg = renderGanttSvg({
      project: sampleProject,
      layout: dayLayout,
      theme: "light",
      includeHeader: true,
      showProgress: true,
    });
    const plan = calculatePdfTiles(dayLayout, "a4", "landscape", true);
    expect(plan.totalPages).toBeGreaterThan(2);

    let totalTileChars = 0;
    const tileSvgs: string[][] = [];
    let page = 0;

    for (const rowTile of plan.rowTiles) {
      const rowList: string[] = [];
      for (const colTile of plan.colTiles) {
        page += 1;
        const svg = renderGanttTileSvg({
          project: sampleProject,
          layout: dayLayout,
          theme: "light",
          includeHeader: true,
          showProgress: true,
          leftColWidth: plan.leftColWidth,
          rowTile,
          colTile,
          pageNumber: page,
          totalPages: plan.totalPages,
          totalRowTiles: plan.rowTiles.length,
          totalColTiles: plan.colTiles.length,
        });
        totalTileChars += svg.length;
        rowList.push(svg);
      }
      tileSvgs.push(rowList);
    }

    // Previously 8 tiles summed to ~7.3x the full SVG; with culling (plus intentional
    // repeating left columns & calendar headers on every tile) it drops under 3x.
    expect(totalTileChars).toBeLessThan(fullSvg.length * 3);

    // Top-left tile includes early kickoff task and excludes late launch milestone
    expect(tileSvgs[0][0]).toContain("Kickoff");
    expect(tileSvgs[0][0]).not.toContain("Public Launch");

    // A bar crossing a column boundary must appear in both adjacent column tiles
    const boundaryCol = plan.colTiles[0].x + plan.colTiles[0].width;
    const crossingBar = dayLayout.bars.find(
      (b) =>
        b.kind === "task" &&
        b.x < boundaryCol &&
        b.x + b.width > boundaryCol,
    );
    if (crossingBar) {
      const rowTileIdx = plan.rowTiles.findIndex(
        (rt) => crossingBar.y >= rt.y && crossingBar.y < rt.y + rt.height,
      );
      expect(rowTileIdx).toBeGreaterThanOrEqual(0);
      const escapedName = escapeXml(crossingBar.task!.name);
      expect(tileSvgs[rowTileIdx][0]).toContain(escapedName);
      expect(tileSvgs[rowTileIdx][1]).toContain(escapedName);
    }
  });
});
