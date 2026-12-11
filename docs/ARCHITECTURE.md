# TopGantt — Layout Engine, Viewer UX & Dual Export Pipeline (`ARCHITECTURE.md`)

## 1. Recommended Repository Structure

```text
TopGantt/
├── .github/
│   └── workflows/
│       └── deploy.yml                # Automated GitHub Pages deployment
├── .vscode/
│   ├── launch.json                   # F5 debugging (Chrome, Edge, Vitest, CLI, MCP)
│   └── tasks.json                    # Background Vite dev server & agent build tasks
├── docs/
│   ├── ENVIRONMENT.md
│   ├── SCHEMA_SPEC.md
│   ├── ARCHITECTURE.md
│   ├── AGENT_GUIDE.md
│   └── ROADMAP.md
├── fixtures/
│   ├── sample-project.json           # Bundled rich demo schedule
│   └── sample-project-template.json  # Minimal starter JSON template
├── public/
│   ├── icon.svg / icon-192.png / icon-512.png
│   ├── manifest.webmanifest          # PWA metadata (helps Safari/offline install)
│   └── privacy.html                  # Static Privacy Policy for Google OAuth verification
├── scripts/
│   └── build-agent.mjs               # Bundles standalone MCP server & CLI into dist-agent/
├── skills/
│   └── topgantt/SKILL.md             # Cross-project agent skill
├── src/
│   ├── engine/
│   │   ├── types.ts                  # TopGanttProject schema interfaces
│   │   ├── dateMath.ts               # Timezone-naive YYYY-MM-DD integer day math
│   │   ├── validator.ts              # Zod schema validation, #RGB normalization + DFS cycles
│   │   └── layout.ts                 # Unified deterministic calculateGanttLayout()
│   ├── services/
│   │   ├── avatarPipeline.ts         # Batch filename matcher + 128x128 WebP canvas rasterizer
│   │   ├── localDb.ts                # Dexie IndexedDB store + private-mode fallback + BroadcastChannel
│   │   ├── googleDrive.ts            # GIS OAuth + Drive API v3 dedicated TopGantt folder sync
│   │   ├── shareUrl.ts               # Compressed #data= URL hash encoder/decoder
│   │   └── swGenerator.ts            # Build-time offline Service Worker generator
│   ├── export/
│   │   ├── svgRenderer.ts            # Pure vector <svg> & viewport-culled tile <svg> generator
│   │   ├── pngExporter.ts            # 2x DPR offscreen canvas exporter + pixel-limit guardrails
│   │   ├── pdfExporter.ts            # Dynamic jsPDF + svg2pdf.js multi-page tiled PDF engine
│   │   └── printExporter.ts          # Dedicated print-only SVG mount for browser print
│   ├── components/
│   │   ├── Toolbar.tsx               # Zoom, Fit-to-Screen, Filters, Toggles, Theme, Sync/Export buttons
│   │   ├── GanttViewer.tsx           # Split-pane synchronized viewer + SVG dependency overlay
│   │   ├── TaskTooltip.tsx           # Imperative hover popover for tasks, milestones, and groups
│   │   ├── ImportDrawer.tsx          # Drag-and-drop JSON + batch images, Sample & Template buttons
│   │   ├── ImportCollisionModal.tsx  # Keep Both / Replace / Cancel dialog on ID collisions
│   │   ├── TeamRosterDrawer.tsx      # Member avatar status + click-to-upload/replace
│   │   ├── ProjectSwitcher.tsx       # Local IndexedDB project list, guarded delete & share link
│   │   ├── DriveMenu.tsx             # Google Drive sign-in, sync status & remote file list
│   │   ├── ExportModal.tsx           # SVG / PNG / Tiled PDF / Print / Self-Contained JSON exporter
│   │   └── ConflictModal.tsx         # Drive sync conflict resolution dialog
│   ├── mcp/
│   │   └── server.ts                 # Stdio MCP server for external AI agents
│   ├── cli/
│   │   └── topgantt.ts               # Standalone CLI (schema, validate, render, url)
│   ├── App.tsx
│   ├── main.tsx
│   └── index.css                     # Tailwind CSS + @media print rules
├── AGENTS.md                         # In-repo AI coding agent instructions & invariants
├── MASTER_PROMPT.md
├── vite.config.ts                    # base: '/TopGantt/' + offline SW plugin
└── package.json
```

---

## 2. Unified Deterministic Layout Engine (`calculateGanttLayout`)

Because TopGantt is strictly a **Generator & Viewer**, build **one pure TypeScript layout engine** that drives BOTH the interactive browser viewer and the vector export pipeline (SVG, PNG, Tiled PDF).

