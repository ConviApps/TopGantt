# TopGantt — Environment & Architecture Specification (`ENVIRONMENT.md`)

## 1. Core Constraints & Philosophy
* **Application Name:** TopGantt
* **Repository:** `https://github.com/ConviApps/TopGantt.git`
* **Production URL:** `https://conviapps.github.io/TopGantt/`
* **100% Client-Side Static Web App:** Zero backend servers, zero hosted databases, and zero server-side secrets.
* **Offline-First:** TopGantt must function completely offline using browser IndexedDB. Google Drive sync is strictly an optional cloud-persistence layer.
* **Generator & Viewer Model:** Generates a visual, TeamGantt-style Gantt chart from a structured JSON project file and user profile images.

---

## 2. Runtime & Hosting Environment

| Layer | Technology / Target | Configuration & Notes |
| :--- | :--- | :--- |
| **Build Tool** | Vite + React + TypeScript + Tailwind CSS | Configure `base: '/TopGantt/'` in `vite.config.ts` so all static assets resolve cleanly under GitHub Pages subpath hosting. |
| **Hosting** | GitHub Pages (`ConviApps/TopGantt`) | Automated static build & artifact deployment via GitHub Actions (`.github/workflows/deploy.yml`). Avoid server-dependent history URL routes; use single-page state or hash routing (`#/...`). |
| **Local Storage (Primary)** | **IndexedDB** (`dexie` or `idb`) | Stores full self-contained project JSON documents (including embedded Base64 avatars), Drive sync metadata, and project list. |
| **Local Storage (Preferences)** | `localStorage` (`topgantt_ui_prefs`) | Lightweight UI state only: zoom level, light/dark theme, row density, sidebar width, last opened project ID, and cached Drive folder ID. |
| **Cloud Sync (Optional)** | Google Drive REST API v3 | Direct browser-to-Drive JSON file sync inside a dedicated visible `TopGantt` folder. No desktop Drive app required. |
| **Authentication** | Google Identity Services (GIS) | Client-side OAuth 2.0 Token Model using public `VITE_GOOGLE_CLIENT_ID` (no client secret). |

---

## 3. Local Storage Architecture & Browser Safeguards

### IndexedDB Schema (`TopGanttDB`)
Store records in a `projects` object store keyed by `id`:
* `id`: string (UUID or `project.id`)
* `title`: string (indexed for fast listing/search)
* `data`: `TopGanttProject` (full validated JSON payload with embedded Base64 avatars)
* `updatedAt`: ISO-8601 timestamp (local last modified)
* `syncStatus`: `"local" | "synced" | "pending" | "conflict"`
* `driveFileId`: string | `null`
* `driveModifiedTime`: string | `null` (last synced Drive `modifiedTime`)
* `driveMd5Checksum`: string | `null` (last synced Drive `md5Checksum`)

### Mandatory Browser Safeguards
1. **Safari 7-Day Script Storage Eviction:** Call `navigator.storage?.persist?.()` silently on app boot. Display a clear, non-intrusive status badge (`Local Only — Export JSON or Connect Google Drive to back up`) whenever a project has not been synced to Drive. Optionally ship a minimal `manifest.webmanifest` so Safari users can pin TopGantt to their Dock/Home Screen.
2. **Private Browsing Fallback:** Firefox Private Browsing can reject `indexedDB.open()` with `InvalidStateError`, and other private windows wipe storage on close. Wrap DB initialization in `try/catch`; on failure, seamlessly switch to an in-memory `Map` adapter and display a dismissible banner: *"Private browsing detected: projects are kept for this session only. Export JSON to save your work."*
3. **Multi-Tab Race Prevention:** Broadcast `{ type: "PROJECT_UPDATED", projectId, updatedAt }` over `new BroadcastChannel("topgantt_sync")` whenever IndexedDB writes occur so any other open tab refreshes its project list or warns before overwriting stale state.

---

## 4. Google Drive Integration Specification

