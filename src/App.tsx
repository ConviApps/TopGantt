import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import sampleProjectRaw from "../fixtures/sample-project.json";
import { ConflictModal } from "./components/ConflictModal.tsx";
import { ExportModal } from "./components/ExportModal.tsx";
import { GanttViewer } from "./components/GanttViewer.tsx";
import { ImportDrawer } from "./components/ImportDrawer.tsx";
import { TeamRosterDrawer } from "./components/TeamRosterDrawer.tsx";
import { Toolbar } from "./components/Toolbar.tsx";
import {
  calculateGanttLayout,
  type GanttFilters,
  type GanttToggles,
  type RowDensity,
} from "./engine/layout.ts";
import type { TopGanttProject, ZoomLevel } from "./engine/types.ts";
import { validateProject } from "./engine/validator.ts";
import { countUnmatchedAvatars } from "./services/avatarPipeline.ts";
import {
  DriveAuthExpiredError,
  DriveNotFoundError,
  createDriveProject,
  downloadDriveProject,
  findOrCreateAppFolder,
  isDriveConfigured,
  listDriveProjects,
  preloadGoogleIdentityServices,
  requestDriveAccessTokenSync,
  revokeDriveToken,
  setDriveAuthCallbacks,
  updateDriveProject,
  type DriveFileMetadata,
  type DriveFolderInfo,
} from "./services/googleDrive.ts";
import {
  downloadProjectJson,
  loadUiPrefs,
  localDb,
  saveUiPrefs,
  type StoredProjectRecord,
} from "./services/localDb.ts";
import { decodeProjectFromUrlHash } from "./services/shareUrl.ts";

function getInitialToggles(project: TopGanttProject): GanttToggles {
  return {
    showAvatars: project.settings?.showAvatars ?? true,
    showProgress: project.settings?.showProgress ?? true,
    showDependencies: project.settings?.showDependencies ?? true,
    showGroupRollups: project.settings?.showGroupRollups ?? true,
    showWeekends: project.settings?.showWeekends ?? true,
    showTodayLine: project.settings?.showTodayLine ?? true,
  };
}

function getInitialCollapsed(project: TopGanttProject): Set<string> {
  return new Set(
    project.groups.filter((g) => g.collapsed).map((g) => g.id),
  );
}

