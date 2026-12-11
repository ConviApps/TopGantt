import { describe, expect, it, vi } from "vitest";
import sampleProjectRaw from "../../fixtures/sample-project.json";
import type { TopGanttProject } from "../engine/types.ts";
import {
  DriveAuthExpiredError,
  buildMultipartRelatedBody,
  createDriveProject,
  downloadDriveProject,
  evaluateDriveLoadAction,
  findOrCreateAppFolder,
  isDriveTokenExpired,
  listDriveProjects,
  updateDriveProject,
} from "./googleDrive.ts";
import type { StoredProjectRecord } from "./localDb.ts";

const sampleProject = sampleProjectRaw as TopGanttProject;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createMemoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe("googleDrive — Drive API v3, pagination, multipart CRLF & conflict detection", () => {
  it("finds or creates the dedicated TopGantt folder via appProperties and recovers from cached 404", async () => {
    const storage = createMemoryStorage();

    // 1. Not found on query -> creates visible TopGantt folder with appProperties
    const createFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ files: [] }))
      .mockResolvedValueOnce(
        jsonResponse({ id: "folder_new_123", name: "TopGantt" }),
      );

    const created = await findOrCreateAppFolder("tok_1", {
      fetchImpl: createFetch,
      storage,
    });
    expect(created).toEqual({ id: "folder_new_123", name: "TopGantt" });
    expect(createFetch).toHaveBeenCalledTimes(2);

    const queryUrl = new URL(String(createFetch.mock.calls[0][0]));
    expect(queryUrl.searchParams.get("q")).toContain("appProperties has");
    expect(queryUrl.searchParams.get("q")).toContain("topgantt_root");

    const createInit = createFetch.mock.calls[1][1] as RequestInit;
    expect(JSON.parse(String(createInit.body))).toEqual({
      name: "TopGantt",
      mimeType: "application/vnd.google-apps.folder",
      appProperties: { appFolder: "topgantt_root" },
    });

    // 2. Cached folderId returns 404 -> clears cache, re-queries, and resolves existing folder
    const recoverFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ error: { message: "File not found" } }, 404),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          files: [{ id: "folder_recovered_456", name: "TopGantt" }],
        }),
      );

    const recovered = await findOrCreateAppFolder("tok_1", {
      fetchImpl: recoverFetch,
      storage,
    });
    expect(recovered).toEqual({
      id: "folder_recovered_456",
      name: "TopGantt",
    });
  });

  it("paginates listDriveProjects across nextPageToken pages and validates downloaded JSON", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          nextPageToken: "page_2_token",
          files: [
            {
              id: "file_1",
              name: "a.json",
              modifiedTime: "2026-04-01T10:00:00Z",
              md5Checksum: "aaa",
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          files: [
            {
              id: "file_2",
              name: "b.json",
              modifiedTime: "2026-04-02T10:00:00Z",
              md5Checksum: "bbb",
            },
          ],
        }),
      );

    const files = await listDriveProjects("folder_1", "tok_1", fetchMock);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain(
      "pageToken=page_2_token",
    );
    expect(files.map((f) => f.id)).toEqual(["file_2", "file_1"]);

    // Download & validate
    const dlFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(sampleProject), { status: 200 }),
      );
    const downloaded = await downloadDriveProject("file_2", "tok_1", dlFetch);
    expect(downloaded.project.project.id).toBe(sampleProject.project.id);
  });

  it("formats multipart/related CRLF bodies with parents:[folderId] on create", async () => {
    const { contentType, body } = buildMultipartRelatedBody(
      { name: "test.json", parents: ["folder_1"] },
      '{"hello":true}',
      "test_bound",
    );
    expect(contentType).toBe("multipart/related; boundary=test_bound");
    expect(body).toContain("--test_bound\r\n");
    expect(body).toContain("\r\n\r\n{\"hello\":true}\r\n--test_bound--\r\n");

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        id: "drive_file_99",
        name: "nova-platform-web-redesign-launch.json",
        modifiedTime: "2026-04-15T12:00:00Z",
        md5Checksum: "md5_99",
      }),
    );

    const created = await createDriveProject(
      "folder_1",
      sampleProject,
      "tok_1",
      { fetchImpl: fetchMock },
    );
    expect(created.id).toBe("drive_file_99");

    const reqInit = fetchMock.mock.calls[0][1] as RequestInit;
    expect(reqInit.method).toBe("POST");
    expect(String(reqInit.body)).toContain('"parents":["folder_1"]');
  });

  it("throws DriveAuthExpiredError on 401 Unauthorized", async () => {
    const fetch401 = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ error: { message: "Invalid Credentials" } }, 401),
      );

    await expect(
      listDriveProjects("folder_1", "expired_tok", fetch401),
    ).rejects.toBeInstanceOf(DriveAuthExpiredError);
  });

  it("aborts PATCH and returns CONFLICT when remote md5Checksum or modifiedTime diverges", async () => {
    const conflictFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        id: "drive_file_99",
        name: "nova.json",
        modifiedTime: "2026-04-16T09:00:00Z",
        md5Checksum: "remote_new_md5",
      }),
    );

    const conflictResult = await updateDriveProject(
      "drive_file_99",
      sampleProject,
      "tok_1",
      {
        driveModifiedTime: "2026-04-15T12:00:00Z",
        driveMd5Checksum: "local_old_md5",
      },
      { fetchImpl: conflictFetch },
    );

    expect(conflictResult.status).toBe("conflict");
    if (conflictResult.status === "conflict") {
      expect(conflictResult.remoteFile.md5Checksum).toBe("remote_new_md5");
    }
    // Must abort before issuing PATCH
    expect(conflictFetch).toHaveBeenCalledTimes(1);

    // Force overwrite issues PATCH directly
    const forceFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        id: "drive_file_99",
        name: "nova.json",
        modifiedTime: "2026-04-16T09:05:00Z",
        md5Checksum: "forced_md5",
      }),
    );
    const forcedResult = await updateDriveProject(
      "drive_file_99",
      sampleProject,
      "tok_1",
      {
        driveModifiedTime: "2026-04-15T12:00:00Z",
        driveMd5Checksum: "local_old_md5",
      },
      { force: true, fetchImpl: forceFetch },
    );
    expect(forcedResult.status).toBe("updated");
    expect((forceFetch.mock.calls[0][1] as RequestInit).method).toBe("PATCH");
  });

  it("protects unsynced local edits and detects ID collisions when loading a Drive file (H4)", () => {
    const baseRecord: StoredProjectRecord = {
      id: sampleProject.project.id,
      title: sampleProject.project.title,
      data: sampleProject,
      updatedAt: "2026-04-15T12:00:00Z",
      syncStatus: "synced",
      driveFileId: "drive_file_99",
      driveModifiedTime: "2026-04-15T12:00:00Z",
      driveMd5Checksum: "md5_99",
    };

    // New local project -> save directly
    expect(evaluateDriveLoadAction(undefined, { id: "drive_file_99" })).toBe(
      "save",
    );

    // Linked and cleanly synced -> save directly
    expect(evaluateDriveLoadAction(baseRecord, { id: "drive_file_99" })).toBe(
      "save",
    );

    // Linked with pending local edits -> conflict modal required
    expect(
      evaluateDriveLoadAction(
        { ...baseRecord, syncStatus: "pending" },
        { id: "drive_file_99" },
      ),
    ).toBe("conflict");

    // Linked with existing conflict -> conflict modal required
    expect(
      evaluateDriveLoadAction(
        { ...baseRecord, syncStatus: "conflict" },
        { id: "drive_file_99" },
      ),
    ).toBe("conflict");

    // Unlinked local project sharing same project.id -> ID collision dialog
    expect(
      evaluateDriveLoadAction(
        { ...baseRecord, syncStatus: "local", driveFileId: null },
        { id: "drive_file_99" },
      ),
    ).toBe("id_collision");

    // Linked to a different Drive file -> ID collision dialog
    expect(
      evaluateDriveLoadAction(baseRecord, { id: "drive_file_other" }),
    ).toBe("id_collision");

    // Proactive GIS token expiration check (L11)
    expect(isDriveTokenExpired(null, 1_000_000)).toBe(false);
    expect(isDriveTokenExpired(1_100_000, 1_000_000)).toBe(false);
    expect(isDriveTokenExpired(1_020_000, 1_000_000)).toBe(true);
  });
});
