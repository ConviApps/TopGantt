import fs from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { encodeProjectShareUrl } from "../src/services/shareUrl.ts";

const sampleProjectPath = path.resolve(
  process.cwd(),
  "fixtures/sample-project.json",
);

test.describe("TopGantt E2E Smoke Suite", () => {
  test("renders sample schedule, supports zoom/collapse/tooltip, collision modal, guarded delete, exports, and offline SW reload", async ({
    page,
    context,
  }) => {
    const pageErrors: string[] = [];
    const failedRequests: string[] = [];
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("requestfailed", (req) =>
      failedRequests.push(`${req.url()} (${req.failure()?.errorText})`),
    );
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    await page.goto("./");
    await expect(
      page.getByRole("heading", { name: /Nova Platform/i }),
    ).toBeVisible();

    // Verify keyboard-focusable bar opens TaskTooltip
    const kickoffBar = page
      .locator('[aria-label^="Task: Project Kickoff"]')
      .first();
    await kickoffBar.focus();
    await expect(page.getByRole("tooltip")).toContainText(
      "Project Kickoff & Scope Alignment",
    );
    await kickoffBar.blur();

    // Collapse & expand group
    await page
      .getByRole("button", { name: "Collapse 1. Discovery & Strategy" })
      .click();
    await expect(
      page.getByRole("button", { name: "Expand 1. Discovery & Strategy" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Expand 1. Discovery & Strategy" })
      .click();

    // Zoom controls + Fit
    await page.getByRole("button", { name: "Day", exact: true }).click();
    await page.getByRole("button", { name: "Month", exact: true }).click();
    await page.getByRole("button", { name: "Week", exact: true }).click();

    // Import collision modal -> Keep Both -> guarded Delete + Undo
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await page.getByRole("button", { name: "Load Sample Project" }).click();
    await expect(
      page.getByRole("dialog", { name: "Project ID Already Exists" }),
    ).toBeVisible();
    await page.getByRole("button", { name: /Keep Both/i }).click();
    await page.getByRole("button", { name: "Close import drawer" }).click();

    // Open Project Switcher, verify 2 projects, and test guarded delete + Undo
    await page.getByRole("button", { name: /Nova Platform/i }).click();
    await expect(page.getByText("Saved Projects (2)")).toBeVisible();
    await page
      .locator('button[aria-label^="Delete Nova Platform"]')
      .last()
      .click();
    await page
      .locator('button[aria-label^="Confirm delete Nova Platform"]')
      .last()
      .click();
    await expect(page.getByText(/Deleted project/)).toBeVisible();
    await page.getByRole("button", { name: "Undo", exact: true }).click();

    // Close Project Switcher if still open by pressing Escape
    await page.keyboard.press("Escape");

    // Export SVG, PNG, and Multi-Page Tiled Vector PDF
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const exportDialog = page.getByRole("dialog", {
      name: "Export Gantt Chart",
    });
    await expect(exportDialog).toBeVisible();

    await exportDialog.getByRole("button", { name: /Single-Sheet SVG/i }).click();
    const [svgDownload] = await Promise.all([
      page.waitForEvent("download"),
      exportDialog.getByRole("button", { name: "Download SVG" }).click(),
    ]);
    expect(svgDownload.suggestedFilename()).toMatch(/\.svg$/);
    const svgContent = await fs.readFile(await svgDownload.path(), "utf8");
    expect(svgContent).toContain("<svg");
    expect(svgContent).toContain(">LEGEND</text>");

    await exportDialog.getByRole("button", { name: /Single-Sheet PNG/i }).click();
    const [pngDownload] = await Promise.all([
      page.waitForEvent("download"),
      exportDialog.getByRole("button", { name: "Download PNG" }).click(),
    ]);
    expect(pngDownload.suggestedFilename()).toMatch(/\.png$/);

    await exportDialog
      .getByRole("button", { name: /Multi-Page Tiled PDF/i })
      .click();
    const [pdfDownload] = await Promise.all([
      page.waitForEvent("download"),
      exportDialog.getByRole("button", { name: "Download PDF" }).click(),
    ]);
    expect(pdfDownload.suggestedFilename()).toMatch(/\.pdf$/);

    await exportDialog.getByRole("button", { name: "Close", exact: true }).click();

    // Shared #data= URL opens as read-only preview without auto-overwriting IndexedDB
    const sampleProjectRaw = JSON.parse(
      await fs.readFile(sampleProjectPath, "utf8"),
    ) as {
      project: { title: string };
    };
    const share = await encodeProjectShareUrl(
      {
        ...sampleProjectRaw,
        project: {
          ...sampleProjectRaw.project,
          title: "Shared Preview Roadmap",
        },
      } as never,
      { baseUrl: "http://127.0.0.1:4173/TopGantt/", stripAvatars: true },
    );
    await page.goto(share.url);
    await expect(
      page.getByText(/read-only preview — not saved to your browser yet/i),
    ).toBeVisible();
    await page.getByRole("button", { name: "Close Preview" }).click();

    // Verify offline Service Worker caches app shell for full offline reload
    const swInfo = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) {
        return { supported: false };
      }
      const reg = await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) => {
          navigator.serviceWorker.addEventListener(
            "controllerchange",
            () => resolve(),
            { once: true },
          );
        });
      }
      const cacheKeys = await caches.keys();
      return {
        supported: true,
        active: Boolean(reg.active),
        controller: Boolean(navigator.serviceWorker.controller),
        cacheKeys,
      };
    });
    expect(swInfo.controller).toBe(true);
    await context.setOffline(true);
    await page.reload();
    const afterReload = await page.evaluate(() => ({
      href: location.href,
      text: document.body?.innerText?.slice(0, 300) ?? "",
    }));
    if (!/Nova Platform/i.test(afterReload.text)) {
      throw new Error(
        `Offline reload unexpected body (${afterReload.href}): ${afterReload.text} | swInfo=${JSON.stringify(swInfo)} | pageErrors=${JSON.stringify(pageErrors)} | consoleErrors=${JSON.stringify(consoleErrors)} | failed=${JSON.stringify(failedRequests)}`,
      );
    }
    await expect(
      page.getByRole("heading", { name: /Nova Platform/i }),
    ).toBeVisible();
    await context.setOffline(false);

    expect(pageErrors).toEqual([]);
  });
});
