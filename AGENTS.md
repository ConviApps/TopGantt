# TopGantt — AI Coding Agent Instructions (`AGENTS.md`)

> Read this file first whenever assisting with development, bug fixes, tests, or future features in the **TopGantt** repository.

---

## 1. Project Identity & Strict Scope Boundary

* **Application:** TopGantt — a **100% client-side, static Gantt Chart Generator & Viewer** inspired by TeamGantt.
* **Stack:** Vite 6 + React 19 + TypeScript (strict) + Tailwind CSS v4 + Zod + Dexie (IndexedDB) + lazy-loaded `jsPDF` & `svg2pdf.js`.
* **Hosting:** GitHub Pages at `https://conviapps.github.io/TopGantt/` (`base: '/TopGantt/'` in `vite.config.ts`).
* **Out of Scope (Do Not Build unless explicitly requested by the user):**
  * No drag-and-drop task bar shifting or edge-dragging duration resizers.
  * No interactive task creation/deletion CRUD forms or undo/redo editing stacks.
  * No backend server, hosted database, or server-side OAuth secrets.

---

## 2. Repository Map

```text
TopGantt/
├── .github/workflows/deploy.yml       # CI: npm test -> npm run build -> GitHub Pages
├── .vscode/
│   ├── launch.json                    # F5 debug configs (Chrome, Edge, Vitest, CLI, MCP)
│   └── tasks.json                     # Background Vite dev server & agent bundle tasks
├── docs/
│   ├── ARCHITECTURE.md                # Layout engine, split-pane UI & export pipeline spec
│   ├── ENVIRONMENT.md                 # Hosting, IndexedDB safeguards & Google Drive API spec
│   ├── SCHEMA_SPEC.md                 # schemaVersion "1.0" contract, date math & XSS rules
│   ├── AGENT_GUIDE.md                 # Cross-project MCP server, CLI & #data= URL guide
│   └── ROADMAP.md                     # Prioritized backlog (L1-L13, DX, tests, features)
├── fixtures/
│   ├── sample-project.json            # Default demo project loaded on first visit
│   └── sample-project-template.json   # Starter template exported by Import Drawer & CLI
├── public/
│   ├── icon.svg / icon-192.png / icon-512.png
│   ├── manifest.webmanifest           # PWA manifest (/TopGantt/ scope)
│   └── privacy.html                   # Static Privacy Policy for Google OAuth verification
├── scripts/
│   └── build-agent.mjs                # esbuild bundler -> dist-agent/{mcp-server,topgantt}.mjs
├── skills/topgantt/SKILL.md           # Distributable agent skill for external workspaces
└── src/
    ├── engine/
    │   ├── types.ts                   # Core TypeScript schema interfaces
    │   ├── dateMath.ts                # Timezone-naive YYYY-MM-DD UTC-midnight day math
    │   ├── validator.ts               # Zod validation, #RGB normalization & DFS cycle checks
    │   └── layout.ts                  # Pure calculateGanttLayout() shared by viewer & exports
    ├── services/
    │   ├── avatarPipeline.ts          # 4-tier matcher + 128x128 WebP/PNG canvas rasterizer
    │   ├── localDb.ts                 # Dexie IndexedDB + private-mode fallback + BroadcastChannel
    │   ├── googleDrive.ts             # GIS OAuth (drive.file) + Drive v3 dedicated folder sync
    │   ├── shareUrl.ts                # deflate-raw + base64url #data= encoder/decoder
    │   └── swGenerator.ts             # Build-time offline Service Worker generator (dist/sw.js)
    ├── export/
    │   ├── svgRenderer.ts             # Standalone <svg> & viewport-culled PDF tile <svg>
    │   ├── pngExporter.ts             # 2x DPR canvas rasterizer + pixel-limit guardrails
    │   ├── pdfExporter.ts             # Lazy-loaded jsPDF + svg2pdf.js multi-page tiler
    │   └── printExporter.ts           # Dedicated print-only SVG mount for window.print()
    ├── components/
    │   ├── Toolbar.tsx                # Zoom, Fit-to-Screen, filters, toggles, theme, actions
    │   ├── GanttViewer.tsx            # Split-pane synchronized viewer + SVG dependency overlay
    │   ├── TaskTooltip.tsx            # Imperative TaskTooltipHandle popover (zero chart re-renders)
    │   ├── ProjectSwitcher.tsx        # Saved projects list, guarded delete, share link copy
    │   ├── ImportDrawer.tsx           # Multi-file JSON + image dropzone, sample/template buttons
    │   ├── ImportCollisionModal.tsx   # Keep Both / Replace / Cancel dialog on duplicate project.id
    │   ├── TeamRosterDrawer.tsx       # Member avatar status & individual upload/clear
    │   ├── ExportModal.tsx            # SVG / PNG / Tiled PDF / System Print / JSON dialog
    │   ├── DriveMenu.tsx              # Google Drive sign-in, sync status & remote file browser
    │   └── ConflictModal.tsx          # Overwrite Cloud / Pull Cloud / Save Conflict Copy dialog
    ├── mcp/server.ts                  # Stdio MCP server (4 tools)
    ├── cli/topgantt.ts                # Standalone CLI (schema, validate, render, url)
    ├── App.tsx                        # Application state, banners, modals & DB/Drive orchestration
    ├── main.tsx                       # React root + production Service Worker registration
    └── index.css                      # Tailwind v4 + @media print rules
```

