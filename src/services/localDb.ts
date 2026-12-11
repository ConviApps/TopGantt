import Dexie, { type Table } from "dexie";
import type { RowDensity } from "../engine/layout.ts";
import type { TopGanttProject } from "../engine/types.ts";

export type SyncStatus = "local" | "synced" | "pending" | "conflict";

export interface StoredProjectRecord {
  id: string;
  title: string;
  data: TopGanttProject;
  updatedAt: string;
  syncStatus: SyncStatus;
  driveFileId: string | null;
  driveModifiedTime: string | null;
  driveMd5Checksum: string | null;
}

export interface SaveProjectOptions {
  syncStatus?: SyncStatus;
  driveFileId?: string | null;
  driveModifiedTime?: string | null;
  driveMd5Checksum?: string | null;
}

export type SyncBroadcastEvent = {
  type: "PROJECT_CREATED" | "PROJECT_UPDATED" | "PROJECT_DELETED";
  projectId: string;
  updatedAt: string;
};

export interface StoredUiPrefs {
  darkMode?: boolean;
  density?: RowDensity;
  leftPaneWidth?: number;
  lastOpenedProjectId?: string;
  driveFolderId?: string;
}

export interface LocalDbInitResult {
  storageMode: "indexeddb" | "memory";
  isPrivateFallback: boolean;
  persisted: boolean;
}

export class StorageOperationError extends Error {
  public readonly isQuotaExceeded: boolean;
  public readonly cause?: unknown;

  constructor(message: string, isQuotaExceeded = false, cause?: unknown) {
    super(message);
    this.name = "StorageOperationError";
    this.isQuotaExceeded = isQuotaExceeded;
    this.cause = cause;
  }
}

function toStorageOperationError(
  action: string,
  err: unknown,
): StorageOperationError {
  if (err instanceof StorageOperationError) {
    return err;
  }
  const errName =
    err && typeof err === "object" && "name" in err
      ? String((err as { name?: unknown }).name)
      : "";
  const errMessage = err instanceof Error ? err.message : String(err);
  const isQuota =
    errName === "QuotaExceededError" ||
    /quota/i.test(errMessage);

  if (isQuota) {
    return new StorageOperationError(
      "Browser storage quota exceeded. Export JSON or delete unused projects to free space.",
      true,
      err,
    );
  }

  return new StorageOperationError(
    `Failed to ${action} in local browser storage: ${errMessage || "unexpected IndexedDB error"}`,
    false,
    err,
  );
}

const UI_PREFS_KEY = "topgantt_ui_prefs";
export const SYNC_CHANNEL_NAME = "topgantt_sync";

class TopGanttDexieDB extends Dexie {
  projects!: Table<StoredProjectRecord, string>;

  constructor(dbName = "TopGanttDB") {
    super(dbName);
    this.version(1).stores({
      projects: "id, title, updatedAt, syncStatus",
    });
  }
}

export function loadUiPrefs(
  storage: Pick<Storage, "getItem"> | undefined = typeof localStorage !==
  "undefined"
    ? localStorage
    : undefined,
): StoredUiPrefs {
  if (!storage) {
    return {};
  }
  try {
    const raw = storage.getItem(UI_PREFS_KEY);
    if (!raw) {
      return {};
    }
    return JSON.parse(raw) as StoredUiPrefs;
  } catch {
    return {};
  }
}

export function saveUiPrefs(
  partial: Partial<StoredUiPrefs>,
  storage: Pick<Storage, "getItem" | "setItem"> | undefined = typeof localStorage !==
  "undefined"
    ? localStorage
    : undefined,
): StoredUiPrefs {
  const merged = { ...loadUiPrefs(storage), ...partial };
  if (!storage) {
    return merged;
  }
  try {
    storage.setItem(UI_PREFS_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage quota or private-mode security errors.
  }
  return merged;
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.storage &&
      typeof navigator.storage.persist === "function"
    ) {
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore unsupported storage.persist() errors.
  }
  return false;
}

export function slugifyProjectTitle(title: string): string {
  const slug = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "topgantt-project";
}

/**
 * Generates a collision-free project ID (e.g. `proj_my_project_2`) when an
 * imported or shared project shares an ID with an already-saved project.
 */
export function generateUniqueProjectId(
  baseId: string,
  existingIds: ReadonlySet<string>,
): string {
  const trimmed = baseId.trim() || "proj_topgantt";
  if (!existingIds.has(trimmed)) {
    return trimmed;
  }
  let counter = 2;
  while (existingIds.has(`${trimmed}_${counter}`)) {
    counter += 1;
  }
  return `${trimmed}_${counter}`;
}

/**
 * Returns a shallow clone of `project` with a reassigned `project.id`.
 */
export function cloneProjectWithId(
  project: TopGanttProject,
  newId: string,
): TopGanttProject {
  return {
    ...project,
    project: {
      ...project.project,
      id: newId,
    },
  };
}

