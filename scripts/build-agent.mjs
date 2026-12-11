import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(rootDir, "dist-agent");

await build({
  entryPoints: {
    "mcp-server": path.join(rootDir, "src/mcp/server.ts"),
    topgantt: path.join(rootDir, "src/cli/topgantt.ts"),
  },
  outdir: outDir,
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  outExtension: { ".js": ".mjs" },
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  sourcemap: false,
  minify: false,
});

console.log("Built TopGantt agent MCP server & CLI in dist-agent/");