---

## 3. Non-Negotiable Engineering Invariants

When modifying or extending TopGantt, preserve these invariants:

1. **Single Layout Engine Drives Everything:**
   * All geometry (headers, weekend bands, Today line, collapsible rows, rollups, bars, avatars, orthogonal dependency paths) MUST live in `calculateGanttLayout()` in `src/engine/layout.ts`. Never duplicate layout math inside React components or SVG/PDF exporters.
2. **Timezone-Naive Calendar Date Math:**
   * Never pass `"YYYY-MM-DD"` to `new Date(str)` and read local `.getDate()` / `.getMonth()`. Always use `parseCalendarDate`, `dateToDayIndex`, `dayIndexToDate`, `inclusiveDurationDays`, and `countWorkdays` from `src/engine/dateMath.ts`.
   * `endDate` is strictly **inclusive** (`startDate === endDate` is 1 calendar day).
3. **Hex Color Normalization (`#RGB` → `#RRGGBB`):**
   * UI components append CSS alpha hex suffixes (e.g. `${color}CC`). Always pass user/JSON colors through `normalizeHexColor()` (and `validator.ts` normalizes on parse) so 3-digit `#RGB` values never break CSS.
4. **XSS & Export Canvas Safety:**
   * Never use `dangerouslySetInnerHTML` or `innerHTML`. Render strings via React text nodes or `escapeXml()` in SVG strings, and use `DOMParser` + `document.importNode` for SVG DOM injection (see `printExporter.ts`).
   * Never render external `http(s)://` URLs inside `member.avatar` or `project.logo` (taints PNG exports and breaks offline mode). Rasterize all uploaded images to `128×128` WebP/PNG Data URLs via `avatarPipeline.ts`.
5. **Data Loss & Sync Protection:**
   * Never silently overwrite an existing `StoredProjectRecord` on file import, `#data=` URL load, or Google Drive open — route through `ImportCollisionModal` (`Keep Both` / `Replace` / `Cancel`) or `ConflictModal` (`evaluateDriveLoadAction`).
   * `#data=` URLs open as a read-only preview (`sharedPreviewProject`) until explicitly saved by the user.
   * Keep `localDb.ts` in IndexedDB on runtime errors (e.g., `QuotaExceededError`); throw `StorageOperationError` and show a banner rather than silently switching to an empty in-memory map. Memory fallback is strictly for `init()`/`open()` failures (e.g., Firefox Private Browsing).
6. **Export Performance & Guardrails:**
   * Keep `jspdf` and `svg2pdf.js` dynamically imported inside `pdfExporter.ts` so the initial bundle stays small.
   * `renderGanttTileSvg()` in `svgRenderer.ts` MUST cull elements to the tile's `x/y` viewport so multi-page PDFs stay fast and compact.
   * Keep `ExportModal` split (`ExportModal` → `ExportModalContent` mounted only when `open === true`) so `calculateGanttLayout` and `calculatePdfTiles` do not run while the modal is closed.
7. **Viewer Performance & Scroll Alignment:**
   * `TaskTooltip` uses an imperative `TaskTooltipHandle` ref (`show` / `move` / `hide`) so hovering does not re-render `GanttViewer`.
   * Keep the bottom horizontal-scrollbar spacer on the left pane (`computeHorizontalScrollbarHeight`) so left/right rows stay aligned on Windows.
8. **Google Drive OAuth (`drive.file` scope only):**
   * Never `await` before calling `requestDriveAccessTokenSync()` inside click handlers (Safari/iOS popup-blocker rule).
   * Always handle `401` (`DriveAuthExpiredError`) gracefully without losing local IndexedDB state.
9. **Agent Interfaces (`src/mcp/server.ts` & `src/cli/topgantt.ts`):**
   * Whenever you change `src/engine/*`, `src/export/svgRenderer.ts`, or `src/services/shareUrl.ts`, rebuild `dist-agent/` via `npm run build:agent`.
   * Keep CLI flags (`--zoom`, `--theme`) and MCP inputs (`dateRangeOverride`, absolute `outputPath`/`jsonOutputPath`) strictly validated.

---

## 4. Essential Commands & F5 Debugging

```bash
npm test            # Run all Vitest unit tests (13 files, 61 tests)
npm run lint        # Run ESLint across TypeScript, React, E2E & scripts
npm run build       # TypeScript check (tsc -b) + Vite build (dist/ + CSP + dist/sw.js)
npm run build:agent # Rebuild dist-agent/mcp-server.mjs & dist-agent/topgantt.mjs (with sourcemaps)
npm run test:e2e    # Run Playwright browser E2E smoke suite against Vite preview
npm run dev         # Start Vite dev server at http://localhost:5173/TopGantt/
```

* **Antigravity / VS Code `F5`:** Pre-configured in `.vscode/launch.json` and `.vscode/tasks.json`. Pressing `F5` starts Vite on port `5173` and attaches Chrome with `/TopGantt` source-map `pathMapping`. Additional configurations debug Edge, the current Vitest file, all Vitest tests, the CLI, and the MCP server.

---

## 5. Planned Future Work

See [docs/ROADMAP.md](file:///d:/GitHub/ConviApps/TopGantt/docs/ROADMAP.md) for the prioritized backlog of remaining polish items (`L1`–`L13`), tooling improvements (ESLint, Playwright E2E, multi-timezone CI), and read-only viewer enhancements.