export function downloadProjectJson(project: TopGanttProject): void {
  const json = JSON.stringify(project, null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${slugifyProjectTitle(project.project.title)}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface LocalDbOptions {
  dbName?: string;
  openDexie?: () => Promise<TopGanttDexieDB>;
  broadcastChannelFactory?: (name: string) => BroadcastChannel;
}

export class LocalDbService {
  private dexieDb: TopGanttDexieDB | null = null;
  private memoryStore = new Map<string, StoredProjectRecord>();
  private usingMemoryFallback = false;
  private initialized = false;
  private initPromise: Promise<LocalDbInitResult> | null = null;
  private channel: BroadcastChannel | null = null;
  private readonly options: LocalDbOptions;

  constructor(options: LocalDbOptions = {}) {
    this.options = options;
  }

  private getChannel(): BroadcastChannel | null {
    if (this.channel) {
      return this.channel;
    }
    try {
      if (this.options.broadcastChannelFactory) {
        this.channel = this.options.broadcastChannelFactory(SYNC_CHANNEL_NAME);
      } else if (typeof BroadcastChannel !== "undefined") {
        this.channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      }
    } catch {
      this.channel = null;
    }
    return this.channel;
  }

  private broadcast(event: SyncBroadcastEvent): void {
    try {
      this.getChannel()?.postMessage(event);
    } catch {
      // Ignore BroadcastChannel errors in restricted contexts.
    }
  }

  subscribeToSyncEvents(
    handler: (event: SyncBroadcastEvent) => void,
  ): () => void {
    const channel = this.getChannel();
    if (!channel) {
      return () => {};
    }
    const listener = (msg: MessageEvent<SyncBroadcastEvent>) => {
      if (msg.data && typeof msg.data.type === "string") {
        handler(msg.data);
      }
    };
    channel.addEventListener("message", listener);
    return () => {
      channel.removeEventListener("message", listener);
    };
  }

  isInMemoryFallback(): boolean {
    return this.usingMemoryFallback;
  }

  async init(): Promise<LocalDbInitResult> {
    if (this.initialized) {
      return {
        storageMode: this.usingMemoryFallback ? "memory" : "indexeddb",
        isPrivateFallback: this.usingMemoryFallback,
        persisted: false,
      };
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async (): Promise<LocalDbInitResult> => {
      const persisted = await requestPersistentStorage();

      try {
        if (this.options.openDexie) {
          this.dexieDb = await this.options.openDexie();
        } else {
          if (typeof indexedDB === "undefined") {
            throw new Error("IndexedDB is unavailable in this environment.");
          }
          const db = new TopGanttDexieDB(this.options.dbName);
          await db.open();
          this.dexieDb = db;
        }
        this.usingMemoryFallback = false;
      } catch {
        // Firefox Private Browsing (InvalidStateError) or restricted storage:
        // fall back seamlessly to session-only in-memory Map.
        this.dexieDb = null;
        this.usingMemoryFallback = true;
      }

      this.initialized = true;
      return {
        storageMode: this.usingMemoryFallback ? "memory" : "indexeddb",
        isPrivateFallback: this.usingMemoryFallback,
        persisted,
      };
    })();

    return this.initPromise;
  }

  private async ensureInitialized(): Promise<void> {
    if (!this.initialized) {
      await this.init();
    }
  }

  async listProjects(): Promise<StoredProjectRecord[]> {
    await this.ensureInitialized();

    if (!this.usingMemoryFallback && this.dexieDb) {
      try {
        const rows = await this.dexieDb.projects.toArray();
        return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      } catch (err) {
        throw toStorageOperationError("list projects", err);
      }
    }

    return Array.from(this.memoryStore.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
  }

  async getProject(id: string): Promise<StoredProjectRecord | undefined> {
    await this.ensureInitialized();

    if (!this.usingMemoryFallback && this.dexieDb) {
      try {
        return await this.dexieDb.projects.get(id);
      } catch (err) {
        throw toStorageOperationError("read project", err);
      }
    }

    return this.memoryStore.get(id);
  }

  async saveProject(
    project: TopGanttProject,
    options: SaveProjectOptions = {},
  ): Promise<StoredProjectRecord> {
    await this.ensureInitialized();

    const existing = await this.getProject(project.project.id);
    const now = new Date().toISOString();
    const record: StoredProjectRecord = {
      id: project.project.id,
      title: project.project.title,
      data: project,
      updatedAt: now,
      syncStatus:
        options.syncStatus ??
        (existing?.driveFileId ? "pending" : existing?.syncStatus ?? "local"),
      driveFileId:
        options.driveFileId !== undefined
          ? options.driveFileId
          : (existing?.driveFileId ?? null),
      driveModifiedTime:
        options.driveModifiedTime !== undefined
          ? options.driveModifiedTime
          : (existing?.driveModifiedTime ?? null),
      driveMd5Checksum:
        options.driveMd5Checksum !== undefined
          ? options.driveMd5Checksum
          : (existing?.driveMd5Checksum ?? null),
    };

    if (!this.usingMemoryFallback && this.dexieDb) {
      try {
        await this.dexieDb.projects.put(record);
      } catch (err) {
        throw toStorageOperationError("save project", err);
      }
    } else {
      this.memoryStore.set(record.id, record);
    }

    this.broadcast({
      type: existing ? "PROJECT_UPDATED" : "PROJECT_CREATED",
      projectId: record.id,
      updatedAt: record.updatedAt,
    });

    return record;
  }

  async restoreProjectRecord(
    record: StoredProjectRecord,
  ): Promise<StoredProjectRecord> {
    await this.ensureInitialized();

    if (!this.usingMemoryFallback && this.dexieDb) {
      try {
        await this.dexieDb.projects.put(record);
      } catch (err) {
        throw toStorageOperationError("restore project", err);
      }
    } else {
      this.memoryStore.set(record.id, record);
    }

    this.broadcast({
      type: "PROJECT_CREATED",
      projectId: record.id,
      updatedAt: record.updatedAt,
    });

    return record;
  }

  async deleteProject(id: string): Promise<void> {
    await this.ensureInitialized();

    if (!this.usingMemoryFallback && this.dexieDb) {
      try {
        await this.dexieDb.projects.delete(id);
      } catch (err) {
        throw toStorageOperationError("delete project", err);
      }
    } else {
      this.memoryStore.delete(id);
    }

    this.broadcast({
      type: "PROJECT_DELETED",
      projectId: id,
      updatedAt: new Date().toISOString(),
    });
  }
}

export const localDb = new LocalDbService();