### Inputs
* `project: TopGanttProject`
* `viewState`:
  * `zoom: "day" | "week" | "month" | "quarter"`
  * `density: "compact" | "comfortable"` (e.g., row heights `34px` vs `44px`)
  * `collapsedGroupIds: Set<string>`
  * `filters`: `{ assigneeIds: string[], groupIds: string[], tags: string[], searchQuery: string }`
  * `toggles`: `{ showAvatars, showProgress, showDependencies, showGroupRollups, showWeekends, showTodayLine }`
  * `dateRangeOverride?: { startDate: string, endDate: string }` (used by Export Modal cropping)
  * `viewportWidth?: number` (used to calculate **Fit Entire Project to Screen** dynamic `pxPerDay`)

### Outputs (`GanttLayoutModel`)
* **Timeline Geometry:** `timelineStartDay`, `timelineEndDay`, `pxPerDay`, `totalTimelineWidth`, `totalBodyHeight`, `headerHeight`, two-tier header cells (`topTierCells`, `bottomTierCells`), `weekendBands[]`, and `todayLineX | null`.
* **Visible Rows (`LayoutRow[]`):** Ordered list of `group` rows and `task` / `milestone` rows with exact `y`, `height`, `depth` (0 for group, 1 for task, 2+ for nested subtask), and display metadata.
* **Bars & Rollups (`LayoutBar[]`):** Exact `x`, `y`, `width`, `height`, `fillColor`, `progressWidth`, `labelPlacement` (`"right"` by default for TeamGantt clarity; optional inside label when bar is wide), `avatars[]` positions, and `isGroupRollup` / `isMilestone` flags.
  * **Group Rollup Math:** Automatically compute earliest child `startDate`, latest child `endDate`, and duration-weighted average `progress` across all tasks inside each group (even when the group is collapsed).
* **Dependency Paths (`LayoutDependency[]`):** Pre-computed orthogonal 90° rounded-corner SVG path `d` strings (`M ... L ... Q ...`) connecting predecessor/successor bar anchors (`FS`, `SS`, `FF`, `SF`) cleanly without cutting diagonally across unrelated bars. Only emit paths where both source and target rows are currently visible (not hidden by collapsed groups or filters).

### Zoom Scale Reference

| Zoom Level | Top Header Tier | Bottom Header Tier | Default `pxPerDay` |
| :--- | :--- | :--- | :--- |
| **Day** | Month + Year (`April 2026`) | Day + Weekday (`15 W`) | `36 px` |
| **Week** | Month + Year (`April 2026`) | Week start (`Apr 13`, `W16`) | `18 px` |
| **Month** | Year (`2026`) | Month (`Apr`, `May`) | `6 px` |
| **Quarter** | Year (`2026`) | Quarter (`Q1`, `Q2`) | `2.5 px` |
| **Fit to Screen** | Dynamic based on span | Dynamic based on span | `(availableWidth - padding) / totalDays` |

---

## 3. TeamGantt Visual & Viewer UX Specification

### Split-Pane Architecture
* **Left Pane (Task Tree):** Default width `300px` (resizable via draggable vertical splitter from `200px` to `520px`). Shows:
  * Collapsible group headers with colored accent indicator, chevron toggle, and task count badge.
  * Indented task & subtask rows with subtle tree connector lines, optional compact progress `%` pill, and milestone diamond icon.
* **Right Pane (Timeline Grid + SVG Overlay):**
  * Sticky two-tier calendar header at top.
  * Subtle vertical gridlines and lightly tinted weekend columns (`showWeekends`).
  * Horizontal bars with smooth rounded corners (`rx=6`), slightly darker left-to-right progress fill bar, and crisp milestone diamonds (`45°` rotated square).
  * **Smart Bar Labeling:** Render task title + stacked circular assignee avatars (max 3 visible + `+N` overflow badge) cleanly to the **right** of every bar/milestone so 1-day tasks remain 100% legible at every zoom level.
  * **Today Indicator:** Crisp vertical accent line (`#EF4444` or `#F43F5E`) with a small `"Today"` pill at the header top.
  * **Synchronized SVG Overlay:** Positioned over the timeline rows (`pointer-events: none`) specifically for orthogonal dependency paths and arrowheads so arrows remain razor-sharp at any zoom level.
* **Vertical Scroll Synchronization:** Both panes scroll vertically in strict lockstep (either via a shared vertical scroll wrapper with sticky left column, or synchronized `scrollTop` listeners), while the right pane scrolls horizontally independently.

### Interactive Viewer Controls (No Task Editing)
* **Hover Tooltips (`TaskTooltip`):** Hovering any bar, milestone, or group rollup opens a clean popover showing:
  * Task/Group title + status badge (`Completed`, `In Progress`, `Not Started`)
  * Date range + inclusive duration (`5 calendar days / 5 workdays`)
  * Progress percentage bar
  * Assignees (avatar + full name + role)
  * Tags + plain-text `notes`
