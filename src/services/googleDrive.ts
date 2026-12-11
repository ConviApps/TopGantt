import type { TopGanttProject } from "../engine/types.ts";
import {
  formatValidationIssue,
  validateProjectJson,
  type ValidationIssue,
} from "../engine/validator.ts";
import {
  loadUiPrefs,
  saveUiPrefs,
  slugifyProjectTitle,
  type StoredProjectRecord,
} from "./localDb.ts";

export const GOOGLE_DRIVE_SCOPE =
  "https://www.googleapis.com/auth/drive.file";
export const APP_FOLDER_NAME = "TopGantt";
export const APP_FOLDER_PROP_KEY = "appFolder";
export const APP_FOLDER_PROP_VALUE = "topgantt_root";

const GIS_SCRIPT_SRC = "https://accounts.google.com/gsi/client";
const DRIVE_FILES_API = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3/files";

export interface DriveFileMetadata {
  id: string;
  name: string;
  modifiedTime: string;
  md5Checksum?: string;
  appProperties?: Record<string, string>;
}

export interface DriveFolderInfo {
  id: string;
  name: string;
}

export interface ExpectedSyncMetadata {
  driveModifiedTime: string | null;
  driveMd5Checksum: string | null;
}

export type UpdateDriveProjectResult =
  | { status: "updated"; file: DriveFileMetadata }
  | { status: "conflict"; remoteFile: DriveFileMetadata };

export type DriveLoadAction = "save" | "conflict" | "id_collision";

/**
 * Determines how loading a Drive project should interact with an existing local record
 * that shares the same `project.id`:
 * - `"save"`: No local record, or local record is already cleanly synced to this exact Drive file.
 * - `"conflict"`: Local record is linked to this Drive file and has unsynced (`pending` / `conflict`) changes.
 * - `"id_collision"`: Local record has the same `project.id` but belongs to a different (or unlinked) project.
 */
export function evaluateDriveLoadAction(
  existingRecord: StoredProjectRecord | undefined,
  remoteFile: Pick<DriveFileMetadata, "id">,
): DriveLoadAction {
  if (!existingRecord) {
    return "save";
  }
  if (existingRecord.driveFileId === remoteFile.id) {
    if (
      existingRecord.syncStatus === "pending" ||
      existingRecord.syncStatus === "conflict"
    ) {
      return "conflict";
    }
    return "save";
  }
  return "id_collision";
}

export class DriveAuthExpiredError extends Error {
  constructor(
    message = "Google Drive session expired. Please reconnect Google Drive.",
  ) {
    super(message);
    this.name = "DriveAuthExpiredError";
  }
}

export class DriveNotFoundError extends Error {
  constructor(message = "Requested Google Drive resource was not found.") {
    super(message);
    this.name = "DriveNotFoundError";
  }
}

export class DriveApiError extends Error {
  public readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "DriveApiError";
    this.status = status;
  }
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (response: GisTokenResponse) => void;
            error_callback?: (error: { type: string; message?: string }) => void;
          }) => GisTokenClient;
          revoke?: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

export function getGoogleClientId(): string {
  const raw = import.meta.env?.VITE_GOOGLE_CLIENT_ID;
  if (typeof raw !== "string") {
    return "";
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "your-client-id.apps.googleusercontent.com") {
    return "";
  }
  return trimmed;
}

export const isDriveConfigured: boolean = getGoogleClientId().length > 0;

let gisLoadPromise: Promise<boolean> | null = null;
let cachedTokenClient: GisTokenClient | null = null;
let activeTokenListener: ((token: string, expiresAtMs: number | null) => void) | null = null;
let activeErrorListener: ((message: string) => void) | null = null;

export function isDriveTokenExpired(
  expiresAtMs: number | null,
  nowMs: number = Date.now(),
  skewMs: number = 30_000,
): boolean {
  if (expiresAtMs === null) {
    return false;
  }
  return nowMs + skewMs >= expiresAtMs;
}

/**
 * Sets callbacks invoked when Google Identity Services finishes issuing or failing an access token.
 */
export function setDriveAuthCallbacks(callbacks: {
  onToken: (token: string, expiresAtMs: number | null) => void;
  onError: (message: string) => void;
}): void {
  activeTokenListener = callbacks.onToken;
  activeErrorListener = callbacks.onError;
}

