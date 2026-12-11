# Using TopGantt from AI Agents Across Other Projects

TopGantt exposes **three cross-project interfaces** so AI agents in any workspace can generate validated Gantt charts for project planning:

1. **MCP Server (`topgantt`)** — Native tool calls (`get_gantt_schema`, `validate_gantt_project`, `render_gantt_svg`, `create_gantt_share_url`).
2. **Global Agent Skill (`skills/topgantt/SKILL.md`)** — Teaches agents the `schemaVersion: "1.0"` contract and workflow automatically.
3. **Live Web Viewer Auto-Import (`#data=...`)** — Opening `https://conviapps.github.io/TopGantt/#data=<compressed-payload>` loads, validates, and saves the project directly in the user's browser (100% client-side, zero backend).

---

## 1. Build the Agent Bundle

```bash
npm install
npm run build:agent
```

This generates:
- `dist-agent/mcp-server.mjs` (Stdio MCP server)
- `dist-agent/topgantt.mjs` (Standalone CLI)

---

## 2. Register Globally for Antigravity / MCP Clients

### Antigravity Global MCP (`~/.gemini/config/mcp_config.json`)

```json
{
  "mcpServers": {
    "topgantt": {
      "command": "node",
      "args": [
        "d:\\GitHub\\ConviApps\\TopGantt\\dist-agent\\mcp-server.mjs"
      ]
    }
  }
}
```

### Antigravity Global Skill (`~/.gemini/config/skills/topgantt/SKILL.md`)

Copy `skills/topgantt/SKILL.md` into `~/.gemini/config/skills/topgantt/SKILL.md` so every workspace automatically discovers the `topgantt` skill.

---

## 3. CLI Usage from Any Project

```bash
node "d:/GitHub/ConviApps/TopGantt/dist-agent/topgantt.mjs" schema > roadmap.json
node "d:/GitHub/ConviApps/TopGantt/dist-agent/topgantt.mjs" validate roadmap.json
node "d:/GitHub/ConviApps/TopGantt/dist-agent/topgantt.mjs" render roadmap.json --out roadmap.svg --zoom week --theme light
node "d:/GitHub/ConviApps/TopGantt/dist-agent/topgantt.mjs" url roadmap.json
```
