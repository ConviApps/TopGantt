# TopGantt — Future Improvements & Technical Roadmap (`ROADMAP.md`)

This document tracks remaining low-priority polish items, developer-experience upgrades, and read-only feature enhancements suitable for future iterations.

---

## 1. Low-Priority Correctness & Polish (`L1`–`L13`)

| ID | Area | Current Behavior | Proposed Improvement |
| :--- | :--- | :--- | :--- |
| **L1** | Forward compatibility (`src/engine/validator.ts`) | Zod strips unknown keys on `project`, `group`, `task`, `member`, and `settings`. | Add `.passthrough()` (or preserve extensions) so future optional metadata survives import → save → export round-trips. |
| **L2** | Cross-type dependency cycles (`src/engine/validator.ts`) | All directed cycles in `dependencies` are rejected, including logically schedulable pairs (e.g., `A --SS--> B` and `B --FF--> A`). | Either document the strict DAG rule in `SCHEMA_SPEC.md` or allow non-conflicting mixed-anchor cycles while rejecting `FS`-dominant contradictions. |
| **L3** | Duplicate assignees & blank tags (`src/engine/validator.ts`) | Duplicate `assigneeIds` on a task and empty/whitespace `tags` are accepted; duplicate assignees cause duplicate React keys and SVG `clipPath` IDs. | Deduplicate or reject duplicate `assigneeIds` and trim/reject blank tags in `taskSchema`. |
| **L4** | Project logo aspect ratio (`src/services/avatarPipeline.ts`) | `project.logo` uses the same square `128×128` center-crop rasterizer as avatars, clipping wide brand logos. | Add a `contain` mode (preserving aspect ratio, e.g. max `256×128`) for `project.logo` while keeping `128×128` square crop for member avatars. |
| **L5** | iPadOS canvas detection (`src/export/pngExporter.ts`) | `detectMobileDevice()` checks only the UA string, so iPadOS (`Macintosh` UA) receives desktop `16,384 px` limits and can fail Safari's `4,096 px` canvas limit. | Include `navigator.maxTouchPoints > 1 && /Macintosh/i.test(ua)` in `detectMobileDevice()`. |
| **L6** | Pure `todayDate` injection (`src/engine/layout.ts`) | When `project.settings.todayDate` is omitted, `calculateGanttLayout()` calls `getTodayCalendarDate()` (system clock). | Pass `todayDate?: string` explicitly through `GanttViewState` so `calculateGanttLayout` is 100% pure/deterministic. |
| **L7** | React StrictMode updater purity (`src/App.tsx`) | `BroadcastChannel` handler calls `activateProjectState` inside a `setActiveRecordId` state updater function. | Track `activeRecordIdRef` and perform `activateProjectState` outside the state updater. |
| **L8** | Raw `#json=` URL decoding (`src/services/shareUrl.ts`) | `URLSearchParams` decodes `+` as a space in `#json=...` links, which can corrupt unescaped strings. | Parse `#json=` manually or document `encodeURIComponent` strictly; prefer `#data=v1z.` for all links. |
| **L9** | Partial first-week label (`src/engine/dateMath.ts`) | `buildWeekBuckets` labels a partial leading week with its Monday date, which may precede `timelineStartDay`. | Label partial leading buckets with `dayIndexToParts(cursor)` or align timeline start to Monday when `zoom === "week"`. |
| **L10** | Accessibility (`GanttViewer.tsx`, modals) | Splitter is mouse-only (no touch/pointer/keyboard arrows), tooltips are hover-only (no focus/tap trigger), and modals lack focus trapping. | Add pointer events + arrow-key support on `role="separator"`, keyboard `onFocus`/`onBlur` + tap support for `TaskTooltip`, and a shared focus-trap hook for modals/drawers. |
| **L11** | Proactive OAuth token expiry tracking (`src/services/googleDrive.ts`) | GIS `expires_in` is ignored; expiration is only detected when an API call returns `401`. | Record `tokenExpiresAt = Date.now() + expires_in * 1000` and proactively mark `authExpired` / prompt reconnect before starting sync operations. |
| **L12** | Sample fixture freshness (`fixtures/sample-project.json`) | Uses fixed `2026-03` to `2026-05` dates with `todayDate: "2026-04-15"`. | Consider adding a relative-date helper when seeding the first-run demo (keeping the raw fixture deterministic for unit tests). |
| **L13** | Cropped export row & label clipping (`src/engine/layout.ts`) | With `dateRangeOverride`, tasks completely outside the crop window still emit empty rows, and bars ending just left of the window can render right-side labels inside the window. | Add an optional "Hide out-of-range tasks" toggle in `ExportModal` and clip/suppress out-of-window bar labels cleanly. |

---

## 2. Tooling, CI & Packaging Gaps

1. **Repository Metadata:** Add a root `README.md` (with screenshots, quick-start, and live link) and `LICENSE` file; add a maintainer contact email to [public/privacy.html](file:///d:/GitHub/ConviApps/TopGantt/public/privacy.html) before submitting for Google OAuth verification.
2. **Explicit `esbuild` Dependency:** Add `esbuild` to `devDependencies` in `package.json` instead of relying on Vite's transitive install for `scripts/build-agent.mjs`.
3. **Linting & Formatting:** Add ESLint (`@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`) and a `"lint"` script wired into `.github/workflows/deploy.yml`.
4. **Browser E2E & Multi-Timezone CI:**
   * Add Playwright smoke tests verifying first-run load, file import + collision dialog, SVG/PNG/PDF export downloads, and offline reload via `sw.js`.
   * Run `npm test` in CI under `TZ=UTC`, `TZ=America/Los_Angeles`, and `TZ=Pacific/Kiritimati` to continuously verify timezone/DST immunity.
5. **Real JSON Schema for Agents & Portable Packaging:**
   * Use `zod-to-json-schema` (already in `node_modules`) in `get_gantt_schema` / `topgantt schema` to emit the formal JSON Schema alongside the starter template.
   * Document or publish `topgantt` / `topgantt-mcp` via npm / `npx` so external workspaces do not need hard-coded local repository paths.
6. **Automatic Background Sync Queue:** When the user signs back into Google Drive, offer a one-click **"Sync All Pending"** action for records with `syncStatus === "pending"`.

---

## 3. High-Value Viewer & Export Features (Within Read-Only Scope)

1. **Large-Schedule Virtualization:** Virtualize rows in `GanttViewer` (`500+` tasks) so DOM node count stays constant while scrolling.
2. **Export Legend (Specified in `ARCHITECTURE.md` §4):** Render a compact footer/header legend in `svgRenderer.ts` showing group color swatches and dependency arrow notation (`FS` / `SS` / `FF` / `SF`).
3. **Critical-Path & Overdue Highlighting:** Optional read-only toolbar toggles to highlight longest dependency chains (critical path) and tasks past `todayDate` with `progress < 100`.
4. **Baseline Variance Overlay:** Optional `baselineStartDate` / `baselineEndDate` fields on `Task` rendered as thin reference bars underneath actual schedule bars.
5. **Locale-Aware Calendar Headers:** Optional `locale` setting using `Intl.DateTimeFormat` for localized month and weekday labels.
6. **Content Security Policy (CSP):** Add a strict `<meta http-equiv="Content-Security-Policy">` tag in `index.html` restricting scripts to `'self'` and `https://accounts.google.com/gsi/client`.
