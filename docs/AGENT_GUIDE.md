# Using TopGantt from AI Agents Across Other Projects (`AGENT_GUIDE.md`)

TopGantt exposes **three cross-project interfaces** so AI agents in any workspace can author, validate, render, and share interactive Gantt charts for project planning:

1. **MCP Server (`topgantt`)** — Native stdio Model Context Protocol tools (`get_gantt_schema`, `validate_gantt_project`, `render_gantt_svg`, `create_gantt_share_url`).
2. **Agent Skill (`skills/topgantt/SKILL.md`)** — Teaches any skill-aware agent the `schemaVersion: "1.0"` contract, date/dependency rules, and tool workflow.
3. **Live Web Viewer Auto-Import (`#data=...`)** — Opening `https://conviapps.github.io/TopGantt/#data=<compressed-payload>` decodes, validates, and opens the chart as a read-only preview directly in the user's browser (100% client-side, zero backend), with one-click **Save to My Projects**.

---

## 1. Build the Agent Bundle

From the TopGantt repository root:

```bash
npm install
npm run build:agent
```

This bundles two standalone Node (`>= 20`) ESM entry points with source maps in `dist-agent/`:

| Output | Role |
| :--- | :--- |
| `dist-agent/mcp-server.mjs` (+ `.map`) | Stdio MCP server (`bin: topgantt-mcp`) |
| `dist-agent/topgantt.mjs` (+ `.map`) | Standalone CLI (`bin: topgantt`) |

*(Rebuild with `npm run build:agent` whenever `src/engine/`, `src/export/svgRenderer.ts`, `src/services/shareUrl.ts`, `src/mcp/`, or `src/cli/` changes.)*

---

## 2. Register Globally for Antigravity / MCP Clients

### Option A: Antigravity Global MCP (`~/.gemini/config/mcp_config.json`)

Replace `<TOPGANTT_ROOT>` with your local checkout path (for example `d:\\GitHub\\ConviApps\\TopGantt` on Windows or `/path/to/TopGantt` on macOS/Linux):

```json
{
  "mcpServers": {
    "topgantt": {
      "command": "node",
      "args": [
        "<TOPGANTT_ROOT>/dist-agent/mcp-server.mjs"
      ]
    }
  }
}
```

### Option B: Workspace-Local MCP (`.mcp.json` or IDE MCP config)

You can also link the bin globally inside a local development environment:

```bash
npm link   # from <TOPGANTT_ROOT> -> exposes `topgantt` and `topgantt-mcp` on PATH
```

Then configure `"command": "topgantt-mcp"` without hard-coding a filesystem path.

### Antigravity Global Skill (`~/.gemini/config/skills/topgantt/SKILL.md`)

Copy `skills/topgantt/SKILL.md` into `~/.gemini/config/skills/topgantt/SKILL.md` so every workspace automatically discovers the `topgantt` planning skill.

---

## 3. MCP Tool Reference (`src/mcp/server.ts`)

### `get_gantt_schema`
* **Arguments:** None.
* **Returns:** `{ schemaVersion: "1.0", liveViewerUrl, rules[], starterTemplate }`.

### `validate_gantt_project`
* **Arguments:**
  * `project`: JSON string or parsed `TopGanttProject` object.
* **Returns:**
  * On success: `{ valid: true, errors: [], warnings: string[], summary: { id, title, groupCount, taskCount, milestoneCount, memberCount, startDate, endDate, totalSpanDays } }`.
  * On failure (`isError: true`): `{ valid: false, errors: string[], warnings: string[] }`.

