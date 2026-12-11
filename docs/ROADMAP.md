# TopGantt — Future Improvements & Technical Roadmap (`ROADMAP.md`)

> Most `v1.0.0` engineering, export, offline PWA, accessibility, and CI/E2E items are complete. This file tracks optional `v1.1+` enhancements and external deployment tasks.

---

## 1. External / Operational Checklist

* **Google Cloud Console Public OAuth Verification:** Before opening Drive sync beyond the 100-user Testing cap, submit the OAuth consent screen (`drive.file` scope) in Google Cloud Console linking to `https://conviapps.github.io/TopGantt/privacy.html`, and ensure `VITE_GOOGLE_CLIENT_ID` is set in the GitHub repository variables.
* **Optional npm Publishing:** Set `"private": false` in `package.json` if publishing the `topgantt` CLI and `topgantt-mcp` server to npm so external AI agents can run them via `npx`.

---

## 2. Optional `v1.1+` Enhancements (Within Read-Only Viewer Scope)

| ID | Area | Proposal |
| :--- | :--- | :--- |
| **L2** | Cross-type dependency cycles (`src/engine/validator.ts`) | Currently all directed dependency cycles are rejected. Optionally allow logically valid mixed-anchor pairs (`A --SS--> B` + `B --FF--> A`) while still rejecting `FS` contradictions. |
| **L12** | Dynamic sample dates (`src/App.tsx`) | Shift `fixtures/sample-project.json` dates relative to today on first-run browser seeding (keeping the raw fixture static for deterministic unit tests). |
| **F1** | Large-schedule virtualization (`src/components/GanttViewer.tsx`) | Add row virtualization for `500+` task schedules so DOM node count stays constant while scrolling. |
| **F2** | Critical-path & overdue highlighting | Optional read-only toolbar toggles to highlight longest dependency chains (critical path) and tasks past `todayDate` with `progress < 100`. |
| **F3** | Baseline variance overlay | Support optional `baselineStartDate` / `baselineEndDate` on `Task` rendered as subtle reference bars underneath actual schedule bars. |
| **F4** | Locale-aware calendar headers (`src/engine/dateMath.ts`) | Add an optional `locale` setting backed by `Intl.DateTimeFormat` for localized month and weekday labels. |
