# TopGantt — JSON Schema, Validation & Avatar Pipeline (`SCHEMA_SPEC.md`)

## 1. Design Principles
* **Single Portable File:** Every TopGantt project is represented as one JSON document. Once avatars or a project logo are packed into Base64 WebP/PNG Data URLs, the `.json` file becomes 100% self-contained for IndexedDB storage, local download, sharing, and Google Drive sync.
* **Schema Versioning:** Every file requires `"schemaVersion": "1.0"` at the root so future versions of TopGantt can run non-breaking client-side migrations automatically.

---

## 2. Date & Calendar Math Rules (CRITICAL)
1. **Timezone-Naive Dates Only:** Every date field (`startDate`, `endDate`, `todayDate`) MUST be a calendar string formatted strictly as `YYYY-MM-DD`.
2. **No Local-Timezone Shifts:** Never pass `"YYYY-MM-DD"` into `new Date(str)` and read local `.getDate()` / `.getMonth()`, which shifts every bar backward by 1 day for users west of UTC. Parse `"YYYY-MM-DD"` explicitly into integers `(year, month, day)` and compute day indices via `Math.floor(Date.UTC(year, month - 1, day) / 86_400_000)`.
3. **DST Immunity:** Because day offsets use UTC midnight integer indices rather than local milliseconds divided by `86,400,000`, 23-hour and 25-hour Daylight Saving Time transitions will never introduce 1-pixel or off-by-one duration bugs.
4. **Inclusive End Dates:** `endDate` is strictly **inclusive**.
   * `startDate: "2026-05-15"`, `endDate: "2026-05-15"` → duration is **1 full calendar day** (`dayIndex(end) - dayIndex(start) + 1`).
   * `type: "milestone"` anchors on `startDate` (`endDate` is optional/ignored; if omitted, milestone occupies `startDate`).

---

## 3. Top-Level JSON Contract (`schemaVersion: "1.0"`)

```ts
export interface TopGanttProject {
  schemaVersion: "1.0";
  project: ProjectMetadata;
  settings?: ProjectSettings;
  members?: Member[];
  groups: Group[];
  tasks: Task[];
}

export interface ProjectMetadata {
  id: string;                      // Unique project identifier
  title: string;                   // Main chart heading
  subtitle?: string;               // Optional secondary heading
  logo?: string | null;            // Filename, Base64 Data URL, or null
  defaultZoom?: ZoomLevel;         // "day" | "week" | "month" | "quarter" (default: "week")
}

export type ZoomLevel = "day" | "week" | "month" | "quarter";

export interface ProjectSettings {
  workdays?: number[];             // 0=Sun..6=Sat (default: [1, 2, 3, 4, 5])
  showWeekends?: boolean;          // Default: true
  showTodayLine?: boolean;         // Default: true
  todayDate?: string;              // Optional fixed "YYYY-MM-DD" override for static snapshots
  showProgress?: boolean;          // Default: true
  showAvatars?: boolean;           // Default: true
  showDependencies?: boolean;      // Default: true
  showGroupRollups?: boolean;      // Default: true
}

export interface Member {
  id: string;                      // Referenced by Task.assigneeIds
  name: string;                    // Display name in tooltips, filters, and Team Roster
  role?: string;                   // Optional job title / role
  avatar?: string | null;          // Filename ("alice.jpg"), Base64 Data URL, or null
  color?: string;                  // Hex color (e.g. "#4F46E5") for initials badge fallback
}

export interface Group {
  id: string;                      // Referenced by Task.groupId
  name: string;                    // Section/phase header title
  color?: string;                  // Default hex color inherited by tasks in this group
  collapsed?: boolean;             // Initial collapsed state (default: false)
}

export interface Dependency {
  targetId: string;                // Predecessor Task.id (arrow points targetId -> current task)
  type?: "FS" | "SS" | "FF" | "SF";// Default: "FS" (Finish-to-Start)
}

export interface Task {
  id: string;                      // Unique task identifier
  groupId: string;                 // Must reference an existing Group.id
  parentId?: string | null;        // Optional parent Task.id for nested subtasks
  name: string;                    // Task title
  type?: "task" | "milestone";     // Default: "task"
  startDate: string;               // Required "YYYY-MM-DD"
  endDate?: string;                // Required for "task" (inclusive); optional for "milestone"
  progress?: number;               // Integer 0..100 (default: 0)
  color?: string;                  // Optional hex override for this task bar
  assigneeIds?: string[];          // Array of Member.id values
  dependencies?: Dependency[];     // Predecessor links
  tags?: string[];                 // Filter labels
  notes?: string;                  // Plain-text tooltip description
}
```