### `render_gantt_svg`
* **Arguments:**
  * `project`: JSON string or object (validated strictly first).
  * `outputPath` *(optional)*: **Absolute** file path to write the standalone `.svg` (relative paths are rejected). If omitted, the raw SVG markup is returned inline in the response JSON.
  * `jsonOutputPath` *(optional)*: **Absolute** file path to write the formatted `.json` sidecar for TopGantt Import.
  * `zoom` *(optional)*: `"day" | "week" | "month" | "quarter"` (defaults to `project.project.defaultZoom` or `"week"`).
  * `theme` *(optional)*: `"light" | "dark"` (default `"light"`).
  * `includeHeader` *(optional)*: `boolean` (default `true`).
  * `showAvatars`, `showProgress`, `showDependencies`, `showGroupRollups`, `showWeekends`, `showTodayLine` *(optional booleans)*.
  * `dateRangeOverride` *(optional)*: `{ startDate: "YYYY-MM-DD", endDate: "YYYY-MM-DD" }` where both must be valid calendar dates and `endDate >= startDate`.
* **Returns:** `{ valid: true, summary, svgDimensions: { width, height }, outputPath, jsonOutputPath, shareUrl, shareUrlWarning, warnings, svg? }`.
  * Note: `shareUrl` is set to `null` (with `shareUrlWarning`) if the compressed URL exceeds `32,000` characters.

### `create_gantt_share_url`
* **Arguments:**
  * `project`: JSON string or object.
  * `baseUrl` *(optional)*: Custom deployment base URL (defaults to `https://conviapps.github.io/TopGantt/`).
  * `stripAvatars` *(optional)*: `boolean` (default `true`) — strips `data:` URLs from `project.logo` and `member.avatar` so URLs stay compact.
* **Returns:** `{ valid: true, url, urlLength, exceedsRecommendedLength, summary }`.

---

## 4. Standalone CLI Reference (`src/cli/topgantt.ts`)

```bash
# Print starter schemaVersion "1.0" template to stdout
node "<TOPGANTT_ROOT>/dist-agent/topgantt.mjs" schema > roadmap.json

# Validate schema, calendar dates, references, and cycles
node "<TOPGANTT_ROOT>/dist-agent/topgantt.mjs" validate roadmap.json

# Render standalone vector SVG (validates --zoom and --theme strictly)
node "<TOPGANTT_ROOT>/dist-agent/topgantt.mjs" render roadmap.json \
  --out roadmap.svg \
  --zoom week \
  --theme light

# Generate compressed #data= live viewer URL
node "<TOPGANTT_ROOT>/dist-agent/topgantt.mjs" url roadmap.json \
  --base-url https://conviapps.github.io/TopGantt/ \
  [--keep-avatars]
```

*(If `npm link` was run, replace `node "<TOPGANTT_ROOT>/dist-agent/topgantt.mjs"` with `topgantt`.)*

---

## 5. `#data=` Share URL Wire Format (`src/services/shareUrl.ts`)

* **Compressed format (default):** `#data=v1z.<base64url>` where the payload is UTF-8 JSON compressed with `deflate-raw` via Web `CompressionStream` (`node:zlib` compatible in Node 20+) and encoded with unpadded URL-safe Base64.
* **Uncompressed fallback:** `#data=v1.<base64url>` when `CompressionStream` is unavailable.
* **Safe URL guardrail:** `SAFE_SHARE_URL_MAX_LENGTH = 32_000` characters. Larger schedules should be saved as `.json` and loaded via TopGantt's **Import** drawer.
* **Browser behavior:** Opening a `#data=` link clears the hash via `history.replaceState`, validates the payload strictly, and opens it in a **read-only preview** until the user clicks **Save to My Projects** (preventing silent overwrites of existing IndexedDB projects).

---

## 6. Debugging the Agent Tools in Antigravity IDE

Press **F5** and select either:
* **Debug TopGantt CLI (validate sample)**
* **Debug TopGantt MCP Server**
* **Debug Current Vitest File** (for `src/mcp/server.test.ts` or `src/cli/topgantt.test.ts`)

Both `dist-agent/topgantt.mjs` and `dist-agent/mcp-server.mjs` are built with source maps so breakpoints in `src/cli/*.ts`, `src/mcp/*.ts`, and `src/engine/*.ts` bind directly.
