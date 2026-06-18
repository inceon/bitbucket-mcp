import { describe, expect, it } from "vitest";
import { toolRegistry } from "../src/tools/index.js";
import { parsePullRequestCommentArgs } from "../src/tools/types.js";

describe("tool registry", () => {
  it("contains both read-only pull request tools", () => {
    expect(Array.from(toolRegistry.keys())).toEqual([
      "get_pull_request",
      "get_pull_request_diff",
      "add_pull_request_comment",
    ]);
  });
});

describe("pull request comment arguments", () => {
  const base = {
    workspace: "team",
    repository: "repo",
    pull_request_id: 7,
    comment: "Review note",
  };

  it("defaults added lines to the new diff side", () => {
    expect(parsePullRequestCommentArgs({
      ...base,
      file_path: "src/index.ts",
      line: 12,
      line_type: "added",
    })).toMatchObject({ line_side: "new" });
  });

  it("defaults removed lines to the old diff side", () => {
    expect(parsePullRequestCommentArgs({
      ...base,
      file_path: "src/index.ts",
      line: 12,
      line_type: "removed",
    })).toMatchObject({ line_side: "old" });
  });

  it("requires line and line_type together", () => {
    expect(() => parsePullRequestCommentArgs({
      ...base,
      file_path: "src/index.ts",
      line: 12,
    })).toThrow("line and line_type must be provided together");
  });

  it("rejects a diff side that conflicts with the line type", () => {
    expect(() => parsePullRequestCommentArgs({
      ...base,
      file_path: "src/index.ts",
      line: 12,
      line_type: "removed",
      line_side: "new",
    })).toThrow("removed lines must use line_side='old'");
  });
});
