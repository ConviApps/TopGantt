import { describe, expect, it } from "vitest";
import { parseRenderFlags } from "./topgantt.ts";

describe("cli/topgantt — argument validation (M9)", () => {
  it("accepts valid --zoom and --theme flags and uses defaults cleanly", () => {
    expect(parseRenderFlags(["proj.json"], "month")).toEqual({
      outPath: undefined,
      zoom: "month",
      theme: "light",
    });

    expect(
      parseRenderFlags([
        "proj.json",
        "--out",
        "chart.svg",
        "--zoom",
        "quarter",
        "--theme",
        "dark",
      ]),
    ).toEqual({
      outPath: "chart.svg",
      zoom: "quarter",
      theme: "dark",
    });
  });

  it("rejects invalid --zoom or --theme flags with clear errors", () => {
    expect(() =>
      parseRenderFlags(["proj.json", "--zoom", "weeks"]),
    ).toThrowError(/Invalid --zoom "weeks"/);

    expect(() =>
      parseRenderFlags(["proj.json", "--theme", "sepia"]),
    ).toThrowError(/Invalid --theme "sepia"/);
  });
});