### Google Cloud Console Setup (Manual One-Time Owner Setup)
1. **Enable API:** Enable the **Google Drive API** in Google Cloud Console.
2. **OAuth Consent Screen:**
   * User Type: **External**.
   * **Scope (Non-Sensitive Only):** `https://www.googleapis.com/auth/drive.file`. Grants access *only* to folders and files created or explicitly opened by TopGantt. **Never** request the restricted full `drive` scope.
   * **Testing vs. Production:** During development, add up to 100 test emails under **Test Users**. Before public launch (to remove Google's "Unverified App" screen), submit for standard OAuth verification and link to TopGantt's hosted Privacy Policy page (`https://conviapps.github.io/TopGantt/privacy.html`).
3. **OAuth 2.0 Client ID:**
   * Application Type: **Web application**.
   * **Authorized JavaScript Origins** (exact origins — **no** `/TopGantt` path suffix):
     * `http://localhost:5173`
     * `https://conviapps.github.io`
   * Pass the Client ID to Vite via `VITE_GOOGLE_CLIENT_ID` (safe to bundle in frontend; never use or store a Client Secret).

### Dedicated Visible Google Drive Folder (`TopGantt`)
* **Folder Visibility:** Visible folder created in the user's **My Drive** (default name: `TopGantt`) so users can browse, organize, or share their `.json` project files directly.
* **Find-or-Create Lifecycle:**
  1. On sign-in, query Drive v3:
     `q = "mimeType = 'application/vnd.google-apps.folder' and trashed = false and appProperties has { key='appFolder' and value='topgantt_root' }"`
  2. Request explicit fields: `fields = "files(id, name)"`.
  3. If found, cache `folderId` locally.
  4. If not found (first-time login or permanently deleted folder), create a new folder in `My Drive` root with:
     * `name: "TopGantt"`
     * `mimeType: "application/vnd.google-apps.folder"`
     * `appProperties: { appFolder: "topgantt_root" }`
* **Rename & Move Resilience:** Because lookup uses `appProperties`, users can freely rename `TopGantt` or move it to `My Drive/Work/TopGantt` without breaking sync or spawning duplicate folders.
* **Scope Visibility Caveat (Surface in UI Help Tooltip):** Under `drive.file`, TopGantt can only see files **it created**. If a user manually drags an external `.json` file into `My Drive/TopGantt` via the Google Drive website, TopGantt cannot list it automatically—the user should import it via TopGantt's **Import JSON** button, which saves an app-managed copy into the folder.

### OAuth Popup, Token Lifecycle & Conflict Resolution
* **Safari/iOS Popup Blocker Rule:** Always invoke GIS `tokenClient.requestAccessToken()` **synchronously** inside the direct `onClick` handler of the Sign-In / Reconnect button. Never `await` an async operation before calling it.
* **Local-First Writes:** Every project save or avatar update commits to IndexedDB *first* and sets `syncStatus: "pending"`. An expired token must never cause lost data.
* **1-Hour Token Expiration (`401 Unauthorized`):** Client-side OAuth access tokens expire after ~1 hour (no silent refresh tokens without a backend). Catch `401` responses cleanly, preserve all local data, and show a non-blocking **"Session expired — Reconnect Google Drive"** button.
* **Drive API v3 Endpoints & Rules:**
  * **Create File:** `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,md5Checksum` with `parents: [folderId]` in the JSON metadata part (strictly `
` CRLF multipart boundaries).
  * **Update File:** `PATCH https://www.googleapis.com/upload/drive/v3/files/{fileId}?uploadType=multipart&fields=id,name,modifiedTime,md5Checksum`.
  * **List Projects:** `GET https://www.googleapis.com/drive/v3/files?q='{folderId}' in parents and trashed = false and mimeType = 'application/json'&fields=nextPageToken,files(id,name,modifiedTime,md5Checksum,appProperties)&pageSize=100` (loop until `nextPageToken` is absent).
  * **Download Project:** `GET https://www.googleapis.com/drive/v3/files/{fileId}?alt=media`.
* **Multi-Device Sync Conflict Detection:** Before issuing a `PATCH` update, fetch the file's current metadata (`fields=modifiedTime,md5Checksum`). If Drive's `md5Checksum` or `modifiedTime` differs from the record's last synced metadata in IndexedDB, pause the upload, set `syncStatus: "conflict"`, and open a **Sync Conflict Modal** letting the user choose:
  1. **Overwrite Cloud** (push local version)
  2. **Pull Cloud Version** (replace local with Drive copy)
  3. **Save as Conflict Copy** (create a new file in `TopGantt/` so neither version is lost)

---

## 5. Security & Operational Rules
* **No Secrets in Git:** Commit `.env.example` documenting `VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com`; never commit real private keys or client secrets.
* **Manual Portability Always Available:** TopGantt must always provide local **Import JSON** and **Export JSON** controls so users can back up and share charts without connecting Google Drive.
