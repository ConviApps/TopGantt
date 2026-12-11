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
2. **Draft the project schedule JSON** following the critical rules below:
   - `schemaVersion`: `"1.0"`
   - **Timezone-naive dates:** Every `startDate`, `endDate`, and `todayDate` must be a real `YYYY-MM-DD` calendar string.
   - **Inclusive `endDate`:** A 1-day task has `startDate === endDate`. Milestones set `type: "milestone"` and only need `startDate`.
   - **Referential integrity & no cycles:** Every `task.groupId` must exist in `groups`; every `dependency.targetId` and `parentId` must exist in `tasks` with zero circular chains.
   - **Dependencies:** `{ "targetId": "predecessor_id", "type": "FS" | "SS" | "FF" | "SF" }` (default `"FS"`).
   - **Colors & avatars:** Hex colors `#RGB` or `#RRGGBB` only; never put external `http(s)://` URLs in `member.avatar` or `project.logo` (use `null` for clean initials badges).
3. **Validate & Render:**
   - Call `render_gantt_svg` with `project`, `outputPath` (absolute path in the current workspace, e.g. `docs/roadmap.svg`), and optional `jsonOutputPath` (e.g. `docs/roadmap.json`), `zoom` (`"day" | "week" | "month" | "quarter"`), and `theme` (`"light" | "dark"`).
   - `render_gantt_svg` validates the schedule, writes the standalone vector `.svg` (and `.json`), and returns a clickable live web viewer URL (`https://conviapps.github.io/TopGantt/#data=...`) where the user can inspect filters, zoom levels, and export multi-page PDF/PNG.
   - Or call `create_gantt_share_url` if you only want a live interactive viewer link without writing files.

## CLI Fallback (If MCP Tools Are Unavailable)

From any workspace, invoke TopGantt's compiled CLI:

```bash
# Validate a project JSON file
node "d:/GitHub/ConviApps/TopGantt/dist-agent/topgantt.mjs" validate ./roadmap.json

# Render standalone vector SVG
node "d:/GitHub/ConviApps/TopGantt/dist-agent/topgantt.mjs" render ./roadmap.json --out ./roadmap.svg --zoom week --theme light

# Generate live TopGantt URL (#data=...)
node "d:/GitHub/ConviApps/TopGantt/dist-agent/topgantt.mjs" url ./roadmap.json
```

*(If `dist-agent/` has not been built yet in `d:/GitHub/ConviApps/TopGantt`, run `npm run build:agent` inside that folder.)*
