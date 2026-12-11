import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import sampleProjectRaw from "../fixtures/sample-project.json";
import { ConflictModal } from "./components/ConflictModal.tsx";
import { ExportModal } from "./components/ExportModal.tsx";
import { GanttViewer } from "./components/GanttViewer.tsx";
import { ImportCollisionModal } from "./components/ImportCollisionModal.tsx";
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
  evaluateDriveLoadAction,
  findOrCreateAppFolder,
  isDriveConfigured,
  isDriveTokenExpired,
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
  cloneProjectWithId,
  downloadProjectJson,
  generateUniqueProjectId,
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
  const [sharedPreviewProject, setSharedPreviewProject] =
    useState<TopGanttProject | null>(null);
  const [collisionState, setCollisionState] = useState<{
    incomingProject: TopGanttProject;
    existingRecord: StoredProjectRecord;
    source: "import" | "share" | "drive";
    sourceLabel: string;
    driveFile?: DriveFileMetadata;
  } | null>(null);
  const [deletedUndoBanner, setDeletedUndoBanner] = useState<{
    record: StoredProjectRecord;
  } | null>(null);
  const [storageErrorMsg, setStorageErrorMsg] = useState<string | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
  const [driveTokenExpiresAt, setDriveTokenExpiresAt] = useState<number | null>(
    null,
  );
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
  const activeRecordIdRef = useRef<string | null>(activeRecordId);
  activeRecordIdRef.current = activeRecordId;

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
    (
      proj: TopGanttProject,
      resetView: boolean,
      options?: { persistLastOpened?: boolean; recordId?: string | null },
    ) => {
      setActiveProject(proj);
      const nextRecordId =
        options?.recordId !== undefined ? options.recordId : proj.project.id;
      setActiveRecordId(nextRecordId);
      if (options?.persistLastOpened !== false && nextRecordId) {
        saveUiPrefs({ lastOpenedProjectId: nextRecordId });
      }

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
      onToken: (token, expiresAtMs) => {
        setDriveAccessToken(token);
        setDriveTokenExpiresAt(expiresAtMs);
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

  // Proactively mark GIS access token expired when `expires_in` elapses (L11)
  useEffect(() => {
    if (!driveAccessToken || driveTokenExpiresAt === null) {
      return;
    }
    const msUntilExpiry = Math.max(0, driveTokenExpiresAt - Date.now() - 30_000);
    const timer = setTimeout(() => {
      setDriveAccessToken(null);
      setDriveTokenExpiresAt(null);
      setDriveAuthExpired(true);
      setDriveStatusMsg(null);
      setDriveErrorMsg(
        "Google Drive session expired. Reconnect Google Drive to sync.",
      );
    }, msUntilExpiry);
    return () => clearTimeout(timer);
  }, [driveAccessToken, driveTokenExpiresAt]);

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
          setProjects(stored);
          setSharedPreviewProject(hashResult.project);
          activateProjectState(hashResult.project, true, {
            persistLastOpened: false,
            recordId: null,
          });
          setUrlImportBanner(null);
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
          setSharedPreviewProject(res.project);
          activateProjectState(res.project, true, {
            persistLastOpened: false,
            recordId: null,
          });
          setUrlImportBanner(null);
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
        const currentId = activeRecordIdRef.current;
        if (event.projectId === currentId) {
          if (event.type === "PROJECT_DELETED") {
            const fallback = latestList[0];
            if (fallback) {
              activateProjectState(fallback.data, true);
            }
          } else {
            const updated = latestList.find((r) => r.id === currentId);
            if (updated) {
              setActiveProject(updated.data);
            }
          }
        }
      })();
    });

    return () => {
      cancelled = true;
      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current);
      }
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

  const handleStorageError = useCallback((err: unknown) => {
    setStorageErrorMsg(
      err instanceof Error
        ? err.message
        : "Browser storage operation failed. Export JSON to back up your chart.",
    );
  }, []);

  const requestSaveIncomingProject = useCallback(
    async (
      incoming: TopGanttProject,
      source: "import" | "share" | "drive",
      sourceLabel: string,
      driveFile?: DriveFileMetadata,
    ): Promise<"saved" | "collision"> => {
      setStorageErrorMsg(null);
      try {
        const existing = await localDb.getProject(incoming.project.id);
        if (existing) {
          setCollisionState({
            incomingProject: incoming,
            existingRecord: existing,
            source,
            sourceLabel,
            driveFile,
          });
          return "collision";
        }

        if (source === "drive" && driveFile) {
          await localDb.saveProject(incoming, {
            syncStatus: "synced",
            driveFileId: driveFile.id,
            driveModifiedTime: driveFile.modifiedTime,
            driveMd5Checksum: driveFile.md5Checksum ?? null,
          });
        } else {
          await localDb.saveProject(incoming, {
            syncStatus: "local",
            driveFileId: null,
            driveModifiedTime: null,
            driveMd5Checksum: null,
          });
        }

        const updatedList = await localDb.listProjects();
        setProjects(updatedList);
        setSharedPreviewProject(null);
        activateProjectState(incoming, true);
        if (source === "share") {
          setUrlImportBanner({
            kind: "success",
            message: `Saved "${incoming.project.title}" to your local projects.`,
          });
        }
        return "saved";
      } catch (err) {
        handleStorageError(err);
        throw err;
      }
    },
    [activateProjectState, handleStorageError],
  );

  const handleProjectImported = useCallback(
    async (imported: TopGanttProject): Promise<"saved" | "collision"> => {
      return requestSaveIncomingProject(imported, "import", "Imported file");
    },
    [requestSaveIncomingProject],
  );

  const handleProjectUpdated = useCallback(
    async (updated: TopGanttProject) => {
      if (sharedPreviewProject && activeRecordId === null) {
        setSharedPreviewProject(updated);
        activateProjectState(updated, false, {
          persistLastOpened: false,
          recordId: null,
        });
        return;
      }
      setStorageErrorMsg(null);
      try {
        await localDb.saveProject(updated);
        const updatedList = await localDb.listProjects();
        setProjects(updatedList);
        activateProjectState(updated, false);
      } catch (err) {
        handleStorageError(err);
        throw err;
      }
    },
    [activateProjectState, activeRecordId, handleStorageError, sharedPreviewProject],
  );

  const handleSaveSharedPreview = useCallback(async () => {
    if (!sharedPreviewProject) {
      return;
    }
    try {
      await requestSaveIncomingProject(
        sharedPreviewProject,
        "share",
        "Shared URL link",
      );
    } catch {
      // Storage error already surfaced via storageErrorMsg banner.
    }
  }, [requestSaveIncomingProject, sharedPreviewProject]);

  const handleCloseSharedPreview = useCallback(() => {
    setSharedPreviewProject(null);
    const prefs = loadUiPrefs();
    const target =
      projects.find((r) => r.id === prefs.lastOpenedProjectId) ?? projects[0];
    if (target) {
      activateProjectState(target.data, true);
    }
  }, [activateProjectState, projects]);

  const handleCollisionKeepBoth = useCallback(async () => {
    if (!collisionState) {
      return;
    }
    setStorageErrorMsg(null);
    try {
      const { incomingProject, source } = collisionState;
      const latestList = await localDb.listProjects();
      const existingIds = new Set(latestList.map((r) => r.id));
      const uniqueId = generateUniqueProjectId(
        incomingProject.project.id,
        existingIds,
      );
      const cloned = cloneProjectWithId(incomingProject, uniqueId);

      await localDb.saveProject(cloned, {
        syncStatus: "local",
        driveFileId: null,
        driveModifiedTime: null,
        driveMd5Checksum: null,
      });
      const updatedList = await localDb.listProjects();
      setProjects(updatedList);
      setCollisionState(null);
      setSharedPreviewProject(null);
      activateProjectState(cloned, true);
      if (source === "share") {
        setUrlImportBanner({
          kind: "success",
          message: `Saved copy of "${cloned.project.title}" under new ID "${uniqueId}".`,
        });
      } else if (source === "drive") {
        setDriveStatusMsg(
          `Saved local copy "${cloned.project.title}" under new ID "${uniqueId}".`,
        );
      }
    } catch (err) {
      handleStorageError(err);
    }
  }, [activateProjectState, collisionState, handleStorageError]);

  const handleCollisionReplace = useCallback(async () => {
    if (!collisionState) {
      return;
    }
    setStorageErrorMsg(null);
    try {
      const { incomingProject, source, driveFile } = collisionState;
      if (source === "drive" && driveFile) {
        await localDb.saveProject(incomingProject, {
          syncStatus: "synced",
          driveFileId: driveFile.id,
          driveModifiedTime: driveFile.modifiedTime,
          driveMd5Checksum: driveFile.md5Checksum ?? null,
        });
      } else {
        await localDb.saveProject(incomingProject, {
          syncStatus: "local",
          driveFileId: null,
          driveModifiedTime: null,
          driveMd5Checksum: null,
        });
      }
      const updatedList = await localDb.listProjects();
      setProjects(updatedList);
      setCollisionState(null);
      setSharedPreviewProject(null);
      activateProjectState(incomingProject, true);
      if (source === "share") {
        setUrlImportBanner({
          kind: "success",
          message: `Replaced existing project with "${incomingProject.project.title}".`,
        });
      } else if (source === "drive" && driveFile) {
        setDriveStatusMsg(`Loaded "${driveFile.name}" from Drive.`);
      }
    } catch (err) {
      handleStorageError(err);
    }
  }, [activateProjectState, collisionState, handleStorageError]);

  const handleSelectProject = useCallback(
    (projectId: string) => {
      const target = projects.find((r) => r.id === projectId);
      if (target) {
        setSharedPreviewProject(null);
        activateProjectState(target.data, true);
      }
    },
    [projects, activateProjectState],
  );

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      setStorageErrorMsg(null);
      try {
        const deletedRecord =
          projects.find((r) => r.id === projectId) ??
          (await localDb.getProject(projectId));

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
          setSharedPreviewProject(null);
          activateProjectState(remaining[0].data, true);
        }

        if (deletedRecord) {
          if (undoTimerRef.current) {
            clearTimeout(undoTimerRef.current);
          }
          setDeletedUndoBanner({ record: deletedRecord });
          undoTimerRef.current = setTimeout(() => {
            setDeletedUndoBanner(null);
            undoTimerRef.current = null;
          }, 10_000);
        }
      } catch (err) {
        handleStorageError(err);
      }
    },
    [activeRecordId, activateProjectState, fallbackSample, handleStorageError, projects],
  );

  const handleUndoDelete = useCallback(async () => {
    if (!deletedUndoBanner) {
      return;
    }
    setStorageErrorMsg(null);
    const { record } = deletedUndoBanner;
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    try {
      await localDb.restoreProjectRecord(record);
      setDeletedUndoBanner(null);
      const updatedList = await localDb.listProjects();
      setProjects(updatedList);
      setSharedPreviewProject(null);
      activateProjectState(record.data, true);
    } catch (err) {
      handleStorageError(err);
    }
  }, [activateProjectState, deletedUndoBanner, handleStorageError]);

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
    setDriveTokenExpiresAt(null);
    setDriveAuthExpired(false);
    setDriveFolder(null);
    setDriveFiles([]);
    setDriveStatusMsg(null);
    setDriveErrorMsg(null);
  }, []);

  const ensureActiveDriveToken = useCallback((): string | null => {
    const token = driveTokenRef.current;
    if (!token) {
      return null;
    }
    if (isDriveTokenExpired(driveTokenExpiresAt)) {
      setDriveAccessToken(null);
      setDriveTokenExpiresAt(null);
      setDriveAuthExpired(true);
      setDriveStatusMsg(null);
      setDriveErrorMsg(
        "Google Drive session expired. Reconnect Google Drive to sync.",
      );
      return null;
    }
    return token;
  }, [driveTokenExpiresAt]);

  const handleSyncActiveProject = useCallback(async () => {
    const token = ensureActiveDriveToken();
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
  }, [activeRecord, driveFolder, ensureActiveDriveToken, handleDriveError]);

  const handleSyncAllPending = useCallback(async () => {
    const token = ensureActiveDriveToken();
    if (!token) {
      return;
    }
    const pendingRecords = projects.filter((r) => r.syncStatus === "pending");
    if (pendingRecords.length === 0) {
      return;
    }

    setDriveBusy(true);
    setDriveErrorMsg(null);
    setDriveStatusMsg(`Syncing ${pendingRecords.length} pending project(s)...`);

    try {
      const folder = driveFolder ?? (await findOrCreateAppFolder(token));
      setDriveFolder(folder);
      let syncedCount = 0;

      for (const rec of pendingRecords) {
        if (!rec.driveFileId) {
          const created = await createDriveProject(folder.id, rec.data, token);
          await localDb.saveProject(rec.data, {
            syncStatus: "synced",
            driveFileId: created.id,
            driveModifiedTime: created.modifiedTime,
            driveMd5Checksum: created.md5Checksum ?? null,
          });
          syncedCount += 1;
          continue;
        }

        const updateRes = await updateDriveProject(
          rec.driveFileId,
          rec.data,
          token,
          {
            driveModifiedTime: rec.driveModifiedTime,
            driveMd5Checksum: rec.driveMd5Checksum,
          },
        );
        if (updateRes.status === "conflict") {
          await localDb.saveProject(rec.data, { syncStatus: "conflict" });
          const updatedList = await localDb.listProjects();
          setProjects(updatedList);
          setConflictState({
            localRecord:
              updatedList.find((r) => r.id === rec.id) ?? {
                ...rec,
                syncStatus: "conflict",
              },
            remoteFile: updateRes.remoteFile,
          });
          setDriveStatusMsg(
            `Synced ${syncedCount} project(s); stopped on conflict for "${rec.title}".`,
          );
          return;
        }

        await localDb.saveProject(rec.data, {
          syncStatus: "synced",
          driveFileId: updateRes.file.id,
          driveModifiedTime: updateRes.file.modifiedTime,
          driveMd5Checksum: updateRes.file.md5Checksum ?? null,
        });
        syncedCount += 1;
      }

      setProjects(await localDb.listProjects());
      setDriveFiles(await listDriveProjects(folder.id, token));
      setDriveStatusMsg(`Synced all ${syncedCount} pending project(s) to Drive.`);
    } catch (err) {
      handleDriveError(err);
    } finally {
      setDriveBusy(false);
    }
  }, [driveFolder, ensureActiveDriveToken, handleDriveError, projects]);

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

        const existingById = await localDb.getProject(downloaded.project.id);
        const existingRecord =
          existingById ??
          (await localDb.listProjects()).find((r) => r.driveFileId === file.id);

        const action = evaluateDriveLoadAction(existingRecord, file);

        if (action === "conflict" && existingRecord) {
          setConflictState({
            localRecord: existingRecord,
            remoteFile: file,
          });
          setDriveStatusMsg(
            `Unsynced local edits detected for "${existingRecord.title}". Choose how to resolve.`,
          );
          return;
        }

        if (action === "id_collision" && existingRecord) {
          setCollisionState({
            incomingProject: downloaded,
            existingRecord,
            source: "drive",
            sourceLabel: `Google Drive (${file.name})`,
            driveFile: file,
          });
          setDriveStatusMsg(null);
          return;
        }

        await localDb.saveProject(downloaded, {
          syncStatus: "synced",
          driveFileId: file.id,
          driveModifiedTime: file.modifiedTime,
          driveMd5Checksum: file.md5Checksum ?? null,
        });
        const updatedList = await localDb.listProjects();
        setProjects(updatedList);
        setSharedPreviewProject(null);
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
        onSyncAllPending={handleSyncAllPending}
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

      {/* Local Storage Error Banner (M1: keep IndexedDB intact, surface errors clearly) */}
      {storageErrorMsg && (
        <div
          role="alert"
          className={`no-print flex items-center justify-between gap-3 border-b px-4 py-2 text-xs ${
            darkMode
              ? "border-rose-500/30 bg-rose-500/15 text-rose-200"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <span>{storageErrorMsg}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => downloadProjectJson(activeProject)}
              className="font-semibold underline cursor-pointer"
            >
              Export JSON
            </button>
            <button
              type="button"
              onClick={() => setStorageErrorMsg(null)}
              className="rounded px-1.5 py-0.5 hover:bg-black/10 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Read-Only Shared URL Preview Banner */}
      {sharedPreviewProject && (
        <div
          role="status"
          className={`no-print flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2 text-xs ${
            darkMode
              ? "border-indigo-500/30 bg-indigo-500/15 text-indigo-100"
              : "border-indigo-200 bg-indigo-50 text-indigo-950"
          }`}
        >
          <span>
            Viewing shared project{" "}
            <strong>&ldquo;{sharedPreviewProject.project.title}&rdquo;</strong>{" "}
            (read-only preview — not saved to your browser yet).
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleSaveSharedPreview()}
              className="rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 cursor-pointer"
            >
              Save to My Projects
            </button>
            <button
              type="button"
              onClick={handleCloseSharedPreview}
              className="rounded px-2 py-1 text-[11px] hover:bg-black/10 cursor-pointer"
            >
              Close Preview
            </button>
          </div>
        </div>
      )}

      {/* Undo Project Delete Toast Banner */}
      {deletedUndoBanner && (
        <div
          role="status"
          className={`no-print flex items-center justify-between gap-3 border-b px-4 py-2 text-xs ${
            darkMode
              ? "border-slate-700 bg-slate-900 text-slate-200"
              : "border-slate-200 bg-slate-100 text-slate-800"
          }`}
        >
          <span>
            Deleted project{" "}
            <strong>&ldquo;{deletedUndoBanner.record.title}&rdquo;</strong>.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleUndoDelete()}
              className="rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 cursor-pointer"
            >
              Undo
            </button>
            <button
              type="button"
              onClick={() => setDeletedUndoBanner(null)}
              className="rounded px-1.5 py-0.5 hover:bg-black/10 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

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

      <footer
        className={`no-print flex shrink-0 items-center justify-between border-t px-4 py-1 text-[11px] ${
          darkMode
            ? "border-slate-800 bg-slate-900/90 text-slate-400"
            : "border-slate-200 bg-slate-50 text-slate-500"
        }`}
      >
        <span>
          <strong className={darkMode ? "text-slate-200" : "text-slate-700"}>
            TopGantt
          </strong>{" "}
          — Client-Side Gantt Chart Generator &amp; Viewer
        </span>
        <div className="flex items-center gap-3">
          <a
            href={`${import.meta.env.BASE_URL}privacy.html`}
            className="hover:underline text-indigo-500"
          >
            Privacy Policy
          </a>
          <a
            href={`${import.meta.env.BASE_URL}terms.html`}
            className="hover:underline text-indigo-500"
          >
            Terms of Service
          </a>
          <a
            href="https://github.com/ConviApps/TopGantt"
            target="_blank"
            rel="noreferrer"
            className="hover:underline"
          >
            GitHub
          </a>
        </div>
      </footer>

      <ImportDrawer
        open={importOpen}
        darkMode={darkMode}
        activeProject={activeProject}
        onClose={() => setImportOpen(false)}
        onProjectImported={handleProjectImported}
        onAvatarsUpdated={handleProjectUpdated}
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

      <ImportCollisionModal
        open={collisionState !== null}
        darkMode={darkMode}
        sourceLabel={collisionState?.sourceLabel ?? "Import"}
        incomingProject={collisionState?.incomingProject ?? null}
        existingRecord={collisionState?.existingRecord ?? null}
        isBusy={driveBusy}
        onKeepBoth={handleCollisionKeepBoth}
        onReplace={handleCollisionReplace}
        onCancel={() => setCollisionState(null)}
      />
    </div>
  );
}

export default App;