function formatConflictSuffix(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `-conflict-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
    now.getDate(),
  )}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

export function App() {
  const fallbackSample = useMemo(() => {
    const res = validateProject(sampleProjectRaw);
    return res.valid && res.data ? res.data : null;
  }, []);

  const initialPrefs = useMemo(() => loadUiPrefs(), []);

  const [isReady, setIsReady] = useState(false);
  const [isPrivateFallback, setIsPrivateFallback] = useState(false);
  const [privateBannerDismissed, setPrivateBannerDismissed] = useState(false);
  const [backupReminderDismissed, setBackupReminderDismissed] = useState(false);
  const [urlImportBanner, setUrlImportBanner] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const [projects, setProjects] = useState<StoredProjectRecord[]>([]);
  const [activeProject, setActiveProject] = useState<TopGanttProject | null>(
    fallbackSample,
  );
  const [activeRecordId, setActiveRecordId] = useState<string | null>(
    fallbackSample?.project.id ?? null,
  );

  const [importOpen, setImportOpen] = useState(false);
  const [rosterOpen, setRosterOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  // Google Drive state (token kept strictly in memory)
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);
  const [driveAuthExpired, setDriveAuthExpired] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveFolder, setDriveFolder] = useState<DriveFolderInfo | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveFileMetadata[]>([]);
  const [driveStatusMsg, setDriveStatusMsg] = useState<string | null>(null);
  const [driveErrorMsg, setDriveErrorMsg] = useState<string | null>(null);
  const [conflictState, setConflictState] = useState<{
    localRecord: StoredProjectRecord;
    remoteFile: DriveFileMetadata;
  } | null>(null);

  const driveTokenRef = useRef<string | null>(null);
  driveTokenRef.current = driveAccessToken;

  const [zoom, setZoom] = useState<ZoomLevel>(
    fallbackSample?.project.defaultZoom ?? "week",
  );
  const [fitToScreen, setFitToScreen] = useState(false);
  const [viewportWidth, setViewportWidth] = useState<number>(960);
  const [density, setDensity] = useState<RowDensity>(
    initialPrefs.density ?? "comfortable",
  );
  const [darkMode, setDarkMode] = useState<boolean>(
    initialPrefs.darkMode ?? false,
  );
  const [leftPaneWidth, setLeftPaneWidth] = useState<number>(
    initialPrefs.leftPaneWidth ?? 300,
  );
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(() =>
    fallbackSample ? getInitialCollapsed(fallbackSample) : new Set(),
  );
  const [filters, setFilters] = useState<GanttFilters>({
    assigneeIds: [],
    groupIds: [],
    tags: [],
    searchQuery: "",
  });
  const [toggles, setToggles] = useState<GanttToggles>(() =>
    fallbackSample
      ? getInitialToggles(fallbackSample)
      : {
          showAvatars: true,
          showProgress: true,
          showDependencies: true,
          showGroupRollups: true,
          showWeekends: true,
          showTodayLine: true,
        },
  );

  const activateProjectState = useCallback(
    (proj: TopGanttProject, resetView: boolean) => {
      setActiveProject(proj);
      setActiveRecordId(proj.project.id);
      saveUiPrefs({ lastOpenedProjectId: proj.project.id });

      if (resetView) {
        setZoom(proj.project.defaultZoom ?? "week");
        setFitToScreen(false);
        setCollapsedGroupIds(getInitialCollapsed(proj));
        setFilters({
          assigneeIds: [],
          groupIds: [],
          tags: [],
          searchQuery: "",
        });
        setToggles(getInitialToggles(proj));
      }
    },
    [],
  );

  const handleDriveError = useCallback((err: unknown) => {
    if (err instanceof DriveAuthExpiredError) {
      setDriveAccessToken(null);
      setDriveAuthExpired(true);
      setDriveStatusMsg(null);
      setDriveErrorMsg(err.message);
      return;
    }
    setDriveStatusMsg(null);
    setDriveErrorMsg(
      err instanceof Error ? err.message : "Google Drive request failed.",
    );
  }, []);

  const refreshDriveWorkspace = useCallback(
    async (token: string, forceFolderRefresh = false) => {
      setDriveBusy(true);
      setDriveErrorMsg(null);
      try {
        let folder = await findOrCreateAppFolder(token, {
          forceRefresh: forceFolderRefresh,
        });
        setDriveFolder(folder);
        try {
          const files = await listDriveProjects(folder.id, token);
          setDriveFiles(files);
        } catch (err) {
          if (err instanceof DriveNotFoundError && !forceFolderRefresh) {
            folder = await findOrCreateAppFolder(token, { forceRefresh: true });
            setDriveFolder(folder);
            const files = await listDriveProjects(folder.id, token);
            setDriveFiles(files);
          } else {
            throw err;
          }
        }
      } catch (err) {
        handleDriveError(err);
      } finally {
        setDriveBusy(false);
      }
    },
    [handleDriveError],
  );

  // Preload GIS script silently so OAuth click handlers can call requestAccessToken synchronously
  useEffect(() => {
    if (!isDriveConfigured) {
      return;
    }

    setDriveAuthCallbacks({
      onToken: (token) => {
        setDriveAccessToken(token);
        setDriveAuthExpired(false);
        setDriveErrorMsg(null);
        setDriveStatusMsg("Connected to Google Drive.");
        void refreshDriveWorkspace(token);
      },
      onError: (msg) => {
        setDriveErrorMsg(msg);
      },
    });

    void preloadGoogleIdentityServices();
  }, [refreshDriveWorkspace]);

  // Boot IndexedDB, seed sample project on first run, and subscribe to multi-tab sync
  useEffect(() => {
    let cancelled = false;

    async function boot() {
      const initResult = await localDb.init();
      if (cancelled) {
        return;
      }
      setIsPrivateFallback(initResult.isPrivateFallback);

      let stored = await localDb.listProjects();
      if (stored.length === 0 && fallbackSample) {
        const seeded = await localDb.saveProject(fallbackSample, {
          syncStatus: "local",
        });
        stored = [seeded];
      }

      if (cancelled) {
        return;
      }

      // Check URL #data=... / #json=... auto-import payload (for AI agents & share links)
      const hashResult =
        typeof window !== "undefined"
          ? await decodeProjectFromUrlHash(window.location.hash)
          : { found: false, valid: false, errors: [], warnings: [] };

      if (cancelled) {
        return;
      }

      if (hashResult.found) {
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${window.location.search}`,
        );
        if (hashResult.valid && hashResult.project) {
          await localDb.saveProject(hashResult.project);
          stored = await localDb.listProjects();
          setProjects(stored);
          activateProjectState(hashResult.project, true);
          setUrlImportBanner({
            kind: "success",
            message: `Loaded "${hashResult.project.project.title}" from URL link and saved locally.`,
          });
          setIsReady(true);
          return;
        } else {
          const firstErr = hashResult.errors[0];
          setUrlImportBanner({
            kind: "error",
            message: firstErr
              ? `Invalid project in URL link (${firstErr.path}: ${firstErr.message})`
              : "Invalid project payload in URL link.",
          });
        }
      }

      setProjects(stored);

      const prefs = loadUiPrefs();
      const targetRecord =
        stored.find((r) => r.id === prefs.lastOpenedProjectId) ?? stored[0];
      if (targetRecord) {
        activateProjectState(targetRecord.data, true);
      }
      setIsReady(true);
    }

    void boot();

    const handleHashChange = () => {
      void (async () => {
        const res = await decodeProjectFromUrlHash(window.location.hash);
        if (!res.found) {
          return;
        }
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${window.location.search}`,
        );
        if (res.valid && res.project) {
          await localDb.saveProject(res.project);
          setProjects(await localDb.listProjects());
          activateProjectState(res.project, true);
          setUrlImportBanner({
            kind: "success",
            message: `Loaded "${res.project.project.title}" from URL link and saved locally.`,
          });
        } else {
          const firstErr = res.errors[0];
          setUrlImportBanner({
            kind: "error",
            message: firstErr
              ? `Invalid project in URL link (${firstErr.path}: ${firstErr.message})`
              : "Invalid project payload in URL link.",
          });
        }
      })();
    };
    window.addEventListener("hashchange", handleHashChange);

    const unsubscribe = localDb.subscribeToSyncEvents((event) => {
      void (async () => {
        const latestList = await localDb.listProjects();
        setProjects(latestList);
        setActiveRecordId((currentId) => {
          if (event.projectId === currentId) {
            if (event.type === "PROJECT_DELETED") {
              const fallback = latestList[0];
              if (fallback) {
                activateProjectState(fallback.data, true);
                return fallback.id;
              }
            } else {
              const updated = latestList.find((r) => r.id === currentId);
              if (updated) {
                setActiveProject(updated.data);
              }
            }
          }
          return currentId;
        });
      })();
    });

    return () => {
      cancelled = true;
      window.removeEventListener("hashchange", handleHashChange);
      unsubscribe();
    };
  }, [activateProjectState, fallbackSample]);

  const activeRecord = useMemo(
    () => projects.find((r) => r.id === activeRecordId) ?? null,
    [projects, activeRecordId],
  );

  const allTags = useMemo(() => {
    if (!activeProject) {
      return [];
    }
    const set = new Set<string>();
    for (const task of activeProject.tasks) {
      for (const tag of task.tags ?? []) {
        set.add(tag);
      }
    }
    return Array.from(set).sort();
  }, [activeProject]);

  const unmatchedAvatarCount = useMemo(
    () => (activeProject ? countUnmatchedAvatars(activeProject) : 0),
    [activeProject],
  );

  const layout = useMemo(() => {
    if (!activeProject) {
      return null;
    }
    return calculateGanttLayout(activeProject, {
      zoom,
      fitToScreen,
      viewportWidth,
      density,
      collapsedGroupIds,
      filters,
      toggles,
    });
  }, [
    activeProject,
    zoom,
    fitToScreen,
    viewportWidth,
    density,
    collapsedGroupIds,
    filters,
    toggles,
  ]);

  const handleProjectImported = useCallback(
    async (imported: TopGanttProject) => {
      await localDb.saveProject(imported);
      const updatedList = await localDb.listProjects();
      setProjects(updatedList);
      activateProjectState(imported, true);
    },
    [activateProjectState],
  );

  const handleProjectUpdated = useCallback(
    async (updated: TopGanttProject) => {
      await localDb.saveProject(updated);
      const updatedList = await localDb.listProjects();
      setProjects(updatedList);
      activateProjectState(updated, false);
    },
    [activateProjectState],
  );

  const handleSelectProject = useCallback(
    (projectId: string) => {
      const target = projects.find((r) => r.id === projectId);
      if (target) {
        activateProjectState(target.data, true);
      }
    },
    [projects, activateProjectState],
  );

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      await localDb.deleteProject(projectId);
      let remaining = await localDb.listProjects();
      if (remaining.length === 0 && fallbackSample) {
        const seeded = await localDb.saveProject(fallbackSample, {
          syncStatus: "local",
        });
        remaining = [seeded];
      }
      setProjects(remaining);
      if (projectId === activeRecordId && remaining[0]) {
        activateProjectState(remaining[0].data, true);
      }
    },
    [activeRecordId, activateProjectState, fallbackSample],
  );

  // Synchronous click handler for Safari/iOS popup blocker compliance
  const handleConnectDriveSync = useCallback(() => {
    setDriveErrorMsg(null);
    const triggered = requestDriveAccessTokenSync();
    if (!triggered) {
      setDriveErrorMsg(
        "Google Sign-In script is still loading. Check your network connection and click again.",
      );
    }
  }, []);

  const handleSignOutDrive = useCallback(() => {
    revokeDriveToken(driveTokenRef.current);
    setDriveAccessToken(null);
    setDriveAuthExpired(false);
    setDriveFolder(null);
    setDriveFiles([]);
    setDriveStatusMsg(null);
    setDriveErrorMsg(null);
  }, []);

  const handleSyncActiveProject = useCallback(async () => {
    const token = driveTokenRef.current;
    if (!token || !activeRecord) {
      return;
    }

    setDriveBusy(true);
    setDriveErrorMsg(null);
    setDriveStatusMsg("Syncing with Google Drive...");

    try {
      const folder =
        driveFolder ?? (await findOrCreateAppFolder(token));
      setDriveFolder(folder);

      if (!activeRecord.driveFileId) {
        let created: DriveFileMetadata;
        try {
          created = await createDriveProject(
            folder.id,
            activeRecord.data,
            token,
          );
        } catch (err) {
          if (err instanceof DriveNotFoundError) {
            const refreshed = await findOrCreateAppFolder(token, {
              forceRefresh: true,
            });
            setDriveFolder(refreshed);
            created = await createDriveProject(
              refreshed.id,
              activeRecord.data,
              token,
            );
          } else {
            throw err;
          }
        }

        await localDb.saveProject(activeRecord.data, {
          syncStatus: "synced",
          driveFileId: created.id,
          driveModifiedTime: created.modifiedTime,
          driveMd5Checksum: created.md5Checksum ?? null,
        });
        const updatedList = await localDb.listProjects();
        setProjects(updatedList);
        const files = await listDriveProjects(folder.id, token);
        setDriveFiles(files);
        setDriveStatusMsg(`Saved "${created.name}" to My Drive/TopGantt.`);
        return;
      }

      const updateRes = await updateDriveProject(
        activeRecord.driveFileId,
        activeRecord.data,
        token,
        {
          driveModifiedTime: activeRecord.driveModifiedTime,
          driveMd5Checksum: activeRecord.driveMd5Checksum,
        },
      );

      if (updateRes.status === "conflict") {
        await localDb.saveProject(activeRecord.data, {
          syncStatus: "conflict",
        });
        const updatedList = await localDb.listProjects();
        setProjects(updatedList);
        const latestLocal =
          updatedList.find((r) => r.id === activeRecord.id) ?? activeRecord;
        setConflictState({
          localRecord: latestLocal,
          remoteFile: updateRes.remoteFile,
        });
        setDriveStatusMsg(null);
        return;
      }

      await localDb.saveProject(activeRecord.data, {
        syncStatus: "synced",
        driveFileId: updateRes.file.id,
        driveModifiedTime: updateRes.file.modifiedTime,
        driveMd5Checksum: updateRes.file.md5Checksum ?? null,
      });
      const updatedList = await localDb.listProjects();
      setProjects(updatedList);
      const files = await listDriveProjects(folder.id, token);
      setDriveFiles(files);
      setDriveStatusMsg(`Synced "${updateRes.file.name}".`);
    } catch (err) {
      handleDriveError(err);
    } finally {
      setDriveBusy(false);
    }
  }, [activeRecord, driveFolder, handleDriveError]);

  const handleLoadDriveFile = useCallback(
    async (file: DriveFileMetadata) => {
      const token = driveTokenRef.current;
      if (!token) {
        return;
      }
      setDriveBusy(true);
      setDriveErrorMsg(null);
      setDriveStatusMsg(`Loading "${file.name}"...`);

      try {
        const { project: downloaded } = await downloadDriveProject(
          file.id,
          token,
        );
        await localDb.saveProject(downloaded, {
          syncStatus: "synced",
          driveFileId: file.id,
          driveModifiedTime: file.modifiedTime,
          driveMd5Checksum: file.md5Checksum ?? null,
        });
        const updatedList = await localDb.listProjects();
        setProjects(updatedList);
        activateProjectState(downloaded, true);
        setDriveStatusMsg(`Loaded "${file.name}" from Drive.`);
      } catch (err) {
        handleDriveError(err);
      } finally {
        setDriveBusy(false);
      }
    },
    [activateProjectState, handleDriveError],
  );

  const handleOverwriteCloud = useCallback(async () => {
    const token = driveTokenRef.current;
    if (!token || !conflictState) {
      return;
    }
    setDriveBusy(true);
    setDriveErrorMsg(null);
    try {
      const res = await updateDriveProject(
        conflictState.remoteFile.id,
        conflictState.localRecord.data,
        token,
        undefined,
        { force: true },
      );
      if (res.status === "updated") {
        await localDb.saveProject(conflictState.localRecord.data, {
          syncStatus: "synced",
          driveFileId: res.file.id,
          driveModifiedTime: res.file.modifiedTime,
          driveMd5Checksum: res.file.md5Checksum ?? null,
        });
        const updatedList = await localDb.listProjects();
        setProjects(updatedList);
        if (driveFolder) {
          setDriveFiles(await listDriveProjects(driveFolder.id, token));
        }
        setDriveStatusMsg(`Overwrote "${res.file.name}" in Drive.`);
      }
      setConflictState(null);
    } catch (err) {
      handleDriveError(err);
    } finally {
      setDriveBusy(false);
    }
  }, [conflictState, driveFolder, handleDriveError]);

  const handlePullCloud = useCallback(async () => {
    const token = driveTokenRef.current;
    if (!token || !conflictState) {
      return;
    }
    setDriveBusy(true);
    setDriveErrorMsg(null);
    try {
      const { project: remoteProj } = await downloadDriveProject(
        conflictState.remoteFile.id,
        token,
      );
      await localDb.saveProject(remoteProj, {
        syncStatus: "synced",
        driveFileId: conflictState.remoteFile.id,
        driveModifiedTime: conflictState.remoteFile.modifiedTime,
        driveMd5Checksum: conflictState.remoteFile.md5Checksum ?? null,
      });
      const updatedList = await localDb.listProjects();
      setProjects(updatedList);
      activateProjectState(remoteProj, true);
      setDriveStatusMsg(
        `Pulled cloud version "${conflictState.remoteFile.name}".`,
      );
      setConflictState(null);
    } catch (err) {
      handleDriveError(err);
    } finally {
      setDriveBusy(false);
    }
  }, [activateProjectState, conflictState, handleDriveError]);

  const handleSaveConflictCopy = useCallback(async () => {
    const token = driveTokenRef.current;
    if (!token || !conflictState) {
      return;
    }
    setDriveBusy(true);
    setDriveErrorMsg(null);
    try {
      const folder = driveFolder ?? (await findOrCreateAppFolder(token));
      setDriveFolder(folder);
      const created = await createDriveProject(
        folder.id,
        conflictState.localRecord.data,
        token,
        { filenameSuffix: formatConflictSuffix() },
      );
      await localDb.saveProject(conflictState.localRecord.data, {
        syncStatus: "synced",
        driveFileId: created.id,
        driveModifiedTime: created.modifiedTime,
        driveMd5Checksum: created.md5Checksum ?? null,
      });
      const updatedList = await localDb.listProjects();
      setProjects(updatedList);
      setDriveFiles(await listDriveProjects(folder.id, token));
      setDriveStatusMsg(`Saved conflict copy "${created.name}" to Drive.`);
      setConflictState(null);
    } catch (err) {
      handleDriveError(err);
    } finally {
      setDriveBusy(false);
    }
  }, [conflictState, driveFolder, handleDriveError]);

  if (!activeProject || !layout) {
    return (
      <main className="min-h-screen bg-slate-50 p-6 text-slate-900">
        <div className="mx-auto max-w-xl rounded-xl border border-rose-200 bg-white p-6 shadow-sm">
          <h1 className="text-lg font-semibold text-rose-700">
            Unable to initialize TopGantt
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            No valid project could be loaded. Try importing a valid TopGantt
            JSON file.
          </p>
        </div>
      </main>
    );
  }

  const handleToggleGroupCollapse = (groupId: string) => {
    setCollapsedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  };

  const handleZoomChange = (nextZoom: ZoomLevel) => {
    setFitToScreen(false);
    setZoom(nextZoom);
  };

  const handleDensityChange = (nextDensity: RowDensity) => {
    setDensity(nextDensity);
    saveUiPrefs({ density: nextDensity });
  };

  const handleToggleDarkMode = () => {
    setDarkMode((prev) => {
      const next = !prev;
      saveUiPrefs({ darkMode: next });
      return next;
    });
  };

  const handleLeftPaneWidthChange = (nextWidth: number) => {
    setLeftPaneWidth(nextWidth);
    saveUiPrefs({ leftPaneWidth: nextWidth });
  };

  return (
    <div
      className={`print-root h-screen w-screen flex flex-col overflow-hidden ${
        darkMode ? "dark bg-slate-950 text-slate-100" : "bg-white text-slate-900"
      }`}
    >
      <Toolbar
        project={activeProject}
        projects={projects}
        activeRecord={activeRecord}
        unmatchedAvatarCount={unmatchedAvatarCount}
        driveState={{
          isConfigured: isDriveConfigured,
          isSignedIn: Boolean(driveAccessToken),
          authExpired: driveAuthExpired,
          isBusy: driveBusy,
          folderName: driveFolder?.name ?? null,
          driveFiles,
          statusMessage: driveStatusMsg,
          errorMessage: driveErrorMsg,
        }}
        zoom={zoom}
        fitToScreen={fitToScreen}
        density={density}
        darkMode={darkMode}
        filters={filters}
        toggles={toggles}
        allTags={allTags}
        onSelectProject={handleSelectProject}
        onDeleteProject={handleDeleteProject}
        onOpenImport={() => setImportOpen(true)}
        onOpenTeamRoster={() => setRosterOpen(true)}
        onOpenExport={() => setExportOpen(true)}
        onConnectDriveSync={handleConnectDriveSync}
        onSignOutDrive={handleSignOutDrive}
        onSyncActiveProject={handleSyncActiveProject}
        onRefreshDriveList={async () => {
          if (driveTokenRef.current) {
            await refreshDriveWorkspace(driveTokenRef.current);
          }
        }}
        onLoadDriveFile={handleLoadDriveFile}
        onZoomChange={handleZoomChange}
        onToggleFitToScreen={() => setFitToScreen((prev) => !prev)}
        onDensityChange={handleDensityChange}
        onToggleDarkMode={handleToggleDarkMode}
        onFiltersChange={setFilters}
        onTogglesChange={setToggles}
        onExpandAllGroups={() => setCollapsedGroupIds(new Set())}
        onCollapseAllGroups={() =>
          setCollapsedGroupIds(new Set(activeProject.groups.map((g) => g.id)))
        }
      />

      {/* URL Hash Auto-Import Notification */}
      {urlImportBanner && (
        <div
          role={urlImportBanner.kind === "error" ? "alert" : "status"}
          className={`no-print flex items-center justify-between gap-3 border-b px-4 py-2 text-xs ${
            urlImportBanner.kind === "error"
              ? darkMode
                ? "border-rose-500/30 bg-rose-500/15 text-rose-200"
                : "border-rose-200 bg-rose-50 text-rose-900"
              : darkMode
                ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-200"
                : "border-emerald-200 bg-emerald-50 text-emerald-900"
          }`}
        >
          <span>{urlImportBanner.message}</span>
          <button
            type="button"
            onClick={() => setUrlImportBanner(null)}
            className="rounded px-1.5 py-0.5 hover:bg-black/10 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Non-Blocking Google Drive Session Expiration Prompt */}
      {driveAuthExpired && (
        <div
          role="alert"
          className={`no-print flex items-center justify-between gap-3 border-b px-4 py-2 text-xs ${
            darkMode
              ? "border-amber-500/30 bg-amber-500/15 text-amber-200"
              : "border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          <span>
            Session expired — your local project changes are safely saved in
            IndexedDB.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleConnectDriveSync}
              className="rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 cursor-pointer"
            >
              Reconnect Google Drive
            </button>
            <button
              type="button"
              onClick={() => setDriveAuthExpired(false)}
              className="rounded px-1.5 py-0.5 hover:bg-black/10 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Private Browsing Session-Only Warning Banner */}
      {isReady && isPrivateFallback && !privateBannerDismissed && (
        <div
          role="alert"
          className={`no-print flex items-center justify-between gap-3 border-b px-4 py-2 text-xs ${
            darkMode
              ? "border-amber-500/30 bg-amber-500/15 text-amber-200"
              : "border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          <span>
            Private browsing detected: projects are kept for this session only.
            Export JSON to save your work.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => downloadProjectJson(activeProject)}
              className="font-semibold underline cursor-pointer"
            >
              Download JSON
            </button>
            <button
              type="button"
              aria-label="Dismiss private browsing warning"
              onClick={() => setPrivateBannerDismissed(true)}
              className="rounded px-1.5 py-0.5 hover:bg-black/10 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Non-Intrusive Local-Only Backup Reminder */}
      {isReady &&
        !isPrivateFallback &&
        !driveAuthExpired &&
        activeRecord?.syncStatus === "local" &&
        !backupReminderDismissed && (
          <div
            className={`no-print flex items-center justify-between gap-3 border-b px-4 py-1.5 text-[11px] ${
              darkMode
                ? "border-slate-800 bg-slate-900/70 text-slate-300"
                : "border-slate-200 bg-slate-50 text-slate-600"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-block h-2 w-2 rounded-full bg-amber-500 shrink-0" />
              <span className="truncate">
                Local Only — Export JSON or Connect Google Drive to back up
              </span>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => downloadProjectJson(activeProject)}
                className="font-medium text-indigo-500 hover:underline cursor-pointer"
              >
                Export JSON
              </button>
              {isDriveConfigured && !driveAccessToken && (
                <button
                  type="button"
                  onClick={handleConnectDriveSync}
                  className="font-medium text-indigo-500 hover:underline cursor-pointer"
                >
                  Connect Google Drive
                </button>
              )}
              <button
                type="button"
                aria-label="Dismiss backup reminder"
                onClick={() => setBackupReminderDismissed(true)}
                className="opacity-70 hover:opacity-100 cursor-pointer"
              >
                ×
              </button>
            </div>
          </div>
        )}

      <GanttViewer
        project={activeProject}
        layout={layout}
        darkMode={darkMode}
        showProgress={toggles.showProgress}
        leftPaneWidth={leftPaneWidth}
        onLeftPaneWidthChange={handleLeftPaneWidthChange}
        onToggleGroupCollapse={handleToggleGroupCollapse}
        onTimelineViewportWidthChange={setViewportWidth}
      />

      <ImportDrawer
        open={importOpen}
        darkMode={darkMode}
        activeProject={activeProject}
        onClose={() => setImportOpen(false)}
        onProjectImported={handleProjectImported}
      />

      <TeamRosterDrawer
        open={rosterOpen}
        darkMode={darkMode}
        project={activeProject}
        onClose={() => setRosterOpen(false)}
        onProjectUpdated={handleProjectUpdated}
      />

      <ExportModal
        open={exportOpen}
        project={activeProject}
        viewerZoom={zoom}
        viewerDensity={density}
        viewerDarkMode={darkMode}
        collapsedGroupIds={collapsedGroupIds}
        filters={filters}
        viewerToggles={toggles}
        onClose={() => setExportOpen(false)}
      />

      <ConflictModal
        open={conflictState !== null}
        darkMode={darkMode}
        localRecord={conflictState?.localRecord ?? null}
        remoteFile={conflictState?.remoteFile ?? null}
        isBusy={driveBusy}
        onClose={() => setConflictState(null)}
        onOverwriteCloud={handleOverwriteCloud}
        onPullCloud={handlePullCloud}
        onSaveConflictCopy={handleSaveConflictCopy}
      />
    </div>
  );
}

export default App;
