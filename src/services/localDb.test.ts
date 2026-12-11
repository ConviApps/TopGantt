import { describe, expect, it, vi } from "vitest";
import sampleProjectRaw from "../../fixtures/sample-project.json";
import sampleTemplateRaw from "../../fixtures/sample-project-template.json";
import type { TopGanttProject } from "../engine/types.ts";
import {
  LocalDbService,
  loadUiPrefs,
  saveUiPrefs,
  slugifyProjectTitle,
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
});
