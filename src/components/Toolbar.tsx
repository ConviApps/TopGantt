import { useEffect, useRef, useState } from "react";
import type {
  GanttFilters,
  GanttToggles,
  RowDensity,
} from "../engine/layout.ts";
import type { TopGanttProject, ZoomLevel } from "../engine/types.ts";
import { isEmbeddedDataUrl } from "../services/avatarPipeline.ts";
import type { DriveFileMetadata } from "../services/googleDrive.ts";
import type { StoredProjectRecord } from "../services/localDb.ts";
import { DriveMenu } from "./DriveMenu.tsx";
import { ProjectSwitcher } from "./ProjectSwitcher.tsx";

interface ToolbarProps {
  project: TopGanttProject;
  projects: StoredProjectRecord[];
  activeRecord: StoredProjectRecord | null;
  unmatchedAvatarCount: number;
  driveState: {
    isConfigured: boolean;
    isSignedIn: boolean;
    authExpired: boolean;
    isBusy: boolean;
    folderName: string | null;
    driveFiles: DriveFileMetadata[];
    statusMessage: string | null;
    errorMessage: string | null;
  };
  zoom: ZoomLevel;
  fitToScreen: boolean;
  density: RowDensity;
  darkMode: boolean;
  filters: GanttFilters;
  toggles: GanttToggles;
  allTags: string[];
  onSelectProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => Promise<void>;
  onOpenImport: () => void;
  onOpenTeamRoster: () => void;
  onOpenExport: () => void;
  onConnectDriveSync: () => void;
  onSignOutDrive: () => void;
  onSyncActiveProject: () => Promise<void>;
  onSyncAllPending: () => Promise<void>;
  onRefreshDriveList: () => Promise<void>;
  onLoadDriveFile: (file: DriveFileMetadata) => Promise<void>;
  onZoomChange: (zoom: ZoomLevel) => void;
  onToggleFitToScreen: () => void;
  onDensityChange: (density: RowDensity) => void;
  onToggleDarkMode: () => void;
  onFiltersChange: (filters: GanttFilters) => void;
  onTogglesChange: (toggles: GanttToggles) => void;
  onExpandAllGroups: () => void;
  onCollapseAllGroups: () => void;
}

const ZOOM_OPTIONS: Array<{ value: ZoomLevel; label: string }> = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "quarter", label: "Quarter" },
];