function initTokenClientIfReady(): GisTokenClient | null {
  if (cachedTokenClient) {
    return cachedTokenClient;
  }
  const clientId = getGoogleClientId();
  if (!clientId || typeof window === "undefined") {
    return null;
  }
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    return null;
  }
  cachedTokenClient = oauth2.initTokenClient({
    client_id: clientId,
    scope: GOOGLE_DRIVE_SCOPE,
    callback: (response) => {
      if (response.error) {
        activeErrorListener?.(
          response.error_description ||
            `Google OAuth error: ${response.error}`,
        );
        return;
      }
      if (response.access_token) {
        const expiresAtMs =
          typeof response.expires_in === "number" && response.expires_in > 0
            ? Date.now() + response.expires_in * 1000
            : null;
        activeTokenListener?.(response.access_token, expiresAtMs);
      }
    },
    error_callback: (err) => {
      activeErrorListener?.(
        err.message || `Google Sign-In failed (${err.type}).`,
      );
    },
  });
  return cachedTokenClient;
}

/**
 * Preloads the Google Identity Services script in the background so that subsequent
 * user clicks can invoke `requestAccessToken()` synchronously without breaking Safari/iOS
 * popup-blocker gesture rules.
 */
export function preloadGoogleIdentityServices(): Promise<boolean> {
  if (!isDriveConfigured || typeof document === "undefined") {
    return Promise.resolve(false);
  }
  if (initTokenClientIfReady()) {
    return Promise.resolve(true);
  }
  if (gisLoadPromise) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_SRC}"]`,
    );
    if (existing) {
      if (initTokenClientIfReady()) {
        resolve(true);
        return;
      }
      existing.addEventListener("load", () => {
        resolve(initTokenClientIfReady() !== null);
      });
      existing.addEventListener("error", () => resolve(false));
      return;
    }

    const script = document.createElement("script");
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      resolve(initTokenClientIfReady() !== null);
    };
    script.onerror = () => {
      gisLoadPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

/**
 * Triggers GIS `requestAccessToken()` SYNCHRONOUSLY inside a direct user click handler.
 * Never `await` before calling this function (Safari/iOS popup blocker safety).
 */
export function requestDriveAccessTokenSync(prompt = ""): boolean {
  const client = initTokenClientIfReady();
  if (!client) {
    void preloadGoogleIdentityServices();
    return false;
  }
  client.requestAccessToken(prompt ? { prompt } : undefined);
  return true;
}

/**
 * Revokes an access token via GIS when signing out.
 */
export function revokeDriveToken(accessToken: string | null): void {
  if (!accessToken || typeof window === "undefined") {
    return;
  }
  try {
    window.google?.accounts?.oauth2?.revoke?.(accessToken);
  } catch {
    // Ignore revoke errors on sign-out.
  }
}

export function getCachedDriveFolderId(
  storage?: Pick<Storage, "getItem">,
): string | null {
  return loadUiPrefs(storage).driveFolderId ?? null;
}

export function clearCachedDriveFolderId(
  storage?: Pick<Storage, "getItem" | "setItem">,
): void {
  saveUiPrefs({ driveFolderId: undefined }, storage);
}

async function parseDriveErrorMessage(res: Response): Promise<string> {
  try {
    const json = (await res.json()) as {
      error?: { message?: string };
    };
    if (json?.error?.message) {
      return json.error.message;
    }
  } catch {
    // Ignore non-JSON error bodies.
  }
  return `Google Drive API error (${res.status})`;
}

async function driveFetch(
  url: string,
  accessToken: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${accessToken}`);

  const response = await fetchImpl(url, {
    ...init,
    headers,
  });

  if (response.status === 401) {
    throw new DriveAuthExpiredError();
  }
  if (response.status === 404) {
    throw new DriveNotFoundError(await parseDriveErrorMessage(response));
  }
  if (!response.ok) {
    throw new DriveApiError(
      response.status,
      await parseDriveErrorMessage(response),
    );
  }

  return response;
}

/**
 * Builds a Google Drive `multipart/related` body with strict `\r\n` CRLF boundaries.
 */
export function buildMultipartRelatedBody(
  metadata: Record<string, unknown>,
  jsonContent: string,
  boundary = `topgantt_boundary_${Date.now().toString(36)}`,
): { contentType: string; body: string } {
  const crlf = "\r\n";
  const body =
    `--${boundary}${crlf}` +
    `Content-Type: application/json; charset=UTF-8${crlf}` +
    `${crlf}` +
    `${JSON.stringify(metadata)}${crlf}` +
    `--${boundary}${crlf}` +
    `Content-Type: application/json; charset=UTF-8${crlf}` +
    `${crlf}` +
    `${jsonContent}${crlf}` +
    `--${boundary}--${crlf}`;

  return {
    contentType: `multipart/related; boundary=${boundary}`,
    body,
  };
}

/**
 * Finds the dedicated visible `TopGantt` folder in Google Drive via
 * `appProperties: { appFolder: "topgantt_root" }`, or creates it if absent.
 * Caches `folderId` in `localStorage` and re-queries cleanly if cached ID returns 404.
 */
export async function findOrCreateAppFolder(
  accessToken: string,
  options: {
    forceRefresh?: boolean;
    fetchImpl?: typeof fetch;
    storage?: Pick<Storage, "getItem" | "setItem">;
  } = {},
): Promise<DriveFolderInfo> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const cachedId = !options.forceRefresh
    ? getCachedDriveFolderId(options.storage)
    : null;

  if (cachedId) {
    try {
      const checkUrl = `${DRIVE_FILES_API}/${encodeURIComponent(
        cachedId,
      )}?fields=id,name,trashed`;
      const checkRes = await driveFetch(checkUrl, accessToken, {}, fetchImpl);
      const folder = (await checkRes.json()) as {
        id: string;
        name: string;
        trashed?: boolean;
      };
      if (!folder.trashed) {
        return { id: folder.id, name: folder.name };
      }
      clearCachedDriveFolderId(options.storage);
    } catch (err) {
      if (err instanceof DriveNotFoundError) {
        clearCachedDriveFolderId(options.storage);
      } else {
        throw err;
      }
    }
  }

  const query = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and appProperties has { key='${APP_FOLDER_PROP_KEY}' and value='${APP_FOLDER_PROP_VALUE}' }`;
  const listParams = new URLSearchParams({
    q: query,
    fields: "files(id,name)",
  });
  const listRes = await driveFetch(
    `${DRIVE_FILES_API}?${listParams.toString()}`,
    accessToken,
    {},
    fetchImpl,
  );
  const listData = (await listRes.json()) as { files?: DriveFolderInfo[] };

  if (listData.files && listData.files.length > 0) {
    const existing = listData.files[0];
    saveUiPrefs({ driveFolderId: existing.id }, options.storage);
    return existing;
  }

  const createRes = await driveFetch(
    `${DRIVE_FILES_API}?fields=id,name`,
    accessToken,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({
        name: APP_FOLDER_NAME,
        mimeType: "application/vnd.google-apps.folder",
        appProperties: {
          [APP_FOLDER_PROP_KEY]: APP_FOLDER_PROP_VALUE,
        },
      }),
    },
    fetchImpl,
  );

  const created = (await createRes.json()) as DriveFolderInfo;
  saveUiPrefs({ driveFolderId: created.id }, options.storage);
  return created;
}

