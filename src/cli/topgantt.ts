import fs from "node:fs/promises";
import path from "node:path";
import sampleTemplateRaw from "../../fixtures/sample-project-template.json";
import { calculateGanttLayout } from "../engine/layout.ts";
import type { ZoomLevel } from "../engine/types.ts";
import {
  formatValidationIssue,
  validateProjectJson,
} from "../engine/validator.ts";
import { renderGanttSvg, type ExportThemeMode } from "../export/svgRenderer.ts";
import { encodeProjectShareUrl } from "../services/shareUrl.ts";

function printHelp(): void {
  console.log(`TopGantt CLI — Validate, render SVG, and build #data= share URLs

Usage:
  topgantt schema
  topgantt validate <project.json>
  topgantt render <project.json> [--out <chart.svg>] [--zoom day|week|month|quarter] [--theme light|dark]
  topgantt url <project.json> [--base-url <url>] [--keep-avatars]
`);
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

async function run(): Promise<void> {
  const [, , command, ...rest] = process.argv;

  if (!command || command === "--help" || command === "-h") {
    printHelp();
    return;
  }

  if (command === "schema") {
    console.log(JSON.stringify(sampleTemplateRaw, null, 2));
    return;
  }

  const inputFile = rest[0];
  if (!inputFile) {
    console.error(`Missing <project.json> argument for "${command}".`);
    process.exit(1);
  }

  const rawJson = await fs.readFile(path.resolve(inputFile), "utf8");
  const validation = validateProjectJson(rawJson);

  if (!validation.valid || !validation.data) {
    console.error("Validation failed:");
    for (const err of validation.errors) {
      console.error(`  - ${formatValidationIssue(err)}`);
    }
    process.exit(1);
  }

  for (const warn of validation.warnings) {
    console.error(`Warning: ${formatValidationIssue(warn)}`);
  }

  const project = validation.data;

  if (command === "validate") {
    console.log(
      `Valid TopGantt project "${project.project.title}" (${project.tasks.length} tasks, ${project.groups.length} groups).`,
    );
    return;
  }

  if (command === "render") {
    const outPath = getFlagValue(rest, "--out");
    const zoom =
      (getFlagValue(rest, "--zoom") as ZoomLevel | undefined) ??
      project.project.defaultZoom ??
      "week";
    const theme =
      (getFlagValue(rest, "--theme") as ExportThemeMode | undefined) ?? "light";

    const layout = calculateGanttLayout(project, {
      zoom,
      density: "comfortable",
      collapsedGroupIds: new Set(
        project.groups.filter((g) => g.collapsed).map((g) => g.id),
      ),
      filters: {
        assigneeIds: [],
        groupIds: [],
        tags: [],
        searchQuery: "",
      },
      toggles: {
        showAvatars: project.settings?.showAvatars ?? true,
        showProgress: project.settings?.showProgress ?? true,
        showDependencies: project.settings?.showDependencies ?? true,
        showGroupRollups: project.settings?.showGroupRollups ?? true,
        showWeekends: project.settings?.showWeekends ?? true,
        showTodayLine: project.settings?.showTodayLine ?? true,
      },
    });

    const svg = renderGanttSvg({
      project,
      layout,
      theme,
      includeHeader: true,
      showProgress: project.settings?.showProgress ?? true,
    });

    if (outPath) {
      const resolved = path.resolve(outPath);
      await fs.mkdir(path.dirname(resolved), { recursive: true });
      await fs.writeFile(resolved, svg, "utf8");
      console.log(`Rendered standalone SVG to ${resolved}`);
    } else {
      process.stdout.write(svg);
    }
    return;
  }

  if (command === "url") {
    const baseUrl = getFlagValue(rest, "--base-url");
    const keepAvatars = rest.includes("--keep-avatars");
    const res = await encodeProjectShareUrl(project, {
      baseUrl,
      stripAvatars: !keepAvatars,
    });
    console.log(res.url);
    return;
  }

  console.error(`Unknown command "${command}".`);
  printHelp();
  process.exit(1);
}

run().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
