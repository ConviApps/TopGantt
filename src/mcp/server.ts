import fs from "node:fs/promises";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import sampleTemplateRaw from "../../fixtures/sample-project-template.json";
import {
  dateToDayIndex,
  inclusiveDurationDays,
  isValidCalendarDate,
} from "../engine/dateMath.ts";
import { calculateGanttLayout } from "../engine/layout.ts";
import type { TopGanttProject } from "../engine/types.ts";
import {
  formatValidationIssue,
  getProjectJsonSchema,
  validateProject,
  validateProjectJson,
  type ValidationResult,
} from "../engine/validator.ts";
import { parseSvgDimensions } from "../export/pngExporter.ts";
import { renderGanttSvg } from "../export/svgRenderer.ts";
import {
  DEFAULT_PUBLIC_APP_URL,
  encodeProjectShareUrl,
} from "../services/shareUrl.ts";

function parseAndValidateProjectInput(
  rawProject: string | Record<string, unknown>,
): ValidationResult {
  if (typeof rawProject === "string") {
    return validateProjectJson(rawProject);
  }
  return validateProject(rawProject);
}

function summarizeProject(project: TopGanttProject) {
  let minStart = "";
  let maxEnd = "";
  let milestoneCount = 0;

  for (const task of project.tasks) {
    if (!minStart || task.startDate < minStart) {
      minStart = task.startDate;
    }
    const end =
      task.type === "milestone" || !task.endDate ? task.startDate : task.endDate;
    if (!maxEnd || end > maxEnd) {
      maxEnd = end;
    }
    if (task.type === "milestone") {
      milestoneCount += 1;
    }
  }

  const totalSpanDays =
    minStart && maxEnd && dateToDayIndex(maxEnd) >= dateToDayIndex(minStart)
      ? inclusiveDurationDays(minStart, maxEnd)
      : 0;

  return {
    id: project.project.id,
    title: project.project.title,
    groupCount: project.groups.length,
    taskCount: project.tasks.length,
    milestoneCount,
    memberCount: project.members?.length ?? 0,
    startDate: minStart || null,
    endDate: maxEnd || null,
    totalSpanDays,
  };
}

