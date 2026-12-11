<p align="center">
  <img src="public/icon-192.png" alt="TopGantt Logo" width="96" height="96" />
</p>

# TopGantt

**TopGantt** is a 100% client-side, offline-first **Gantt Chart Generator & Viewer** inspired by TeamGantt's clean split-pane UX. Import a structured JSON schedule and team photos, explore timelines interactively across Day / Week / Month / Quarter scales, optionally sync with a dedicated `My Drive/TopGantt/` folder, and export crisp SVG, high-DPI PNG, Multi-Page Tiled Vector PDF, or System Print charts.

**Live App:** [https://conviapps.github.io/TopGantt/](https://conviapps.github.io/TopGantt/)

---

## Features

- **Unified Deterministic Layout Engine:** A single pure TypeScript calculator (`src/engine/layout.ts`) drives both the interactive split-pane viewer and all vector/raster exporters.
- **Timezone-Naive Calendar Math:** All `YYYY-MM-DD` dates use integer UTC day indices (`src/engine/dateMath.ts`), making durations and DST transitions 100% immune to local timezone shifts.
- **Rich TeamGantt-Style Viewer:**
  - Resizable split-pane task tree + synchronized timeline scroll + rounded orthogonal dependency arrows (`FS`, `SS`, `FF`, `SF`) + group rollups + milestone diamonds.
  - Day / Week / Month / Quarter zoom, Fit-to-Screen, multi-select filters (Assignee, Group, Tag), instant search, Compact/Comfortable density, and Light/Dark mode.
- **Dual Avatar Pipeline & XSS Protection:**
  - Drag-and-drop a `.json` file alongside team photos (auto-matched by filename, stem, member ID, or slugified name) or upload individually in the **Team Roster** drawer.
  - Images are decoded and rasterized to `128×128` WebP/PNG Data URLs via offscreen `<canvas>` (eliminating SVG script payloads and tainted-canvas export failures).
- **Offline-First Storage & Data Safety:**
  - Persisted locally in IndexedDB via Dexie (with private-browsing fallback and multi-tab `BroadcastChannel` sync), offline Service Worker (`sw.js`), duplicate-ID collision dialog (`Keep Both` / `Replace` / `Cancel`), read-only `#data=` URL previews, and guarded project deletion with Undo.
- **High-Fidelity Export Pipeline:**
  - **Single-Sheet SVG**, **Single-Sheet PNG** (with browser pixel-limit guardrails), **Multi-Page Tiled Vector PDF** (lazy-loaded `jsPDF` + `svg2pdf.js` repeating left task columns and top calendar headers on every page), **Print / System PDF**, and **Self-Contained JSON**.
- **Cross-Project AI Agent Interfaces:**
  - Bundled stdio **MCP Server** (`topgantt-mcp`), standalone **CLI** (`topgantt`), distributable **Agent Skill** (`skills/topgantt/SKILL.md`), and compressed `#data=` share URLs.

---

## Quick Start

```bash
npm install
npm run dev       # http://localhost:5173/TopGantt/
```

### Other Commands

```bash
npm test          # Run Vitest unit tests
npm run lint      # Run ESLint across TypeScript & React files
npm run build     # Type-check (tsc -b) + Vite production build (dist/ + dist/sw.js)
npm run build:agent # Build standalone dist-agent/mcp-server.mjs & dist-agent/topgantt.mjs
npm run test:e2e  # Run Playwright browser smoke tests against Vite preview
```

Press **F5** in Antigravity IDE / VS Code to launch Vite and attach the browser debugger automatically (`.vscode/launch.json`).

---

## JSON Schema (`schemaVersion: "1.0"`)

See [docs/SCHEMA_SPEC.md](docs/SCHEMA_SPEC.md) for the full contract and [fixtures/sample-project-template.json](fixtures/sample-project-template.json) for a starter file, or generate one with the CLI:

```bash
npm run build:agent
node dist-agent/topgantt.mjs schema > my-roadmap.json
node dist-agent/topgantt.mjs validate my-roadmap.json
node dist-agent/topgantt.mjs render my-roadmap.json --out my-roadmap.svg
```

---

## Optional Google Drive Sync

To enable optional client-side Google Drive backup (`drive.file` scope only):
1. Copy `.env.example` to `.env.local` and set `VITE_GOOGLE_CLIENT_ID` (Web application OAuth Client ID with `http://localhost:5173` and your production origin authorized).
2. In GitHub repository settings, set the `VITE_GOOGLE_CLIENT_ID` repository variable for `.github/workflows/deploy.yml`.

---

## Documentation

- [AGENTS.md](AGENTS.md) — AI coding agent architecture & invariants
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Layout engine, viewer UX & export pipeline
- [docs/SCHEMA_SPEC.md](docs/SCHEMA_SPEC.md) — `schemaVersion: "1.0"` validation & security spec
- [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md) — IndexedDB safeguards & Google Drive v3 sync spec
- [docs/AGENT_GUIDE.md](docs/AGENT_GUIDE.md) — MCP server, CLI & `#data=` share URL guide
- [docs/ROADMAP.md](docs/ROADMAP.md) — Future enhancements & backlog

---

## License

[MIT](LICENSE)
