import { describe, expect, it } from "vitest";
import sampleProjectRaw from "../../fixtures/sample-project.json";
import {
  buildRoundedOrthogonalPath,
  calculateGanttLayout,
  getDeterministicMemberColor,
  getMemberInitials,
  type GanttViewState,
} from "./layout.ts";
import type { TopGanttProject } from "./types.ts";

const sampleProject = sampleProjectRaw as TopGanttProject;

function createBaseViewState(
  overrides: Partial<GanttViewState> = {},
): GanttViewState {
  return {
    zoom: "week",
    fitToScreen: false,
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

describe("layout — calculateGanttLayout", () => {
  it("computes group rollups with earliest start, latest end, and duration-weighted progress (even when collapsed)", () => {
    const expanded = calculateGanttLayout(sampleProject, createBaseViewState());

    const discoveryRow = expanded.rows.find(
      (r) => r.kind === "group" && r.id === "g_discovery",
    );
    expect(discoveryRow?.rollup).toBeDefined();
    expect(discoveryRow!.rollup!.startDate).toBe("2026-03-16");
    expect(discoveryRow!.rollup!.endDate).toBe("2026-03-30");
    // t_kickoff: 3d@100%, t_user_research: 9d@100%, t_spec_signoff (milestone): excluded from progress weighting
    expect(discoveryRow!.rollup!.progress).toBe(100);

    const designRow = expanded.rows.find(
      (r) => r.kind === "group" && r.id === "g_design",
    );
    expect(designRow?.rollup?.startDate).toBe("2026-03-31");
    expect(designRow?.rollup?.endDate).toBe("2026-04-20");
    // Leaf non-milestone tasks: t_wireframes (8d@100%), t_design_tokens (5d@100%),
    // t_design_prototypes (7d@70%); t_design_system (parent) and t_design_handoff (milestone) excluded
    // sum = (800 + 500 + 490) / 20 = 1790 / 20 = 89.5 -> 90
    expect(designRow?.rollup?.progress).toBe(90);

    // Collapsing g_discovery must preserve its exact rollup calculation
    const collapsed = calculateGanttLayout(
      sampleProject,
      createBaseViewState({
        collapsedGroupIds: new Set(["g_discovery"]),
      }),
    );
    const collapsedDiscovery = collapsed.rows.find(
      (r) => r.kind === "group" && r.id === "g_discovery",
    );
    expect(collapsedDiscovery?.isCollapsed).toBe(true);
    expect(collapsedDiscovery?.rollup).toEqual(discoveryRow!.rollup);
  });

  it("omits child rows and cross-group dependencies when groups are collapsed or filtered out", () => {
    const collapsedLayout = calculateGanttLayout(
      sampleProject,
      createBaseViewState({
        collapsedGroupIds: new Set(["g_discovery"]),
      }),
    );

    // Discovery tasks must be hidden
    expect(collapsedLayout.barByTaskId.has("t_kickoff")).toBe(false);
    expect(collapsedLayout.barByTaskId.has("t_user_research")).toBe(false);
    expect(collapsedLayout.barByTaskId.has("t_spec_signoff")).toBe(false);

    // Dependency from t_spec_signoff (hidden) -> t_wireframes (visible) must NOT be emitted
    expect(
      collapsedLayout.dependencies.some(
        (d) =>
          d.fromTaskId === "t_spec_signoff" || d.toTaskId === "t_wireframes",
      ),
    ).toBe(false);

    // Visible internal dependencies remain emitted
    expect(
      collapsedLayout.dependencies.some(
        (d) =>
          d.fromTaskId === "t_wireframes" && d.toTaskId === "t_design_system",
      ),
    ).toBe(true);

    // Filtering by tag "qa" should only keep tasks tagged "qa" and matching groups
    const qaFiltered = calculateGanttLayout(
      sampleProject,
      createBaseViewState({
        filters: {
          assigneeIds: [],
          groupIds: [],
          tags: ["qa"],
          searchQuery: "",
        },
      }),
    );
    const visibleTasks = qaFiltered.rows.filter((r) => r.kind !== "group");
    expect(visibleTasks.map((r) => r.id)).toEqual([
      "t_perf_pass",
      "t_qa_regression",
    ]);
    expect(qaFiltered.rows.filter((r) => r.kind === "group").map((r) => r.id)).toEqual([
      "g_engineering",
      "g_launch",
    ]);
  });

  it("scales pxPerDay dynamically for Fit Entire Project to Screen", () => {
    const narrowFit = calculateGanttLayout(
      sampleProject,
      createBaseViewState({
        zoom: "day",
        fitToScreen: true,
        viewportWidth: 800,
      }),
    );
    const wideFit = calculateGanttLayout(
      sampleProject,
      createBaseViewState({
        zoom: "day",
        fitToScreen: true,
        viewportWidth: 1600,
      }),
    );

    expect(narrowFit.pxPerDay).toBeLessThan(wideFit.pxPerDay);
    expect(narrowFit.pxPerDay).toBeLessThan(36);
    expect(narrowFit.totalTimelineWidth).toBe(800);
    expect(wideFit.totalTimelineWidth).toBe(1600);
    expect(narrowFit.effectiveHeaderZoom).not.toBe("day");
  });

  it("generates orthogonal rounded-corner SVG paths for FS, SS, and FF dependencies", () => {
    const layout = calculateGanttLayout(sampleProject, createBaseViewState());

    const fsDep = layout.dependencies.find(
      (d) => d.fromTaskId === "t_kickoff" && d.toTaskId === "t_user_research",
    );
    const ssDep = layout.dependencies.find(
      (d) => d.fromTaskId === "t_wireframes" && d.toTaskId === "t_design_system",
    );
    const ffDep = layout.dependencies.find(
      (d) =>
        d.fromTaskId === "t_qa_regression" && d.toTaskId === "t_launch_campaign",
    );

    expect(fsDep).toBeDefined();
    expect(ssDep).toBeDefined();
    expect(ffDep).toBeDefined();

    // Check anchor semantics: FS (right -> left), SS (left -> left), FF (right -> right)
    const wireframes = layout.barByTaskId.get("t_wireframes")!;
    const designSys = layout.barByTaskId.get("t_design_system")!;
    expect(ssDep!.fromX).toBe(wireframes.x);
    expect(ssDep!.toX).toBe(designSys.x);

    const qaBar = layout.barByTaskId.get("t_qa_regression")!;
    const launchBar = layout.barByTaskId.get("t_launch_campaign")!;
    expect(ffDep!.fromX).toBe(qaBar.x + qaBar.width);
    expect(ffDep!.toX).toBe(launchBar.x + launchBar.width);

    for (const dep of layout.dependencies) {
      expect(dep.path.startsWith("M ")).toBe(true);
      expect(dep.path).toContain(" L ");
      expect(dep.path).toContain(" Q ");
      expect(dep.path).not.toContain("NaN");
    }

    // Direct helper verification for SF corner rounding
    const rounded = buildRoundedOrthogonalPath(
      [
        { x: 100, y: 20 },
        { x: 112, y: 20 },
        { x: 112, y: 64 },
        { x: 140, y: 64 },
      ],
      6,
    );
    expect(rounded).toContain("Q 112 20");
    expect(rounded).toContain("Q 112 64");
  });

  it("renders 1-day inclusive tasks with right-side labels and stacked initials across all zoom levels", () => {
    expect(getMemberInitials("Sarah Chen")).toBe("SC");
    expect(getMemberInitials("Alex")).toBe("AL");
    expect(getDeterministicMemberColor("m_priya")).toBe(
      getDeterministicMemberColor("m_priya"),
    );

    for (const zoom of ["day", "week", "month", "quarter"] as const) {
      const layout = calculateGanttLayout(
        sampleProject,
        createBaseViewState({ zoom }),
      );
      const cutover = layout.barByTaskId.get("t_dns_cutover");
      expect(cutover).toBeDefined();
      expect(cutover!.durationDays).toBe(1);
      expect(cutover!.width).toBeGreaterThanOrEqual(6);
      expect(cutover!.labelPlacement).toBe("right");
      expect(cutover!.labelX).toBeGreaterThan(cutover!.x + cutover!.width);
      expect(cutover!.avatars).toHaveLength(2);
      expect(cutover!.avatars.map((a) => a.initials)).toEqual(["PN", "DK"]);
      expect(cutover!.rightBoundX).toBeLessThanOrEqual(layout.totalTimelineWidth);
    }

    // Verify nested subtask depth
    const weekLayout = calculateGanttLayout(sampleProject, createBaseViewState());
    const parentRow = weekLayout.rows.find((r) => r.id === "t_design_system");
    const childRow = weekLayout.rows.find((r) => r.id === "t_design_tokens");
    expect(parentRow?.depth).toBe(1);
    expect(childRow?.depth).toBe(2);
  });

  it("expands 3-digit #RGB colors to 6-digit #RRGGBB on bars, rollups, and avatars (H1)", () => {
    const shortHexProject: TopGanttProject = JSON.parse(
      JSON.stringify(sampleProject),
    ) as TopGanttProject;
    shortHexProject.groups[0].color = "#F00";
    shortHexProject.tasks[0].color = "#0aF";
    shortHexProject.members![0].color = "#3c9";

    const layout = calculateGanttLayout(shortHexProject, createBaseViewState());
    const rollupBar = layout.bars.find(
      (b) => b.kind === "rollup" && b.groupId === shortHexProject.groups[0].id,
    );
    const taskBar = layout.barByTaskId.get(shortHexProject.tasks[0].id);

    expect(rollupBar?.fillColor).toBe("#FF0000");
    expect(taskBar?.fillColor).toBe("#00aaFF");
    expect(taskBar?.avatars[0]?.bgColor).toBe("#33cc99");
  });

  it("excludes parent summary tasks and milestones from group rollup progress weighting so subtasks are not double-counted (M7)", () => {
    const rollupProject: TopGanttProject = {
      schemaVersion: "1.0",
      project: { id: "p_rollup", title: "Rollup Check" },
      groups: [{ id: "g1", name: "Phase 1" }],
      tasks: [
        {
          id: "parent",
          groupId: "g1",
          name: "Parent Summary",
          type: "task",
          startDate: "2026-05-01",
          endDate: "2026-05-10",
          progress: 0,
        },
        {
          id: "child_1",
          groupId: "g1",
          parentId: "parent",
          name: "Leaf 1",
          type: "task",
          startDate: "2026-05-01",
          endDate: "2026-05-05",
          progress: 100,
        },
        {
          id: "child_2",
          groupId: "g1",
          parentId: "parent",
          name: "Leaf 2",
          type: "task",
          startDate: "2026-05-06",
          endDate: "2026-05-10",
          progress: 100,
        },
        {
          id: "ms",
          groupId: "g1",
          name: "Milestone",
          type: "milestone",
          startDate: "2026-05-11",
          progress: 0,
        },
      ],
    };

    const layout = calculateGanttLayout(rollupProject, createBaseViewState());
    const groupRow = layout.rows.find((r) => r.kind === "group");
    expect(groupRow?.rollup?.startDate).toBe("2026-05-01");
    expect(groupRow?.rollup?.endDate).toBe("2026-05-11");
    expect(groupRow?.rollup?.progress).toBe(100);
  });

  it("supports pure todayDate injection and hides out-of-range tasks & bleeding labels on cropped exports (L6, L13)", () => {
    const noSettingsToday: TopGanttProject = JSON.parse(
      JSON.stringify(sampleProject),
    ) as TopGanttProject;
    delete noSettingsToday.settings?.todayDate;

    const injected = calculateGanttLayout(
      noSettingsToday,
      createBaseViewState({ todayDate: "2026-04-10" }),
    );
    expect(injected.todayDate).toBe("2026-04-10");
    expect(injected.todayLineX).not.toBeNull();

    // Crop strictly to May 2026 -> March tasks are completely left of the window
    const croppedKeepRows = calculateGanttLayout(
      sampleProject,
      createBaseViewState({
        dateRangeOverride: { startDate: "2026-05-01", endDate: "2026-05-18" },
        hideOutOfRangeTasks: false,
      }),
    );
    // Out-of-window bar must not emit a phantom right-side label into the cropped pane
    expect(croppedKeepRows.barByTaskId.has("t_kickoff")).toBe(false);

    const croppedHideRows = calculateGanttLayout(
      sampleProject,
      createBaseViewState({
        dateRangeOverride: { startDate: "2026-05-01", endDate: "2026-05-18" },
        hideOutOfRangeTasks: true,
      }),
    );
    expect(
      croppedHideRows.rows.some((r) => r.id === "g_discovery"),
    ).toBe(false);
    expect(
      croppedHideRows.rows.some((r) => r.id === "t_kickoff"),
    ).toBe(false);
  });
});