### Dependency Semantics
A dependency entry `{ targetId: "t_A", type: "FS" }` placed on Task `t_B` means **Task `t_B` depends on Task `t_A`** (arrow originates at `t_A` and terminates with an arrowhead at `t_B`):
* **`FS` (Finish-to-Start):** Right edge of `t_A` → Left edge of `t_B` (default).
* **`SS` (Start-to-Start):** Left edge of `t_A` → Left edge of `t_B`.
* **`FF` (Finish-to-Finish):** Right edge of `t_A` → Right edge of `t_B`.
* **`SF` (Start-to-Finish):** Left edge of `t_A` → Right edge of `t_B`.

---

## 4. Validation Rules & Error Reporting
Implement strict validation (using `zod` + custom graph checks) before loading any imported JSON into state:
1. **Readable Field-Level Errors:** Never crash with a raw stack trace. Return an ordered list of `{ path: string, message: string }` errors displayed inside the Import Drawer (e.g., `tasks[4].endDate: End date (2026-04-01) cannot be earlier than startDate (2026-04-05)`).
2. **Format & Range Checks:**
   * `schemaVersion` must be `"1.0"`.
   * Valid real calendar dates for `YYYY-MM-DD` (reject impossible dates like `"2026-02-30"`).
   * For `type: "task"`, `endDate` is required and `endDate >= startDate`.
   * `progress` clamped/validated to `0 <= progress <= 100`.
   * Optional hex color strings must match `/^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/`.
3. **Uniqueness & Referential Integrity:**
   * No duplicate `id` values within `members`, `groups`, or `tasks`.
   * Every `task.groupId` must exist in `groups`.
   * Every non-null `task.parentId` must exist in `tasks` (and belong to the same `groupId`, or warn/enforce consistency).
   * Every `assigneeId` must exist in `members` (or gracefully surface a non-fatal warning).
   * Every `dependency.targetId` must exist in `tasks` and cannot equal `task.id` (no self-dependency).
4. **Graph Cycle Detection:**
   * Run DFS cycle detection over `dependencies` and separately over `parentId` hierarchy.
   * Reject circular chains (e.g., `t_1 -> t_2 -> t_1`) with a clear error listing the cycle path so rendering never hangs the browser tab.

---

## 5. Security & XSS Sanitization
Imported JSON and image files may come from untrusted third parties:
* **Strict Text Escaping:** Render all string fields (`title`, `subtitle`, `name`, `role`, `tags`, `notes`) strictly via React text bindings or SVG `<text>` text nodes. Never use `dangerouslySetInnerHTML` or `innerHTML`.
* **Canvas Rasterization of Uploaded Images:** Every uploaded profile photo or project logo MUST be decoded and re-encoded through an offscreen `<canvas>` into a **`128×128` center-cropped WebP** (falling back to PNG if WebP canvas encoding is unsupported) Base64 Data URL:
  * Neutralizes embedded `<script>` payloads in malicious `.svg` uploads.
  * Eliminates CORS tainted-canvas failures during PNG export.
  * Keeps file sizes tiny (~3–8 KB per avatar) so multi-person projects remain compact in IndexedDB and Google Drive.
* **Reject External Hotlink URLs:** Do not allow arbitrary `http://` or `https://` image URLs to render inside the exportable canvas/SVG directly (they taint exports and break offline mode). Treat non-Data-URL strings in `member.avatar` strictly as filenames to match against uploaded image files.

---

## 6. Dual Profile Image Resolution Pipeline
TopGantt supports **both** batch file upload and in-app Team Roster editing. Resolve each member's visual avatar in strict priority order:

1. **Embedded Base64 Data URL:** If `member.avatar` begins with `data:image/(webp|png|jpeg);base64,`, render it immediately.
2. **Batch File Drop Match:** When a user drops a `.json` file alongside one or more image files (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`):
   * First try case-insensitive exact filename match against `member.avatar` (e.g., `"sarah.jpg"` matches `Sarah.JPG`).
   * Second try case-insensitive filename stem match (e.g., `"sarah.jpg"` or `"sarah"` matches `sarah.png`).
   * Third try matching filename stem against `member.id` or slugified `member.name` if `member.avatar` is omitted.
   * Rasterize matched images to `128×128` WebP Base64 and write the Data URL back into `member.avatar` inside the active IndexedDB project.
3. **Team Roster Panel Upload:** Users can open the **Team Roster** drawer at any time to click any member, upload/replace their photo (auto-cropped & rasterized to `128×128` WebP Base64), or clear it back to initials.
4. **Deterministic Initials Fallback:** If no image is embedded or matched, generate a crisp circular monogram badge (up to 2 initials from `member.name`, white bold typography) filled with `member.color` (or a deterministic accessible palette color hashed from `member.id`). Never show a broken image icon.
