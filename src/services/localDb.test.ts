import { describe, expect, it, vi } from "vitest";
import sampleProjectRaw from "../../fixtures/sample-project.json";
import sampleTemplateRaw from "../../fixtures/sample-project-template.json";
import type { TopGanttProject } from "../engine/types.ts";
import {
  LocalDbService,
  StorageOperationError,
  cloneProjectWithId,
  generateUniqueProjectId,
  loadUiPrefs,
  saveUiPrefs,
  slugifyProjectTitle,
  type StoredProjectRecord,
  type SyncBroadcastEvent,
} from "./localDb.ts";

const sampleProject = sampleProjectRaw as TopGanttProject;
const sampleTemplate = sampleTemplateRaw as TopGanttProject;

class MockBroadcastChannel {
  private listeners = new Set<(event: MessageEvent<SyncBroadcastEvent>) => void>();
  public posted: SyncBroadcastEvent[] = [];

  postMessage(data: SyncBroadcastEvent): void {
    this.posted.push(data);
    for (const listener of this.listeners) {
      listener({ data } as MessageEvent<SyncBroadcastEvent>);
    }
  }

  addEventListener(
    type: string,
    listener: (event: MessageEvent<SyncBroadcastEvent>) => void,
  ): void {
    if (type === "message") {
      this.listeners.add(listener);
    }
  }

  removeEventListener(
    type: string,
    listener: (event: MessageEvent<SyncBroadcastEvent>) => void,
  ): void {
    if (type === "message") {
      this.listeners.delete(listener);
    }
  }
}

describe("localDb — IndexedDB fallback, CRUD, BroadcastChannel & prefs", () => {
  it("falls back seamlessly to in-memory storage when IndexedDB throws InvalidStateError", async () => {
    const mockChannel = new MockBroadcastChannel();
    const db = new LocalDbService({
      openDexie: async () => {
        const err = new Error("A mutation operation was attempted on a database that did not allow mutations.");
        err.name = "InvalidStateError";
        throw err;
      },
      broadcastChannelFactory: () =>
        mockChannel as unknown as BroadcastChannel,
    });

    const initRes = await db.init();
    expect(initRes.storageMode).toBe("memory");
    expect(initRes.isPrivateFallback).toBe(true);
    expect(db.isInMemoryFallback()).toBe(true);

    const events: SyncBroadcastEvent[] = [];
    const unsubscribe = db.subscribeToSyncEvents((ev) => events.push(ev));

    const created = await db.saveProject(sampleProject);
    expect(created.id).toBe(sampleProject.project.id);
    expect(created.syncStatus).toBe("local");

    const updated = await db.saveProject({
      ...sampleProject,
      project: { ...sampleProject.project, title: "Updated Title" },
    });
    expect(updated.title).toBe("Updated Title");

    await db.saveProject(sampleTemplate);

    const list = await db.listProjects();
    expect(list).toHaveLength(2);

    const fetched = await db.getProject(sampleProject.project.id);
    expect(fetched?.title).toBe("Updated Title");

    await db.deleteProject(sampleTemplate.project.id);
    expect(await db.listProjects()).toHaveLength(1);
    expect(await db.getProject(sampleTemplate.project.id)).toBeUndefined();

    expect(events.map((e) => e.type)).toEqual([
      "PROJECT_CREATED",
      "PROJECT_UPDATED",
      "PROJECT_CREATED",
      "PROJECT_DELETED",
    ]);

    unsubscribe();
  });

  it("persists UI preferences and lastOpenedProjectId safely in storage", () => {
    const store = new Map<string, string>();
    const mockStorage: Pick<Storage, "getItem" | "setItem"> = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => {
        store.set(k, v);
      },
    };

    saveUiPrefs({ darkMode: true, density: "compact" }, mockStorage);
    saveUiPrefs({ lastOpenedProjectId: "proj_nova_launch_2026" }, mockStorage);

    expect(loadUiPrefs(mockStorage)).toEqual({
      darkMode: true,
      density: "compact",
      lastOpenedProjectId: "proj_nova_launch_2026",
    });

    // Handles throwing storage gracefully
    const brokenStorage: Pick<Storage, "getItem" | "setItem"> = {
      getItem: vi.fn(() => {
        throw new Error("SecurityError");
      }),
      setItem: vi.fn(() => {
        throw new Error("QuotaExceededError");
      }),
    };
    expect(loadUiPrefs(brokenStorage)).toEqual({});
    expect(() =>
      saveUiPrefs({ darkMode: false }, brokenStorage),
    ).not.toThrow();

    expect(slugifyProjectTitle("Nova Platform — Web Redesign & Launch")).toBe(
      "nova-platform-web-redesign-launch",
    );
  });

  it("generates collision-free IDs for duplicate imports without mutating the original project (H2)", () => {
    const existing = new Set(["proj_my_project", "proj_my_project_2"]);
    expect(generateUniqueProjectId("proj_new", existing)).toBe("proj_new");
    expect(generateUniqueProjectId("proj_my_project", existing)).toBe(
      "proj_my_project_3",
    );

    const cloned = cloneProjectWithId(sampleTemplate, "proj_my_project_3");
    expect(cloned.project.id).toBe("proj_my_project_3");
    expect(sampleTemplate.project.id).toBe("proj_my_project");
  });

  it("restores a deleted project record with full Drive sync metadata intact (H6)", async () => {
    const db = new LocalDbService({
      openDexie: async () => {
        throw new Error("Force memory mode for test");
      },
    });
    await db.init();

    const saved = await db.saveProject(sampleProject, {
      syncStatus: "synced",
      driveFileId: "drive_file_restore_1",
      driveModifiedTime: "2026-04-15T12:00:00Z",
      driveMd5Checksum: "md5_restore_1",
    });

    await db.deleteProject(saved.id);
    expect(await db.getProject(saved.id)).toBeUndefined();

    await db.restoreProjectRecord(saved);
    const restored = await db.getProject(saved.id);
    expect(restored).toEqual(saved);
    expect(restored?.driveFileId).toBe("drive_file_restore_1");
    expect(restored?.syncStatus).toBe("synced");
  });

  it("keeps IndexedDB active and surfaces StorageOperationError on runtime QuotaExceededError instead of hiding saved projects (M1)", async () => {
    const backing = new Map<string, StoredProjectRecord>();
    let failNextPut = false;

    const fakeDexie = {
      projects: {
        toArray: async () => Array.from(backing.values()),
        get: async (id: string) => backing.get(id),
        put: async (rec: StoredProjectRecord) => {
          if (failNextPut) {
            const err = new Error("The quota has been exceeded.");
            err.name = "QuotaExceededError";
            throw err;
          }
          backing.set(rec.id, rec);
          return rec.id;
        },
        delete: async (id: string) => {
          backing.delete(id);
        },
      },
    };

    const db = new LocalDbService({
      openDexie: async () => fakeDexie as never,
    });

    const initRes = await db.init();
    expect(initRes.storageMode).toBe("indexeddb");
    expect(db.isInMemoryFallback()).toBe(false);

    await db.saveProject(sampleProject);
    expect(await db.listProjects()).toHaveLength(1);

    failNextPut = true;
    await expect(db.saveProject(sampleTemplate)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof StorageOperationError &&
        err.isQuotaExceeded === true &&
        /quota/i.test(err.message),
    );

    // Must NOT fall back to an empty in-memory map — existing IndexedDB projects remain visible
    expect(db.isInMemoryFallback()).toBe(false);
    const stillVisible = await db.listProjects();
    expect(stillVisible).toHaveLength(1);
    expect(stillVisible[0].id).toBe(sampleProject.project.id);
  });
});
