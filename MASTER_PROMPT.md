# TopGantt — Master Agent Kickoff Prompt & Build Plan

## 1. Project Identity
* **Application Name:** TopGantt
* **Repository:** `https://github.com/ConviApps/TopGantt.git`
* **Live Deployment URL (GitHub Pages):** `https://conviapps.github.io/TopGantt/`
* **Authorized Google OAuth Origin:** `https://conviapps.github.io` (and `http://localhost:5173` for local dev)
* **Dedicated Google Drive Folder:** `TopGantt` (tagged with `appProperties: { appFolder: "topgantt_root" }`)

## 2. Strict Scope Boundary (READ FIRST)
TopGantt is strictly a **100% client-side, static Gantt Chart Generator & Viewer** inspired by TeamGantt's clean visual design.

* **IN SCOPE:**
  * Generating beautiful, TeamGantt-style Gantt charts from a structured JSON file + profile image files.
  * Dual avatar ingestion (batch drag-and-drop JSON + image matching AND interactive Team Roster avatar upload drawer).
  * Responsive viewer controls (Day/Week/Month/Quarter zoom, Fit-to-Screen, collapsible groups, Assignee/Group/Tag/Search filters, visual toggles, Light/Dark mode, Compact/Comfortable density).
  * Offline-first browser storage using **IndexedDB** (`Dexie` or `idb`) + optional direct browser-to-Google-Drive sync into a dedicated `TopGantt` folder.
  * Dual high-fidelity export pipeline: **Single-Sheet SVG**, **Single-Sheet PNG**, **Multi-Page Tiled Vector PDF** (repeating left columns & top calendar headers), **Browser Print PDF fallback**, and **Self-Contained JSON**.
* **OUT OF SCOPE (DO NOT BUILD):**
  * No drag-and-drop task bar shifting or edge-dragging duration resizers.
  * No interactive task creation/deletion forms or undo/redo editing stacks.
  * No backend server, external database, or server-side OAuth client secrets.

## 3. Specification Pack Map
Read all companion documents in this repository before writing code:
1. `docs/ENVIRONMENT.md` — GitHub Pages setup, IndexedDB & browser safeguards, and Google Drive API v3 + GIS OAuth spec.
2. `docs/SCHEMA_SPEC.md` — `schemaVersion: "1.0"` JSON contract, timezone-naive calendar date math, validation/cycle detection, XSS safety, and avatar pipeline.
3. `docs/ARCHITECTURE.md` — Unified deterministic layout engine (`calculateGanttLayout`), TeamGantt split-pane viewer spec, toolbar/drawer UX, and dual vector export pipeline.
4. `fixtures/sample-project.json` — Complete test fixture covering groups, subtasks, 1-day tasks, milestones, dependencies (`FS`/`SS`/`FF`), tags, notes, and mixed avatars.
5. `fixtures/sample-project-template.json` — Clean starter template bundled for the **Download JSON Template** button.

## 4. Tech Stack & Core Dependencies
* **Build & Framework:** Vite + React + TypeScript + Tailwind CSS
* **Vite Base Path:** `base: '/TopGantt/'` (required for GitHub Pages subpath hosting)
* **Validation:** `zod` (for strict schema validation with human-readable field paths)
* **Local Storage:** `dexie` (or `idb`) wrapping IndexedDB
* **PDF Export (Lazy-Loaded):** `jspdf` + `svg2pdf.js` loaded exclusively via dynamic `import()` inside the PDF export handler so initial page load stays fast.

---

## 5. Phased Build Plan & Acceptance Criteria

Execute one phase at a time. Confirm all acceptance criteria before proceeding to the next phase.

### Phase 1 — Foundation, Date Engine, Schema Validator & Sample Fixtures
* Scaffold Vite + React + TypeScript + Tailwind CSS configured with `base: '/TopGantt/'` and `.github/workflows/deploy.yml` for GitHub Pages.
* Implement `src/engine/dateMath.ts`: timezone-naive `YYYY-MM-DD` parsing to UTC-midnight integer day indices, inclusive duration calculation, workday counting, and zoom-bucket generation (Day/Week/Month/Quarter).
* Implement `src/engine/validator.ts`: Zod schema validation matching `docs/SCHEMA_SPEC.md`, referential integrity checks, and DFS cycle detection for both `dependencies` and `parentId`.
* Bundle `fixtures/sample-project.json` and `fixtures/sample-project-template.json`.
* **Done When:** Unit tests pass for timezone/DST edge cases, 1-day inclusive tasks, invalid JSON error formatting, and circular dependency rejection.

