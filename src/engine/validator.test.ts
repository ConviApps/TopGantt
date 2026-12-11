import { describe, expect, it } from "vitest";
import sampleProject from "../../fixtures/sample-project.json";
import sampleTemplate from "../../fixtures/sample-project-template.json";
import { inclusiveDurationDays } from "./dateMath.ts";
import type { TopGanttProject } from "./types.ts";
import {
  formatValidationIssue,
  getProjectJsonSchema,
  normalizeHexColor,
  validateProject,
  validateProjectJson,
} from "./validator.ts";

function cloneProject(value: unknown): TopGanttProject {
  return JSON.parse(JSON.stringify(value)) as TopGanttProject;
}

describe("validator — schema validation, error formatting & cycle detection", () => {
  it("validates bundled fixtures/sample-project.json and fixtures/sample-project-template.json cleanly", () => {
    const sampleResult = validateProject(sampleProject);
    expect(sampleResult.valid).toBe(true);
    expect(sampleResult.errors).toEqual([]);
    expect(sampleResult.warnings).toEqual([]);

    // Confirm 1-day inclusive task in fixture ("t_dns_cutover")
    const cutover = sampleResult.data?.tasks.find(
      (t) => t.id === "t_dns_cutover",
    );
    expect(cutover).toBeDefined();
    expect(
      inclusiveDurationDays(cutover!.startDate, cutover!.endDate!),
    ).toBe(1);

    const templateResult = validateProject(sampleTemplate);
    expect(templateResult.valid).toBe(true);
    expect(templateResult.errors).toEqual([]);
    expect(templateResult.warnings).toEqual([]);
  });

  it("formats invalid JSON syntax and field-level schema errors readably", () => {
    const syntaxResult = validateProjectJson("{ invalid json");
    expect(syntaxResult.valid).toBe(false);
    expect(syntaxResult.errors).toHaveLength(1);
    expect(syntaxResult.errors[0].path).toBe("(root)");
    expect(syntaxResult.errors[0].message).toMatch(/^Invalid JSON syntax:/);

    const badProject = cloneProject(sampleTemplate) as unknown as Record<string, unknown>;
    badProject.schemaVersion = "2.0";
    const badTasks = (badProject.tasks as Array<Record<string, unknown>>);
    badTasks[0].startDate = "2026-04-05";
    badTasks[0].endDate = "2026-04-01";
    badTasks[0].progress = 150;
    badTasks[0].color = "not-a-hex";

    const result = validateProject(badProject);
    expect(result.valid).toBe(false);
    const formatted = result.errors.map(formatValidationIssue);

    expect(formatted).toContain('schemaVersion: schemaVersion must be "1.0".');
    expect(formatted).toContain(
      "tasks[0].endDate: End date (2026-04-01) cannot be earlier than startDate (2026-04-05).",
    );
    expect(formatted).toContain(
      "tasks[0].progress: Progress must be between 0 and 100.",
    );
    expect(formatted).toContain(
      "tasks[0].color: Color must be a hex string like #RGB or #RRGGBB.",
    );
  });

  it("rejects impossible calendar dates, missing task endDate, and external image URLs", () => {
    const bad = cloneProject(sampleTemplate);
    bad.members![0].avatar = "https://example.com/avatar.png";
    bad.tasks[0].startDate = "2026-02-30";
    delete bad.tasks[0].endDate;

    const result = validateProject(bad);
    expect(result.valid).toBe(false);

    const paths = result.errors.map((e) => e.path);
    expect(paths).toContain("members[0].avatar");
    expect(paths).toContain("tasks[0].startDate");
    expect(paths).toContain("tasks[0].endDate");
  });

  it("detects duplicate IDs and broken references while issuing non-fatal warnings for unknown assignees", () => {
    const proj = cloneProject(sampleTemplate);
    proj.tasks[0].groupId = "g_missing";
    proj.tasks[0].assigneeIds = ["m_unknown"];
    proj.tasks[1].dependencies = [{ targetId: "t_missing", type: "FS" }];

    const errResult = validateProject(proj);
    expect(errResult.valid).toBe(false);
    expect(errResult.errors.map((e) => e.path)).toEqual([
      "tasks[0].groupId",
      "tasks[1].dependencies[0].targetId",
    ]);
    expect(errResult.warnings).toEqual([
      {
        path: "tasks[0].assigneeIds[0]",
        message: 'Referenced member "m_unknown" does not exist in members.',
      },
    ]);

    // Duplicate IDs across members, groups, and tasks
    const dupProj = cloneProject(sampleTemplate);
    dupProj.members!.push({ ...dupProj.members![0] });
    dupProj.groups.push({ ...dupProj.groups[0] });
    dupProj.tasks.push({ ...dupProj.tasks[0] });
    const dupResult = validateProject(dupProj);
    expect(dupResult.valid).toBe(false);
    expect(dupResult.errors.map((e) => e.path)).toEqual([
      "members[1].id",
      "groups[1].id",
      "tasks[2].id",
    ]);

    // When only assigneeId is unknown, project remains valid with a warning
    const warnOnly = cloneProject(sampleTemplate);
    warnOnly.tasks[0].assigneeIds = ["m_unknown"];
    const warnResult = validateProject(warnOnly);
    expect(warnResult.valid).toBe(true);
    expect(warnResult.warnings).toHaveLength(1);
  });

  it("rejects self-dependencies and multi-node circular dependency chains via DFS", () => {
    const selfLoop = cloneProject(sampleTemplate);
    selfLoop.tasks[0].dependencies = [{ targetId: "t_1", type: "FS" }];
    const selfRes = validateProject(selfLoop);
    expect(selfRes.valid).toBe(false);
    expect(selfRes.errors[0].path).toBe("tasks[0].dependencies[0].targetId");
    expect(selfRes.errors[0].message).toMatch(/cannot depend on itself/);

    const twoCycle = cloneProject(sampleTemplate);
    twoCycle.tasks[0].dependencies = [{ targetId: "t_2", type: "FS" }];
    const twoRes = validateProject(twoCycle);
    expect(twoRes.valid).toBe(false);
    expect(twoRes.errors.some((e) => e.message.includes("Circular dependency detected"))).toBe(
      true,
    );
    expect(twoRes.errors.some((e) => e.message.includes("t_1 -> t_2 -> t_1"))).toBe(
      true,
    );

    const threeCycle = cloneProject(sampleTemplate);
    threeCycle.tasks.push({
      id: "t_3",
      groupId: "g_phase_1",
      parentId: null,
      name: "Third Task",
      type: "task",
      startDate: "2026-06-09",
      endDate: "2026-06-10",
      progress: 0,
      assigneeIds: ["m_1"],
      dependencies: [{ targetId: "t_2", type: "FS" }],
      tags: [],
      notes: "",
    });
    threeCycle.tasks[0].dependencies = [{ targetId: "t_3", type: "FS" }];

    const threeRes = validateProject(threeCycle);
    expect(threeRes.valid).toBe(false);
    expect(
      threeRes.errors.some((e) =>
        e.message.includes("t_1 -> t_3 -> t_2 -> t_1"),
      ),
    ).toBe(true);
  });

  it("rejects circular parentId hierarchies via DFS", () => {
    const parentCycle = cloneProject(sampleTemplate);
    parentCycle.tasks[0].parentId = "t_2";
    parentCycle.tasks[1].parentId = "t_1";

    const res = validateProject(parentCycle);
    expect(res.valid).toBe(false);
    expect(
      res.errors.some(
        (e) =>
          e.path.endsWith(".parentId") &&
          e.message.includes("Circular parentId hierarchy detected") &&
          e.message.includes("t_1 -> t_2 -> t_1"),
      ),
    ).toBe(true);
  });

  it("normalizes 3-digit #RGB hex colors to 6-digit #RRGGBB across members, groups, and tasks (H1)", () => {
    expect(normalizeHexColor("#F00")).toBe("#FF0000");
    expect(normalizeHexColor("#0aB")).toBe("#00aaBB");
    expect(normalizeHexColor("#4F46E5")).toBe("#4F46E5");

    const shortHexProject = cloneProject(sampleTemplate);
    shortHexProject.members![0].color = "#0f8";
    shortHexProject.groups[0].color = "#F00";
    shortHexProject.tasks[0].color = "#36C";

    const res = validateProject(shortHexProject);
    expect(res.valid).toBe(true);
    expect(res.data?.members?.[0].color).toBe("#00ff88");
    expect(res.data?.groups[0].color).toBe("#FF0000");
    expect(res.data?.tasks[0].color).toBe("#3366CC");
  });

  it("preserves forward-compatible unknown fields, rejects blank tags, deduplicates assignees, and generates JSON Schema (L1, L3)", () => {
    const extended = cloneProject(sampleTemplate) as unknown as Record<
      string,
      unknown
    >;
    (extended.project as Record<string, unknown>).customOwner = "Platform Team";
    const firstTask = (extended.tasks as Array<Record<string, unknown>>)[0];
    firstTask.priority = "P0";
    firstTask.assigneeIds = ["m_1", "m_1"];

    const okRes = validateProject(extended);
    expect(okRes.valid).toBe(true);
    expect(
      (okRes.data?.project as unknown as Record<string, unknown>).customOwner,
    ).toBe("Platform Team");
    expect(
      (okRes.data?.tasks[0] as unknown as Record<string, unknown>).priority,
    ).toBe("P0");
    expect(okRes.data?.tasks[0].assigneeIds).toEqual(["m_1"]);
    expect(
      okRes.warnings.some((w) => w.message.includes("Duplicate assignee")),
    ).toBe(true);

    // Reject blank/whitespace tags
    const badTagProj = cloneProject(sampleTemplate);
    badTagProj.tasks[0].tags = ["   "];
    const badTagRes = validateProject(badTagProj);
    expect(badTagRes.valid).toBe(false);
    expect(badTagRes.errors[0].path).toBe("tasks[0].tags[0]");

    const jsonSchema = getProjectJsonSchema();
    expect(jsonSchema).toHaveProperty("$schema");
    expect(jsonSchema).toHaveProperty("definitions.TopGanttProject");
  });
});