* **Toolbar:**
  * Left: TopGantt brand/project title + **Project Switcher** dropdown (with IndexedDB / Google Drive sync status badge).
  * Center: Zoom segmented control (`Day` | `Week` | `Month` | `Quarter`) + **Fit to Screen** button.
  * Right: **Filter** popover (Assignee, Group, Tag + instant Search input), **View Options** menu (Avatars, Progress %, Dependencies, Group Rollups, Weekends, Today Line, Density, Light/Dark Theme), **Team Roster** button (with unmatched-avatar badge count), **Import** button, **Drive Sync / Sign In** button, and primary **Export** button.
* **First-Run Experience:** On first visit when IndexedDB is empty, automatically load `fixtures/sample-project.json` so users immediately experience a rich, polished Gantt chart, with a subtle banner offering **"Import Your JSON"** or **"Download JSON Template"**.

---

## 4. Dual Export Pipeline Specification

All exports live inside a unified **Export Modal** supporting optional **Date Range Cropping** (`Full Project` vs custom `From / To`), **Theme** (`Light` recommended for print/slides, or `Match Viewer`), and metadata toggles (Title/Subtitle header, Legend, Avatars, Dependencies).

### 1. Single-Sheet SVG (`svgRenderer.ts`)
* Generates a completely self-contained `<svg xmlns="http://www.w3.org/2000/svg">` directly from `calculateGanttLayout`:
  * Includes project title/subtitle header, optional rasterized project logo, full Left Task Column, Top Calendar Header, Grid, Bars, Milestones, Dependency Arrows, and circular `<clipPath>` embedded Base64 avatars.
  * Uses clean system sans-serif font stack (`Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`) for reliable rendering across Figma, Illustrator, PowerPoint, and browsers.
  * **Immune to browser canvas pixel limits.**

### 2. Single-Sheet PNG (`pngExporter.ts`)
* Serializes the generated SVG into a Blob URL, draws it onto an offscreen `<canvas>` at `2×` Retina scale, and triggers PNG download.
* **Mandatory Pixel-Limit Guardrails:**
  * Detect device/browser limits (cap target canvas dimension safely at `16,384 px` on desktop and `4,096 px` on iOS/mobile, and total area within safe limits).
  * If `width * dpr` or `height * dpr` exceeds safe bounds, automatically step down `dpr` (e.g., `2 -> 1.5 -> 1`). If even `1×` exceeds safe canvas limits, warn the user clearly in the modal and recommend **SVG**, **Multi-Page Tiled PDF**, a zoomed-out scale (`Month`/`Quarter`), or **Date Range Cropping**—never silently download a blank PNG.

### 3. Multi-Page Tiled Vector PDF (`pdfExporter.ts`)
* Dynamically import `jspdf` and `svg2pdf.js` (`const [{ jsPDF }, { svg2pdf }] = await Promise.all([...])`) ONLY when the user triggers PDF export.
* **Configuration:** Paper size (`A4`, `A3`, `Letter`) and orientation (`Landscape` default, `Portrait` optional).
* **Deterministic Vector Tiling:**
  1. Compute printable content area per page (minus margins, optional project title banner on row 1, and compact footer).
  2. Reserve fixed left strip on **every page** for the **Left Task Name Column** (`leftColWidth`).
  3. Reserve fixed top strip on **every page** for the **Top Calendar Header** (`headerHeight`).
  4. Partition the remaining horizontal timeline width into column tiles (`colIndex = 0..C-1`) aligned cleanly to day/week boundaries where possible, and partition visible rows into vertical row tiles (`rowIndex = 0..R-1`) aligned cleanly to whole row heights (never slicing a task bar in half across a page break!).
  5. For each `(rowIndex, colIndex)` tile, construct a cropped tile `<svg>` containing:
     * Repeating Top-Left corner header + Repeating Left Task Column (for rows in `rowIndex`)
     * Repeating Top Calendar Header (for time span in `colIndex`)
     * Clipped timeline body + bars + milestones + dependency arrows for `(rowIndex, colIndex)`
     * Subtle footer: `{project.title} — Page {p} of {total} (Row {r+1}/{R}, Col {c+1}/{C})`
  6. Render each tile `<svg>` onto its `jsPDF` page via `svg2pdf()` for crisp, infinitely zoomable vector graphics and selectable text.

### 4. Browser Print / Save as PDF Fallback
* Because `svg2pdf.js` relies on standard PDF fonts (which have limited CJK/Arabic/Unicode glyph coverage unless large custom TTF fonts are bundled), provide a **"Print / System PDF (Best for Non-Latin Fonts)"** button inside the Export Modal backed by clean `@media print` CSS rules (`@page { size: landscape; margin: 10mm; }`, hiding toolbars/drawers, preserving background colors via `print-color-adjust: exact`).

### 5. Self-Contained JSON Export
* Downloads `{slugified-project-title}.json` with `schemaVersion: "1.0"` and all uploaded/matched member avatars and logo already packed as Base64 Data URLs—guaranteeing one-file portability.