### Phase 2 — Unified Layout Calculator & TeamGantt Split-Pane Viewer
* Implement `src/engine/layout.ts` (`calculateGanttLayout`): pure deterministic layout engine outputting exact `(x, y, width, height)` geometry for headers, weekend bands, Today line, collapsible groups, group rollup bars, task bars, progress fills, milestone diamonds, smart right-side labels, stacked avatars, and orthogonal 90° rounded dependency SVG paths.
* Build the split-pane UI: resizable left task tree + synchronized vertical scroll + horizontally scrollable right timeline + synchronized SVG overlay layer + hover tooltip popovers.
* Build the viewer toolbar: Zoom (`Day` / `Week` / `Month` / `Quarter`), **Fit Entire Project to Screen**, multi-select filters (Assignee, Group, Tag), task search, visual toggles, Row Density (`Compact`/`Comfortable`), and Light/Dark theme.
* **Done When:** `fixtures/sample-project.json` loads on first launch and renders cleanly across all 4 zoom levels with zero text clipping on 1-day bars and smooth synchronized scrolling.

### Phase 3 — Dual Ingestion, Avatar Rasterizer & Offline-First IndexedDB
* Build the **Import Drawer**: multi-file drag-and-drop zone accepting a `.json` file + batch image files simultaneously, **Load Sample Project**, and **Download JSON Template**.
* Implement `src/services/avatarPipeline.ts`: `<canvas>` image crop/resize to `128x128` WebP (with PNG fallback) Base64 Data URLs, exact/stem filename matching, and deterministic colored circular initials fallback.
* Build the **Team Roster Drawer**: view all members, inspect avatar match status, and upload/replace/remove individual profile images (immediately repacked into IndexedDB).
* Implement `src/services/localDb.ts` (IndexedDB via Dexie/idb) with `navigator.storage.persist()`, Firefox Private Browsing in-memory fallback + warning banner, `BroadcastChannel('topgantt_sync')` multi-tab sync, and `localStorage` UI preference persistence.
* **Done When:** Dropping `sample-project.json` alongside image files auto-matches and embeds avatars, survives page reloads offline, and exports back out as a single self-contained `.json` file.

### Phase 4 — Dual Vector Export Pipeline
* Implement `src/export/svgRenderer.ts`: builds a standalone, self-contained `<svg>` directly from `calculateGanttLayout` with embedded Base64 circular avatars, vector bars, rollup brackets, milestones, and dependency arrows.
* Implement `src/export/pngExporter.ts`: renders SVG to offscreen `<canvas>` at 2× DPR with automatic browser pixel-limit guardrails (desktop ~16,384 px / mobile 4,096 px) to prevent silent blank PNG exports.
* Implement `src/export/pdfExporter.ts`: dynamically imports `jspdf` + `svg2pdf.js`, supports A4/A3/Letter and Landscape/Portrait, slices large schedules horizontally (time blocks) and vertically (row chunks), and **repeats the Left Task Column and Top Calendar Header on every page** with tile coordinates (`Page X of Y — Row R, Col C`).
* Add `@media print` stylesheet + **"Browser Print / Save as PDF"** fallback option for CJK/Arabic/custom fonts.
* Build the unified **Export Modal** (format selector, optional date-range crop, metadata toggles, paper size).
* **Done When:** All 4 exports (SVG, PNG, Multi-Page Tiled PDF, Self-Contained JSON) download cleanly from the Export Modal without blocking the UI or throwing tainted-canvas errors.

### Phase 5 — Google Drive Dedicated Folder Sync & Production Polish
* Implement `src/services/googleDrive.ts` using Google Identity Services (GIS) client-side OAuth (`drive.file` scope only, `VITE_GOOGLE_CLIENT_ID` env variable).
* Ensure `requestAccessToken()` is invoked synchronously inside direct user click handlers (Safari/iOS popup blocker safety).
* Implement dedicated `TopGantt` folder find-or-create via `appProperties: { appFolder: "topgantt_root" }`, explicit `fields` parameters, `nextPageToken` pagination, and `parents: [folderId]` on creation.
* Implement offline-first sync queue (`syncStatus: "local" | "synced" | "pending" | "conflict"`), graceful `401` one-click **"Reconnect Google Drive"** prompt, and conflict resolution modal comparing Drive `modifiedTime` & `md5Checksum` (**Overwrite Cloud**, **Pull Cloud Version**, **Save as Conflict Copy**).
* Add a static `public/privacy.html` (or in-app Privacy Policy route) required for Google OAuth public verification.
* **Done When:** Users can sign in on `https://conviapps.github.io/TopGantt/`, save/load projects inside `My Drive/TopGantt/`, handle token expiration gracefully, and deploy cleanly via GitHub Actions.
