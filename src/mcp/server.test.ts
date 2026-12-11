import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import sampleProjectRaw from "../../fixtures/sample-project.json";
import { createTopGanttMcpServer } from "./server.ts";

describe("mcp/server — TopGantt MCP tools for cross-project AI agents", () => {
  it("lists and executes get_gantt_schema, validate_gantt_project, render_gantt_svg, and create_gantt_share_url", async () => {
    const server = createTopGanttMcpServer();
    const client = new Client({
      name: "test-client",
      version: "1.0.0",
    });

    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const tools = await client.listTools();
      expect(tools.tools.map((t) => t.name).sort()).toEqual([
        "create_gantt_share_url",
        "get_gantt_schema",
        "render_gantt_svg",
        "validate_gantt_project",
      ]);

      // 1. get_gantt_schema
      const schemaRes = await client.callTool({
        name: "get_gantt_schema",
        arguments: {},
      });
      const schemaText = (
        schemaRes.content as Array<{ type: string; text: string }>
      )[0].text;
      const schemaJson = JSON.parse(schemaText) as {
        schemaVersion: string;
        starterTemplate: unknown;
        jsonSchema?: Record<string, unknown>;
      };
      expect(schemaJson.schemaVersion).toBe("1.0");
      expect(schemaJson.starterTemplate).toBeDefined();
      expect(schemaJson.jsonSchema).toHaveProperty(
        "definitions.TopGanttProject",
      );

      // 2. validate_gantt_project (valid & invalid)
      const validRes = await client.callTool({
        name: "validate_gantt_project",
        arguments: { project: sampleProjectRaw },
      });
      expect(validRes.isError).toBeFalsy();
      const validPayload = JSON.parse(
        (validRes.content as Array<{ type: string; text: string }>)[0].text,
      ) as { valid: boolean; summary: { taskCount: number } };
      expect(validPayload.valid).toBe(true);
      expect(validPayload.summary.taskCount).toBe(16);

      const invalidRes = await client.callTool({
        name: "validate_gantt_project",
        arguments: { project: '{"schemaVersion":"2.0"}' },
      });
      expect(invalidRes.isError).toBe(true);

      // 3. render_gantt_svg writing to temp outputPath & jsonOutputPath
      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "topgantt-mcp-"));
      try {
        const svgOut = path.join(tempDir, "roadmap.svg");
        const jsonOut = path.join(tempDir, "roadmap.json");

        const renderRes = await client.callTool({
          name: "render_gantt_svg",
          arguments: {
            project: sampleProjectRaw,
            outputPath: svgOut,
            jsonOutputPath: jsonOut,
            zoom: "week",
            theme: "light",
          },
        });
        expect(renderRes.isError).toBeFalsy();

        const renderPayload = JSON.parse(
          (renderRes.content as Array<{ type: string; text: string }>)[0].text,
        ) as {
          valid: boolean;
          svgDimensions: { width: number; height: number };
          shareUrl: string;
        };
        expect(renderPayload.valid).toBe(true);
        expect(renderPayload.svgDimensions.width).toBeGreaterThan(300);
        expect(
          renderPayload.shareUrl.startsWith(
            "https://conviapps.github.io/TopGantt/#data=v1z.",
          ),
        ).toBe(true);

        const writtenSvg = await fs.readFile(svgOut, "utf8");
        expect(writtenSvg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(
          true,
        );
        const writtenJson = await fs.readFile(jsonOut, "utf8");
        expect(JSON.parse(writtenJson).project.id).toBe(
          "proj_nova_launch_2026",
        );
      } finally {
        await fs.rm(tempDir, { recursive: true, force: true });
      }

      // 4. create_gantt_share_url
      const shareRes = await client.callTool({
        name: "create_gantt_share_url",
        arguments: { project: sampleProjectRaw },
      });
      const sharePayload = JSON.parse(
        (shareRes.content as Array<{ type: string; text: string }>)[0].text,
      ) as { valid: boolean; url: string };
      expect(sharePayload.valid).toBe(true);
      expect(sharePayload.url).toContain("#data=v1z.");

      // 5. Rejects invalid dateRangeOverride and relative output paths (M9)
      const badRangeRes = await client.callTool({
        name: "render_gantt_svg",
        arguments: {
          project: sampleProjectRaw,
          dateRangeOverride: {
            startDate: "2026-02-30",
            endDate: "2026-03-01",
          },
        },
      });
      expect(badRangeRes.isError).toBe(true);

      const reversedRangeRes = await client.callTool({
        name: "render_gantt_svg",
        arguments: {
          project: sampleProjectRaw,
          dateRangeOverride: {
            startDate: "2026-05-01",
            endDate: "2026-04-01",
          },
        },
      });
      expect(reversedRangeRes.isError).toBe(true);

      const relativePathRes = await client.callTool({
        name: "render_gantt_svg",
        arguments: {
          project: sampleProjectRaw,
          outputPath: "relative/roadmap.svg",
        },
      });
      expect(relativePathRes.isError).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
