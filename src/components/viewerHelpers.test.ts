import { describe, expect, it, vi } from "vitest";
import sampleProjectRaw from "../../fixtures/sample-project.json";
import * as layoutModule from "../engine/layout.ts";
import type { TopGanttProject } from "../engine/types.ts";
import { printGanttSvg } from "../export/printExporter.ts";
import { ExportModal } from "./ExportModal.tsx";
import { computeHorizontalScrollbarHeight } from "./GanttViewer.tsx";
import { copyProjectShareLink } from "./ProjectSwitcher.tsx";
import { computeTooltipPosition } from "./TaskTooltip.tsx";

const sampleProject = sampleProjectRaw as TopGanttProject;

describe("viewer & export component helpers (M2, M4, M5)", () => {
  it("computes horizontal scrollbar height for left-pane bottom alignment (M2)", () => {
    // Typical Windows horizontal scrollbar is 17px
    expect(computeHorizontalScrollbarHeight(500, 483)).toBe(17);
    // macOS overlay scrollbar or no horizontal overflow
    expect(computeHorizontalScrollbarHeight(500, 500)).toBe(0);
    // Clamps negative values safely
    expect(computeHorizontalScrollbarHeight(400, 420)).toBe(0);
  });

  it("skips layout calculation entirely when ExportModal is closed (M5)", () => {
    const layoutSpy = vi.spyOn(layoutModule, "calculateGanttLayout");
    try {
      const rendered = ExportModal({
        open: false,
        project: sampleProject,
        viewerZoom: "week",
        viewerDensity: "comfortable",
        viewerDarkMode: false,
        collapsedGroupIds: new Set<string>(),
        filters: {
          assigneeIds: [],
          groupIds: [],
          tags: [],
          searchQuery: "",
        },
        viewerToggles: {
          showAvatars: true,
          showProgress: true,
          showDependencies: true,
          showGroupRollups: true,
          showWeekends: true,
          showTodayLine: true,
        },
        onClose: () => {},
      });

      expect(rendered).toBeNull();
      expect(layoutSpy).not.toHaveBeenCalled();
    } finally {
      layoutSpy.mockRestore();
    }
  });

  it("safely guards printGanttSvg in non-DOM environments (M4)", () => {
    expect(printGanttSvg("<svg></svg>")).toBe(false);
  });

  it("clamps TaskTooltip coordinates within viewport bounds without requiring viewer state updates (M6)", () => {
    expect(computeTooltipPosition(100, 100, 1280, 800)).toEqual({
      left: 114,
      top: 114,
    });
    // Near bottom-right edge -> clamps left and flips above cursor
    const flipped = computeTooltipPosition(1200, 750, 1280, 800);
    expect(flipped.left).toBe(1280 - 320 - 12);
    expect(flipped.top).toBe(750 - 250 - 10);
  });

  it("handles oversized share URLs, missing clipboard, and stripped avatars clearly in copyProjectShareLink (M10)", async () => {
    const projectWithDataAvatar: TopGanttProject = JSON.parse(
      JSON.stringify(sampleProject),
    ) as TopGanttProject;
    projectWithDataAvatar.members![0].avatar = "data:image/webp;base64,AAAA";

    // 1. Over safe length -> warns instead of pretending it copied
    const tooLong = await copyProjectShareLink(
      projectWithDataAvatar,
      "https://conviapps.github.io/TopGantt/",
      { writeText: vi.fn() },
      async () => ({
        url: "https://conviapps.github.io/TopGantt/#data=huge",
        payload: "huge",
        urlLength: 40_000,
        exceedsRecommendedLength: true,
      }),
    );
    expect(tooLong.status).toBe("too_long");
    expect(tooLong.message).toMatch(/32,000/);

    // 2. Missing or blocked clipboard -> does NOT report Copied!
    const noClip = await copyProjectShareLink(
      sampleProject,
      "https://conviapps.github.io/TopGantt/",
      undefined,
    );
    expect(noClip.status).toBe("clipboard_unavailable");

    const rejectedClip = await copyProjectShareLink(
      sampleProject,
      "https://conviapps.github.io/TopGantt/",
      {
        writeText: vi.fn().mockRejectedValue(new Error("NotAllowedError")),
      },
    );
    expect(rejectedClip.status).toBe("clipboard_unavailable");

    // 3. Successful copy notes omitted embedded avatars
    const writeMock = vi.fn().mockResolvedValue(undefined);
    const copiedWithMedia = await copyProjectShareLink(
      projectWithDataAvatar,
      "https://conviapps.github.io/TopGantt/",
      { writeText: writeMock },
    );
    expect(copiedWithMedia.status).toBe("copied");
    expect(copiedWithMedia.message).toMatch(/Avatars\/logo omitted/i);
    expect(writeMock).toHaveBeenCalledTimes(1);
  });
});