export function Toolbar({
  project,
  projects,
  activeRecord,
  unmatchedAvatarCount,
  driveState,
  zoom,
  fitToScreen,
  density,
  darkMode,
  filters,
  toggles,
  allTags,
  onSelectProject,
  onDeleteProject,
  onOpenImport,
  onOpenTeamRoster,
  onOpenExport,
  onConnectDriveSync,
  onSignOutDrive,
  onSyncActiveProject,
  onSyncAllPending,
  onRefreshDriveList,
  onLoadDriveFile,
  onZoomChange,
  onToggleFitToScreen,
  onDensityChange,
  onToggleDarkMode,
  onFiltersChange,
  onTogglesChange,
  onExpandAllGroups,
  onCollapseAllGroups,
}: ToolbarProps) {
  const [openMenu, setOpenMenu] = useState<"filters" | "view" | null>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) {
      return;
    }
    const handleClickOutside = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenu(null);
      }
    };
    window.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenu]);

  const activeFilterCount =
    filters.assigneeIds.length + filters.groupIds.length + filters.tags.length;

  const toggleFilterItem = (
    key: "assigneeIds" | "groupIds" | "tags",
    value: string,
  ) => {
    const current = filters[key];
    const next = current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value];
    onFiltersChange({ ...filters, [key]: next });
  };

  const toggleSetting = (key: keyof GanttToggles) => {
    onTogglesChange({ ...toggles, [key]: !toggles[key] });
  };

  const bgBar = darkMode
    ? "bg-slate-900 border-slate-800 text-slate-100"
    : "bg-white border-slate-200 text-slate-900";
  const btnBase = darkMode
    ? "border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50";
  const popoverBg = darkMode
    ? "bg-slate-900 border-slate-700 text-slate-100 shadow-black/60"
    : "bg-white border-slate-200 text-slate-900 shadow-slate-900/15";
  const mutedText = darkMode ? "text-slate-400" : "text-slate-500";

  return (
    <header
      className={`no-print relative z-30 flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5 ${bgBar}`}
    >
      {/* Left: Brand & Project Switcher */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          {isEmbeddedDataUrl(project.project.logo) ? (
            <img
              src={project.project.logo!}
              alt={`${project.project.title} logo`}
              className="h-8 w-8 shrink-0 rounded-lg object-cover shadow-sm"
            />
          ) : (
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
              <svg viewBox="0 0 20 20" className="h-4.5 w-4.5" fill="currentColor">
                <rect x="2" y="4" width="9" height="3" rx="1.2" />
                <rect x="6" y="9" width="12" height="3" rx="1.2" opacity="0.85" />
                <rect x="4" y="14" width="8" height="3" rx="1.2" opacity="0.7" />
              </svg>
            </div>
          )}
          <span className="text-sm font-bold tracking-tight">TopGantt</span>
          <span
            aria-hidden="true"
            className={`h-5 w-px ${darkMode ? "bg-slate-800" : "bg-slate-200"}`}
          />
        </div>
        <ProjectSwitcher
          projects={projects}
          activeRecord={activeRecord}
          activeProject={project}
          darkMode={darkMode}
          onSelectProject={onSelectProject}
          onDeleteProject={onDeleteProject}
        />
      </div>

      {/* Center: Zoom Segmented Control + Fit to Screen */}
      <div className="flex items-center gap-2">
        <div
          role="group"
          aria-label="Timeline zoom level"
          className={`inline-flex rounded-lg border p-0.5 ${
            darkMode
              ? "border-slate-800 bg-slate-950"
              : "border-slate-200 bg-slate-100"
          }`}
        >
          {ZOOM_OPTIONS.map((opt) => {
            const active = !fitToScreen && zoom === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => onZoomChange(opt.value)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? darkMode
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "bg-white text-slate-900 shadow-sm"
                    : darkMode
                      ? "text-slate-400 hover:text-slate-200"
                      : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onToggleFitToScreen}
          aria-pressed={fitToScreen}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
            fitToScreen
              ? "border-indigo-500 bg-indigo-600 text-white shadow-sm"
              : btnBase
          }`}
          title="Scale entire project to fit inside the viewport"
        >
          <svg
            viewBox="0 0 16 16"
            className="h-3.5 w-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <path d="M2.5 5.5V2.5h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3" />
          </svg>
          <span>Fit</span>
        </button>
      </div>

      {/* Right: Search, Filters, View Options & Future Phase Placeholders */}
      <div ref={menuContainerRef} className="flex items-center gap-2 relative">
        {/* Instant Search */}
        <div className="relative">
          <svg
            viewBox="0 0 16 16"
            className={`pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${mutedText}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <circle cx="7" cy="7" r="4.5" />
            <path d="M10.5 10.5L14 14" strokeLinecap="round" />
          </svg>
          <input
            type="search"
            value={filters.searchQuery}
            onChange={(e) =>
              onFiltersChange({ ...filters, searchQuery: e.target.value })
            }
            placeholder="Search tasks..."
            aria-label="Search tasks"
            className={`w-36 sm:w-44 rounded-lg border py-1.5 pl-8 pr-2.5 text-xs outline-none transition-colors ${
              darkMode
                ? "border-slate-700 bg-slate-800 text-slate-100 placeholder:text-slate-500 focus:border-indigo-500"
                : "border-slate-200 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white"
            }`}
          />
        </div>

        {/* Filter Popover Trigger */}
        <div className="relative">
          <button
            type="button"
            onClick={() =>
              setOpenMenu((prev) => (prev === "filters" ? null : "filters"))
            }
            aria-expanded={openMenu === "filters"}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              activeFilterCount > 0
                ? "border-indigo-500/60 bg-indigo-500/10 text-indigo-500"
                : btnBase
            }`}
          >
            <svg
              viewBox="0 0 16 16"
              className="h-3.5 w-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path
                d="M2 3.5h12l-4.5 5v4l-3 1.5V8.5L2 3.5Z"
                strokeLinejoin="round"
              />
            </svg>
            <span>Filter</span>
            {activeFilterCount > 0 && (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-indigo-600 px-1 text-[10px] font-bold text-white">
                {activeFilterCount}
              </span>
            )}
          </button>

          {openMenu === "filters" && (
            <div
              className={`absolute right-0 mt-2 w-72 rounded-xl border p-3.5 shadow-xl z-50 max-h-[75vh] overflow-y-auto ${popoverBg}`}
            >
              <div className="flex items-center justify-between mb-2.5">
                <span className="text-xs font-semibold">Filter Schedule</span>
                {(activeFilterCount > 0 || filters.searchQuery.length > 0) && (
                  <button
                    type="button"
                    onClick={() =>
                      onFiltersChange({
                        assigneeIds: [],
                        groupIds: [],
                        tags: [],
                        searchQuery: "",
                      })
                    }
                    className="text-[11px] font-medium text-indigo-500 hover:underline cursor-pointer"
                  >
                    Clear all
                  </button>
                )}
              </div>

              {/* Groups */}
              <div className="mb-3">
                <div className={`text-[11px] font-semibold mb-1.5 ${mutedText}`}>
                  Groups
                </div>
                <div className="space-y-1">
                  {project.groups.map((group) => (
                    <label
                      key={group.id}
                      className="flex items-center gap-2 text-xs cursor-pointer py-0.5"
                    >
                      <input
                        type="checkbox"
                        checked={filters.groupIds.includes(group.id)}
                        onChange={() => toggleFilterItem("groupIds", group.id)}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: group.color ?? "#4F46E5" }}
                      />
                      <span className="truncate">{group.name}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Assignees */}
              {(project.members?.length ?? 0) > 0 && (
                <div className="mb-3">
                  <div
                    className={`text-[11px] font-semibold mb-1.5 ${mutedText}`}
                  >
                    Assignees
                  </div>
                  <div className="space-y-1">
                    {project.members!.map((member) => (
                      <label
                        key={member.id}
                        className="flex items-center gap-2 text-xs cursor-pointer py-0.5"
                      >
                        <input
                          type="checkbox"
                          checked={filters.assigneeIds.includes(member.id)}
                          onChange={() =>
                            toggleFilterItem("assigneeIds", member.id)
                          }
                          className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <span className="truncate">{member.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* Tags */}
              {allTags.length > 0 && (
                <div>
                  <div
                    className={`text-[11px] font-semibold mb-1.5 ${mutedText}`}
                  >
                    Tags
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {allTags.map((tag) => {
                      const selected = filters.tags.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => toggleFilterItem("tags", tag)}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-medium border transition-colors cursor-pointer ${
                            selected
                              ? "border-indigo-500 bg-indigo-600 text-white"
                              : btnBase
                          }`}
                        >
                          #{tag}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* View Options Popover Trigger */}
        <div className="relative">
          <button
            type="button"
            onClick={() =>
              setOpenMenu((prev) => (prev === "view" ? null : "view"))
            }
            aria-expanded={openMenu === "view"}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${btnBase}`}
          >
            <svg
              viewBox="0 0 16 16"
              className="h-3.5 w-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path d="M2 4.5h12M2 8h12M2 11.5h12" strokeLinecap="round" />
              <circle cx="5.5" cy="4.5" r="1.2" fill="currentColor" />
              <circle cx="10.5" cy="8" r="1.2" fill="currentColor" />
              <circle cx="6.5" cy="11.5" r="1.2" fill="currentColor" />
            </svg>
            <span>View</span>
          </button>

          {openMenu === "view" && (
            <div
              className={`absolute right-0 mt-2 w-64 rounded-xl border p-3.5 shadow-xl z-50 ${popoverBg}`}
            >
              <div className="text-xs font-semibold mb-2.5">Display Options</div>

              <div className="space-y-1.5 mb-3">
                {(
                  [
                    ["showAvatars", "Show Avatars"],
                    ["showProgress", "Show Progress %"],
                    ["showDependencies", "Show Dependencies"],
                    ["showGroupRollups", "Show Group Rollups"],
                    ["showWeekends", "Show Weekends"],
                    ["showTodayLine", "Show Today Line"],
                  ] as Array<[keyof GanttToggles, string]>
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center justify-between text-xs cursor-pointer py-0.5"
                  >
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={toggles[key]}
                      onChange={() => toggleSetting(key)}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                  </label>
                ))}
              </div>

              <div className="pt-2.5 border-t border-slate-200/70 dark:border-slate-800 mb-3">
                <div className={`text-[11px] font-semibold mb-1.5 ${mutedText}`}>
                  Row Density
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(["compact", "comfortable"] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => onDensityChange(d)}
                      className={`rounded-lg border px-2 py-1 text-xs font-medium capitalize cursor-pointer ${
                        density === d
                          ? "border-indigo-500 bg-indigo-600 text-white"
                          : btnBase
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2.5 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={onToggleDarkMode}
                  className={`flex-1 rounded-lg border px-2 py-1 text-xs font-medium cursor-pointer ${btnBase}`}
                >
                  {darkMode ? "Light Mode" : "Dark Mode"}
                </button>
                <button
                  type="button"
                  onClick={onExpandAllGroups}
                  className={`rounded-lg border px-2 py-1 text-xs font-medium cursor-pointer ${btnBase}`}
                  title="Expand all groups"
                >
                  Expand
                </button>
                <button
                  type="button"
                  onClick={onCollapseAllGroups}
                  className={`rounded-lg border px-2 py-1 text-xs font-medium cursor-pointer ${btnBase}`}
                  title="Collapse all groups"
                >
                  Collapse
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Light / Dark Quick Toggle */}
        <button
          type="button"
          onClick={onToggleDarkMode}
          aria-label={darkMode ? "Switch to Light mode" : "Switch to Dark mode"}
          title={darkMode ? "Switch to Light mode" : "Switch to Dark mode"}
          className={`inline-flex h-7.5 w-7.5 items-center justify-center rounded-lg border transition-colors cursor-pointer ${btnBase}`}
        >
          {darkMode ? (
            <svg
              viewBox="0 0 16 16"
              className="h-3.5 w-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <circle cx="8" cy="8" r="3" />
              <path
                d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"
                strokeLinecap="round"
              />
            </svg>
          ) : (
            <svg
              viewBox="0 0 16 16"
              className="h-3.5 w-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path
                d="M13.2 9.8A5.5 5.5 0 0 1 6.2 2.8a5.5 5.5 0 1 0 7 7Z"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </button>

        {/* Phase 3 Actions & Phases 4–5 Placeholders */}
        <div
          className={`flex items-center gap-1.5 pl-1.5 border-l ${
            darkMode ? "border-slate-800" : "border-slate-200"
          }`}
        >
          <button
            type="button"
            onClick={onOpenTeamRoster}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${btnBase}`}
            title="Manage team member avatars"
          >
            <span>Team Roster</span>
            {unmatchedAvatarCount > 0 && (
              <span
                title={`${unmatchedAvatarCount} member(s) without embedded avatar`}
                className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white"
              >
                {unmatchedAvatarCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenImport}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${btnBase}`}
            title="Import TopGantt JSON and profile images"
          >
            <span>Import</span>
          </button>

          <DriveMenu
            darkMode={darkMode}
            isConfigured={driveState.isConfigured}
            isSignedIn={driveState.isSignedIn}
            authExpired={driveState.authExpired}
            isBusy={driveState.isBusy}
            folderName={driveState.folderName}
            driveFiles={driveState.driveFiles}
            activeRecord={activeRecord}
            pendingCount={
              projects.filter((p) => p.syncStatus === "pending").length
            }
            statusMessage={driveState.statusMessage}
            errorMessage={driveState.errorMessage}
            onConnectSync={onConnectDriveSync}
            onSignOut={onSignOutDrive}
            onSyncActiveProject={onSyncActiveProject}
            onSyncAllPending={onSyncAllPending}
            onRefreshList={onRefreshDriveList}
            onLoadDriveFile={onLoadDriveFile}
          />

          <button
            type="button"
            onClick={onOpenExport}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 transition-colors cursor-pointer"
            title="Export SVG, PNG, Multi-Page PDF, Print, or JSON"
          >
            <span>Export</span>
          </button>
        </div>
      </div>
    </header>
  );
}