/**
 * Lists all TopGantt-managed JSON project files inside the dedicated `TopGantt` folder,
 * following `nextPageToken` until all pages are retrieved.
 */
export async function listDriveProjects(
  folderId: string,
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DriveFileMetadata[]> {
  const allFiles: DriveFileMetadata[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false and mimeType = 'application/json'`,
      fields:
        "nextPageToken,files(id,name,modifiedTime,md5Checksum,appProperties)",
      pageSize: "100",
    });
    if (pageToken) {
      params.set("pageToken", pageToken);
    }

    const res = await driveFetch(
      `${DRIVE_FILES_API}?${params.toString()}`,
      accessToken,
      {},
      fetchImpl,
    );
    const data = (await res.json()) as {
      nextPageToken?: string;
      files?: DriveFileMetadata[];
    };

    if (data.files) {
      allFiles.push(...data.files);
    }
    pageToken = data.nextPageToken;
  } while (pageToken);

  return allFiles.sort((a, b) =>
    b.modifiedTime.localeCompare(a.modifiedTime),
  );
}

/**
 * Downloads a JSON project file from Google Drive and validates it against `schemaVersion: "1.0"`.
 */
export async function downloadDriveProject(
  fileId: string,
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ project: TopGanttProject; warnings: ValidationIssue[] }> {
  const res = await driveFetch(
    `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`,
    accessToken,
    {},
    fetchImpl,
  );
  const rawText = await res.text();
  const validation = validateProjectJson(rawText);

  if (!validation.valid || !validation.data) {
    const summary = validation.errors
      .slice(0, 3)
      .map(formatValidationIssue)
      .join("; ");
    throw new Error(`Invalid TopGantt JSON in Drive file: ${summary}`);
  }

  return {
    project: validation.data,
    warnings: validation.warnings,
  };
}

/**
 * Creates a new TopGantt JSON file inside the dedicated `TopGantt` folder.
 */
export async function createDriveProject(
  folderId: string,
  project: TopGanttProject,
  accessToken: string,
  options: {
    filenameSuffix?: string;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<DriveFileMetadata> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const filename = `${slugifyProjectTitle(project.project.title)}${
    options.filenameSuffix ?? ""
  }.json`;

  const metadata = {
    name: filename,
    mimeType: "application/json",
    parents: [folderId],
    appProperties: {
      topganttProjectId: project.project.id,
    },
  };

  const { contentType, body } = buildMultipartRelatedBody(
    metadata,
    JSON.stringify(project, null, 2),
  );

  const res = await driveFetch(
    `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,modifiedTime,md5Checksum`,
    accessToken,
    {
      method: "POST",
      headers: {
        "Content-Type": contentType,
      },
      body,
    },
    fetchImpl,
  );

  return (await res.json()) as DriveFileMetadata;
}

/**
 * Updates an existing Drive JSON file with pre-upload conflict detection.
 * If remote `md5Checksum` or `modifiedTime` differs from `expectedSync`, aborts the
 * `PATCH` and returns `{ status: "conflict", remoteFile }` unless `force: true` is passed.
 */
export async function updateDriveProject(
  fileId: string,
  project: TopGanttProject,
  accessToken: string,
  expectedSync?: ExpectedSyncMetadata,
  options: {
    force?: boolean;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<UpdateDriveProjectResult> {
  const fetchImpl = options.fetchImpl ?? fetch;

  if (!options.force && expectedSync) {
    const metaRes = await driveFetch(
      `${DRIVE_FILES_API}/${encodeURIComponent(
        fileId,
      )}?fields=id,name,modifiedTime,md5Checksum`,
      accessToken,
      {},
      fetchImpl,
    );
    const remoteFile = (await metaRes.json()) as DriveFileMetadata;

    const md5Mismatch =
      Boolean(expectedSync.driveMd5Checksum) &&
      Boolean(remoteFile.md5Checksum) &&
      remoteFile.md5Checksum !== expectedSync.driveMd5Checksum;

    const timeMismatch =
      Boolean(expectedSync.driveModifiedTime) &&
      remoteFile.modifiedTime !== expectedSync.driveModifiedTime;

    if (md5Mismatch || timeMismatch) {
      return { status: "conflict", remoteFile };
    }
  }

  const filename = `${slugifyProjectTitle(project.project.title)}.json`;
  const metadata = {
    name: filename,
    mimeType: "application/json",
    appProperties: {
      topganttProjectId: project.project.id,
    },
  };

  const { contentType, body } = buildMultipartRelatedBody(
    metadata,
    JSON.stringify(project, null, 2),
  );

  const patchRes = await driveFetch(
    `${DRIVE_UPLOAD_API}/${encodeURIComponent(
      fileId,
    )}?uploadType=multipart&fields=id,name,modifiedTime,md5Checksum`,
    accessToken,
    {
      method: "PATCH",
      headers: {
        "Content-Type": contentType,
      },
      body,
    },
    fetchImpl,
  );

  const file = (await patchRes.json()) as DriveFileMetadata;
  return { status: "updated", file };
}