export function createTopGanttMcpServer(): McpServer {
  const server = new McpServer({
    name: "topgantt",
    version: "1.0.0",
  });

  server.registerTool(
    "get_gantt_schema",
    {
      description:
        "Returns the TopGantt schemaVersion '1.0' JSON contract, calendar math rules, dependency types, and a valid starter template so you can author Gantt project plans for any project.",
    },
    async () => {
      const guide = {
        schemaVersion: "1.0",
        liveViewerUrl: DEFAULT_PUBLIC_APP_URL,
        rules: [
          "All dates (startDate, endDate, todayDate) MUST be valid YYYY-MM-DD calendar strings (no timestamps, no impossible dates like 2026-02-30).",
          "endDate is strictly inclusive (a 1-day task has startDate === endDate). Milestones use type: 'milestone' and only require startDate.",
          "Every task.groupId must exist in groups; every task.parentId must exist in tasks; every dependency.targetId must exist in tasks.",
          "Dependencies and parentId hierarchies must be acyclic (no circular dependencies).",
          "Dependency types: 'FS' (Finish-to-Start, default), 'SS' (Start-to-Start), 'FF' (Finish-to-Finish), 'SF' (Start-to-Finish).",
          "Hex colors must match #RGB or #RRGGBB. Never put external http/https URLs in member.avatar or project.logo (use null or filenames).",
        ],
        starterTemplate: sampleTemplateRaw,
        jsonSchema: getProjectJsonSchema(),
      };

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(guide, null, 2),
          },
        ],
      };
    },
  );

  server.registerTool(
    "validate_gantt_project",
    {
      description:
        "Validates a TopGantt schemaVersion '1.0' project JSON (schema types, calendar dates, referential integrity, and DFS cycle detection) and returns structured errors, warnings, and schedule summary.",
      inputSchema: {
        project: z
          .union([z.string(), z.record(z.unknown())])
          .describe("TopGantt project JSON string or parsed object."),
      },
    },
    async ({ project }) => {
      const res = parseAndValidateProjectInput(project);
      if (!res.valid || !res.data) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  valid: false,
                  errors: res.errors.map(formatValidationIssue),
                  warnings: res.warnings.map(formatValidationIssue),
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                valid: true,
                errors: [],
                warnings: res.warnings.map(formatValidationIssue),
                summary: summarizeProject(res.data),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "render_gantt_svg",
    {
      description:
        "Validates a TopGantt project and renders a standalone TeamGantt-style vector SVG (and optional .json sidecar) to disk, plus generates a live TopGantt web viewer share URL (#data=...).",
      inputSchema: {
        project: z
          .union([z.string(), z.record(z.unknown())])
          .describe("TopGantt project JSON string or object."),
        outputPath: z
          .string()
          .optional()
          .describe(
            "Optional absolute file path to write the standalone .svg chart (e.g., '/path/to/docs/roadmap.svg'). If omitted, SVG markup is returned inline.",
          ),
        jsonOutputPath: z
          .string()
          .optional()
          .describe(
            "Optional absolute file path to also save the validated .json project file for import into TopGantt.",
          ),
        zoom: z
          .enum(["day", "week", "month", "quarter"])
          .optional()
          .describe("Timeline zoom scale (defaults to project.defaultZoom or 'week')."),
        theme: z
          .enum(["light", "dark"])
          .optional()
          .describe("SVG theme palette (default: 'light')."),
        includeHeader: z
          .boolean()
          .optional()
          .describe("Include title/subtitle banner at top of SVG (default: true)."),
        showAvatars: z.boolean().optional(),
        showProgress: z.boolean().optional(),
        showDependencies: z.boolean().optional(),
        showGroupRollups: z.boolean().optional(),
        showWeekends: z.boolean().optional(),
        showTodayLine: z.boolean().optional(),
        dateRangeOverride: z
          .object({
            startDate: z
              .string()
              .refine(isValidCalendarDate, {
                message: "startDate must be a valid YYYY-MM-DD calendar date.",
              }),
            endDate: z
              .string()
              .refine(isValidCalendarDate, {
                message: "endDate must be a valid YYYY-MM-DD calendar date.",
              }),
          })
          .refine(
            (range) =>
              dateToDayIndex(range.endDate) >= dateToDayIndex(range.startDate),
            {
              message: "dateRangeOverride.endDate cannot be earlier than startDate.",
            },
          )
          .optional()
          .describe("Optional YYYY-MM-DD crop window."),
      },
    },
    async (args) => {
      const validation = parseAndValidateProjectInput(args.project);
      if (!validation.valid || !validation.data) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  valid: false,
                  errors: validation.errors.map(formatValidationIssue),
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      if (args.outputPath && !path.isAbsolute(args.outputPath)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  valid: false,
                  errors: [
                    `outputPath must be an absolute file path (received "${args.outputPath}").`,
                  ],
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      if (args.jsonOutputPath && !path.isAbsolute(args.jsonOutputPath)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  valid: false,
                  errors: [
                    `jsonOutputPath must be an absolute file path (received "${args.jsonOutputPath}").`,
                  ],
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      const proj = validation.data;
      const layout = calculateGanttLayout(proj, {
        zoom: args.zoom ?? proj.project.defaultZoom ?? "week",
        density: "comfortable",
        collapsedGroupIds: new Set(
          proj.groups.filter((g) => g.collapsed).map((g) => g.id),
        ),
        filters: {
          assigneeIds: [],
          groupIds: [],
          tags: [],
          searchQuery: "",
        },
        toggles: {
          showAvatars: args.showAvatars ?? proj.settings?.showAvatars ?? true,
          showProgress: args.showProgress ?? proj.settings?.showProgress ?? true,
          showDependencies:
            args.showDependencies ?? proj.settings?.showDependencies ?? true,
          showGroupRollups:
            args.showGroupRollups ?? proj.settings?.showGroupRollups ?? true,
          showWeekends: args.showWeekends ?? proj.settings?.showWeekends ?? true,
          showTodayLine:
            args.showTodayLine ?? proj.settings?.showTodayLine ?? true,
        },
        dateRangeOverride: args.dateRangeOverride,
      });

      const svg = renderGanttSvg({
        project: proj,
        layout,
        theme: args.theme ?? "light",
        includeHeader: args.includeHeader ?? true,
        showProgress: args.showProgress ?? proj.settings?.showProgress ?? true,
      });

      const dims = parseSvgDimensions(svg);

      if (args.outputPath) {
        const resolvedSvg = path.resolve(args.outputPath);
        await fs.mkdir(path.dirname(resolvedSvg), { recursive: true });
        await fs.writeFile(resolvedSvg, svg, "utf8");
      }

      if (args.jsonOutputPath) {
        const resolvedJson = path.resolve(args.jsonOutputPath);
        await fs.mkdir(path.dirname(resolvedJson), { recursive: true });
        await fs.writeFile(
          resolvedJson,
          `${JSON.stringify(proj, null, 2)}\n`,
          "utf8",
        );
      }

      const share = await encodeProjectShareUrl(proj, { stripAvatars: true });

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                valid: true,
                summary: summarizeProject(proj),
                svgDimensions: dims,
                outputPath: args.outputPath
                  ? path.resolve(args.outputPath)
                  : null,
                jsonOutputPath: args.jsonOutputPath
                  ? path.resolve(args.jsonOutputPath)
                  : null,
                shareUrl: share.exceedsRecommendedLength ? null : share.url,
                shareUrlWarning: share.exceedsRecommendedLength
                  ? `Share URL (${share.urlLength} chars) exceeds safe browser URL length; open the saved .json file via TopGantt Import instead.`
                  : null,
                warnings: validation.warnings.map(formatValidationIssue),
                svg: args.outputPath ? undefined : svg,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "create_gantt_share_url",
    {
      description:
        "Validates a TopGantt project and returns a compressed, self-contained https://conviapps.github.io/TopGantt/#data=... URL that opens the interactive chart directly in any browser.",
      inputSchema: {
        project: z
          .union([z.string(), z.record(z.unknown())])
          .describe("TopGantt project JSON string or object."),
        baseUrl: z
          .string()
          .optional()
          .describe(
            "Optional TopGantt deployment URL (defaults to https://conviapps.github.io/TopGantt/).",
          ),
        stripAvatars: z
          .boolean()
          .optional()
          .describe(
            "Strip embedded Base64 avatars for compact URLs (default: true).",
          ),
      },
    },
    async ({ project, baseUrl, stripAvatars = true }) => {
      const validation = parseAndValidateProjectInput(project);
      if (!validation.valid || !validation.data) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  valid: false,
                  errors: validation.errors.map(formatValidationIssue),
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      const share = await encodeProjectShareUrl(validation.data, {
        baseUrl,
        stripAvatars,
      });

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                valid: true,
                url: share.url,
                urlLength: share.urlLength,
                exceedsRecommendedLength: share.exceedsRecommendedLength,
                summary: summarizeProject(validation.data),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  return server;
}

async function main(): Promise<void> {
  const server = createTopGanttMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (!process.env.VITEST) {
  main().catch((err) => {
    console.error("TopGantt MCP server error:", err);
    process.exit(1);
  });
}
