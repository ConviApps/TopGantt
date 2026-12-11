import { describe, expect, it } from "vitest";
import sampleProjectRaw from "../../fixtures/sample-project.json";
import type { Member, TopGanttProject } from "../engine/types.ts";
import {
  applyBatchAvatarFiles,
  clearMemberAvatar,
  computeRasterFitGeometry,
  countUnmatchedAvatars,
  isEmbeddedDataUrl,
  matchImageFileForLogo,
  matchImageFileForMember,
  slugifyName,
  updateMemberAvatar,
} from "./avatarPipeline.ts";

const sampleProject = sampleProjectRaw as TopGanttProject;

describe("avatarPipeline — 4-tier matching priority", () => {
  it("preserves existing valid embedded Base64 Data URLs (Tier 1)", () => {
    const dataUrl =
      "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
    const member: Member = {
      id: "m_sarah",
      name: "Sarah Chen",
      avatar: dataUrl,
    };

    expect(isEmbeddedDataUrl(dataUrl)).toBe(true);
    expect(isEmbeddedDataUrl("https://example.com/a.png")).toBe(false);
    expect(isEmbeddedDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(
      matchImageFileForMember(member, [{ name: "sarah.jpg" }]),
    ).toBeNull();
  });

  it("matches exact filename case-insensitively before stem match (Tier 2a & 2b)", () => {
    const member: Member = {
      id: "m_sarah",
      name: "Sarah Chen",
      avatar: "sarah.jpg",
    };

    // Exact filename wins over stem match of another extension
    const matchedExact = matchImageFileForMember(member, [
      { name: "sarah.png" },
      { name: "Sarah.JPG" },
    ]);
    expect(matchedExact?.name).toBe("Sarah.JPG");

    // Falls back to stem match when extension differs
    const matchedStem = matchImageFileForMember(member, [
      { name: "SARAH.webp" },
    ]);
    expect(matchedStem?.name).toBe("SARAH.webp");
  });

  it("matches member.id or slugified member.name when member.avatar is omitted (Tier 2c)", () => {
    expect(slugifyName("Elena Rostova")).toBe("elena-rostova");

    const david: Member = {
      id: "m_david",
      name: "David Kim",
      avatar: null,
    };
    const elena: Member = {
      id: "m_elena",
      name: "Elena Rostova",
      avatar: null,
    };

    expect(
      matchImageFileForMember(david, [{ name: "M_DAVID.png" }])?.name,
    ).toBe("M_DAVID.png");
    expect(
      matchImageFileForMember(elena, [{ name: "elena-rostova.jpg" }])?.name,
    ).toBe("elena-rostova.jpg");
    expect(
      matchImageFileForMember(elena, [{ name: "elena_rostova.webp" }])?.name,
    ).toBe("elena_rostova.webp");
  });

  it("matches project.logo by exact filename then stem", () => {
    expect(
      matchImageFileForLogo("brand-logo.png", [
        { name: "brand-logo.webp" },
        { name: "Brand-Logo.PNG" },
      ])?.name,
    ).toBe("Brand-Logo.PNG");

    expect(
      matchImageFileForLogo("brand-logo.png", [{ name: "brand-logo.webp" }])
        ?.name,
    ).toBe("brand-logo.webp");
  });

  it("applies batch rasterization, single-member updates, and clear back to initials", async () => {
    expect(countUnmatchedAvatars(sampleProject)).toBe(5);

    const fakeFiles = [
      new File(["a"], "Sarah.JPG", { type: "image/jpeg" }),
      new File(["b"], "marcus.webp", { type: "image/webp" }),
      new File(["c"], "elena-rostova.png", { type: "image/png" }),
    ];

    const fakeRasterizer = async (blob: Blob) => {
      const name = (blob as File).name ?? "upload";
      return `data:image/webp;base64,${Buffer.from(name).toString("base64")}`;
    };

    const report = await applyBatchAvatarFiles(
      sampleProject,
      fakeFiles,
      fakeRasterizer,
    );

    expect(report.matchedMemberIds).toEqual(["m_sarah", "m_marcus", "m_elena"]);
    expect(report.unmatchedMemberIds).toEqual(["m_priya", "m_david"]);
    expect(countUnmatchedAvatars(report.project)).toBe(2);

    // Tier 3 single upload & clear
    const singleUpdated = await updateMemberAvatar(
      report.project,
      "m_david",
      new File(["d"], "david.png", { type: "image/png" }),
      fakeRasterizer,
    );
    expect(countUnmatchedAvatars(singleUpdated)).toBe(1);

    const cleared = clearMemberAvatar(singleUpdated, "m_sarah");
    expect(
      cleared.members?.find((m) => m.id === "m_sarah")?.avatar,
    ).toBeNull();
    expect(countUnmatchedAvatars(cleared)).toBe(2);
  });

  it("survives individual corrupted image failures in applyBatchAvatarFiles and reports skipped files (M8)", async () => {
    const fakeFiles = [
      new File(["good"], "Sarah.JPG", { type: "image/jpeg" }),
      new File(["corrupt"], "marcus.png", { type: "image/png" }),
    ];

    const flakeyRasterizer = async (blob: Blob) => {
      const name = (blob as File).name;
      if (name === "marcus.png") {
        throw new Error("Corrupted PNG stream");
      }
      return `data:image/webp;base64,${Buffer.from(name).toString("base64")}`;
    };

    const report = await applyBatchAvatarFiles(
      sampleProject,
      fakeFiles,
      flakeyRasterizer,
    );

    expect(report.matchedMemberIds).toEqual(["m_sarah"]);
    expect(report.unmatchedMemberIds).toContain("m_marcus");
    expect(report.failedFiles).toEqual([
      { filename: "marcus.png", reason: "Corrupted PNG stream" },
    ]);
    expect(
      isEmbeddedDataUrl(
        report.project.members?.find((m) => m.id === "m_sarah")?.avatar,
      ),
    ).toBe(true);
  });

  it("preserves wide logo aspect ratio in contain mode while square-cropping avatars in cover mode (L4)", () => {
    const avatarGeom = computeRasterFitGeometry(400, 200, 128, 128, "cover");
    expect(avatarGeom.canvasWidth).toBe(128);
    expect(avatarGeom.canvasHeight).toBe(128);
    expect(avatarGeom.sw).toBe(200);
    expect(avatarGeom.sx).toBe(100);

    const logoGeom = computeRasterFitGeometry(500, 100, 256, 128, "contain");
    expect(logoGeom.canvasWidth).toBe(256);
    expect(logoGeom.canvasHeight).toBe(51);
    expect(logoGeom.sx).toBe(0);
    expect(logoGeom.sw).toBe(500);
  });
});
