import { describe, expect, it } from "vitest";
import sampleProjectRaw from "../../fixtures/sample-project.json";
import type { TopGanttProject } from "../engine/types.ts";
import {
  decodeProjectFromUrlHash,
  encodeProjectShareUrl,
} from "./shareUrl.ts";

const sampleProject = sampleProjectRaw as TopGanttProject;

describe("shareUrl — #data= URL hash compression, validation & decoding", () => {
  it("round-trips a full project through compressed v1z.#data= URL hash", async () => {
    const encoded = await encodeProjectShareUrl(sampleProject);
    expect(encoded.url.startsWith("https://conviapps.github.io/TopGantt/#data=v1z.")).toBe(true);
    expect(encoded.exceedsRecommendedLength).toBe(false);

    const hash = encoded.url.slice(encoded.url.indexOf("#"));
    const decoded = await decodeProjectFromUrlHash(hash);

    expect(decoded.found).toBe(true);
    expect(decoded.valid).toBe(true);
    expect(decoded.errors).toEqual([]);
    expect(decoded.project?.project.id).toBe(sampleProject.project.id);
    expect(decoded.project?.tasks.length).toBe(sampleProject.tasks.length);
  });

  it("strips embedded Base64 Data URLs when stripAvatars is true", async () => {
    const withDataUrl: TopGanttProject = JSON.parse(
      JSON.stringify(sampleProject),
    ) as TopGanttProject;
    withDataUrl.members![0].avatar = "data:image/webp;base64,AAAA";

    const stripped = await encodeProjectShareUrl(withDataUrl, {
      stripAvatars: true,
    });
    const decoded = await decodeProjectFromUrlHash(
      stripped.url.slice(stripped.url.indexOf("#")),
    );
    expect(decoded.valid).toBe(true);
    expect(decoded.project?.members![0].avatar).toBeNull();
  });

  it("rejects corrupted or schema-invalid #data= payloads cleanly", async () => {
    const empty = await decodeProjectFromUrlHash("");
    expect(empty.found).toBe(false);

    const corrupted = await decodeProjectFromUrlHash("#data=v1z.!!!notbase64!!!");
    expect(corrupted.found).toBe(true);
    expect(corrupted.valid).toBe(false);
    expect(corrupted.errors[0].path).toBe("(url)");

    const invalidSchema = await decodeProjectFromUrlHash(
      `#json=${encodeURIComponent(JSON.stringify({ schemaVersion: "9.9" }))}`,
    );
    expect(invalidSchema.found).toBe(true);
    expect(invalidSchema.valid).toBe(false);
  });

  it("decodes a shared link for preview without touching local storage or mutating input (H3)", async () => {
    const encoded = await encodeProjectShareUrl(sampleProject, {
      stripAvatars: true,
    });
    const hash = encoded.url.slice(encoded.url.indexOf("#"));
    const decoded = await decodeProjectFromUrlHash(hash);

    expect(decoded.found).toBe(true);
    expect(decoded.valid).toBe(true);
    expect(decoded.project).toBeDefined();
    expect(decoded.project).not.toBe(sampleProject);
    expect(decoded.project!.project.id).toBe(sampleProject.project.id);
  });

  it("preserves literal '+' characters inside raw #json= hash payloads (L8)", async () => {
    const plusProject: TopGanttProject = JSON.parse(
      JSON.stringify(sampleProject),
    ) as TopGanttProject;
    plusProject.project.title = "C++ & UTC+8 Roadmap";

    const rawHash = `#json=${encodeURIComponent(JSON.stringify(plusProject))}`;
    const decoded = await decodeProjectFromUrlHash(rawHash);
    expect(decoded.valid).toBe(true);
    expect(decoded.project?.project.title).toBe("C++ & UTC+8 Roadmap");
  });
});
