---
name: topgantt
description: >-
  Generate, validate, render (standalone vector SVG), and share interactive
  TeamGantt-style Gantt charts using TopGantt from any workspace or project plan.
  Use when planning project timelines, roadmaps, milestones, sprints, or
  dependencies and you want a visual Gantt chart (.svg, .json, or live web URL).
---

# TopGantt Project Planning & Chart Generation

Use **TopGantt** whenever the user asks for a project timeline, roadmap, schedule, or Gantt chart for their project.

## Preferred Workflow (Using TopGantt MCP Tools)

When the `topgantt` MCP server is connected, prefer calling its tools directly:

1. **Check schema (if needed):** Call `get_gantt_schema` to review `schemaVersion: "1.0"` rules and starter structure.
2. **Draft the project schedule JSON** following every validation rule:
   - `schemaVersion`: `"1.0"`
   - **Unique IDs:** All IDs within `members`, `groups`, and `tasks` must be non-empty and unique.
   - **Timezone-naive dates:** Every `startDate`, `endDate`, and `todayDate` must be a real `YYYY-MM-DD` calendar date (no timestamps, no impossible dates like `2026-02-30`).
   - **Inclusive `endDate`:** For `type: "task"` (default), `endDate` is required and `endDate >= startDate` (`startDate === endDate` is 1 full day). For `type: "milestone"`, `endDate` is optional; if supplied, it still must be `>= startDate`.
   - **Progress:** Optional integer/number strictly between `0` and `100`. Group rollups weight leaf non-milestone tasks by duration.
   - **Referential integrity & no cycles:** Every `task.groupId` must exist in `groups`; every `task.parentId` must exist in `tasks` (prefer same `groupId`); every `dependency.targetId` must exist in `tasks` and not equal `task.id`. Both `dependencies` and `parentId` graphs must be acyclic.
   - **Dependencies:** `{ "targetId": "predecessor_id", "type": "FS" | "SS" | "FF" | "SF" }` (default `"FS"`).
   - **Colors & avatars:** Hex colors `#RGB` or `#RRGGBB` only; never put external `http(s)://` URLs in `member.avatar` or `project.logo` (use `null` for clean initials badges, or safe `data:image/(webp|png|jpeg);base64,...`).
3. **Validate & Render:**
   - Call `render_gantt_svg` with `project`, an **absolute** `outputPath` in the user's workspace (e.g. `/abs/path/to/docs/roadmap.svg` — relative paths are rejected), optional **absolute** `jsonOutputPath`, `zoom` (`"day" | "week" | "month" | "quarter"`), `theme` (`"light" | "dark"`), and optional `dateRangeOverride` (`{ startDate, endDate }` with `endDate >= startDate`).
   - `render_gantt_svg` validates the schedule, writes the standalone vector `.svg` (and `.json`), and returns a clickable live web viewer URL (`https://conviapps.github.io/TopGantt/#data=...`, or `null` with a warning if over 32,000 chars) where the user can inspect filters, zoom levels, and export multi-page PDF/PNG.
   - Or call `create_gantt_share_url` if you only want a live interactive viewer link without writing files.

## CLI Fallback (If MCP Tools Are Unavailable)

From any workspace, invoke `topgantt` (if globally linked via `npm link`) or `node "<TOPGANTT_ROOT>/dist-agent/topgantt.mjs"`:

```bash
# Validate a project JSON file
node "<TOPGANTT_ROOT>/dist-agent/topgantt.mjs" validate ./roadmap.json

# Render standalone vector SVG
node "<TOPGANTT_ROOT>/dist-agent/topgantt.mjs" render ./roadmap.json --out ./roadmap.svg --zoom week --theme light

# Generate live TopGantt URL (#data=...)
node "<TOPGANTT_ROOT>/dist-agent/topgantt.mjs" url ./roadmap.json
```

*(On this machine, `<TOPGANTT_ROOT>` is `d:/GitHub/ConviApps/TopGantt`. If `dist-agent/` has not been built yet, run `npm run build:agent` inside `<TOPGANTT_ROOT>`.)*
