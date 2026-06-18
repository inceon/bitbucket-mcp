import { describe, expect, it } from "vitest";
import { toolRegistry } from "../src/tools/index.js";

describe("tool registry", () => {
  it("contains both read-only pull request tools", () => {
    expect(Array.from(toolRegistry.keys())).toEqual([
      "get_pull_request",
      "get_pull_request_diff",
    ]);
  });
});
