import { describe, expect, it, vi } from "vitest";
import type { BitbucketClient, PullRequestDiff } from "../src/client.js";
import { createPullRequestTool } from "../src/tools/create_pr.js";
import { getPullRequestDiffTool } from "../src/tools/get_diff.js";
import { toolRegistry } from "../src/tools/index.js";
import {
  parseCreatePullRequestArgs,
  parsePullRequestArgs,
  parsePullRequestCommentArgs,
  parsePullRequestDiffArgs,
} from "../src/tools/types.js";

describe("tool registry", () => {
  it("contains both read-only pull request tools", () => {
    expect(Array.from(toolRegistry.keys())).toEqual([
      "get_pull_request",
      "get_pull_request_comments",
      "get_pull_request_commits",
      "get_pull_request_diff",
      "add_pull_request_comment",
      "create_pull_request",
    ]);
  });

  it("provides purpose, selection guidance, and constraints for every tool", () => {
    expect(toolRegistry.get("get_pull_request")?.description).toContain(
      "Use this first",
    );
    expect(toolRegistry.get("get_pull_request")?.description).toContain(
      "does not return file diffs",
    );

    expect(toolRegistry.get("get_pull_request_diff")?.description).toContain(
      "Use it for code review",
    );
    expect(toolRegistry.get("get_pull_request_diff")?.description).toContain(
      "truncated by configured size limits",
    );

    expect(toolRegistry.get("add_pull_request_comment")?.description).toContain(
      "Use only after identifying a specific, evidence-backed review finding",
    );
    expect(toolRegistry.get("add_pull_request_comment")?.description).toContain(
      "This changes Bitbucket",
    );

    expect(toolRegistry.get("get_pull_request_comments")?.description).toContain(
      "before assessing duplicate findings",
    );
    expect(toolRegistry.get("get_pull_request_comments")?.description).toContain(
      "incomplete when configured comment limits are reached",
    );

    expect(toolRegistry.get("get_pull_request_commits")?.description).toContain(
      "identify change provenance",
    );
    expect(toolRegistry.get("get_pull_request_commits")?.description).toContain(
      "incomplete when configured commit limits are reached",
    );

    expect(toolRegistry.get("create_pull_request")?.description).toContain(
      "Use after the source branch is pushed",
    );
    expect(toolRegistry.get("create_pull_request")?.description).toContain(
      "This changes Bitbucket",
    );
  });

});

describe("create pull request arguments", () => {
  const base = {
    workspace: "team",
    repository: "repo",
    source_branch: "bugfix/issue-1",
    destination_branch: "master",
    title: "Fix issue",
  };

  it("parses an optional description", () => {
    expect(parseCreatePullRequestArgs({
      ...base,
      description: "Correct the failing flow.",
    })).toEqual({
      ...base,
      description: "Correct the failing flow.",
    });
  });

  it("rejects missing branch data and unknown properties", () => {
    const withoutSource = Object.fromEntries(
      Object.entries(base).filter(([key]) => key !== "source_branch"),
    );
    expect(() => parseCreatePullRequestArgs(withoutSource))
      .toThrow("workspace, repository, source_branch, destination_branch, and title are required");
    expect(() => parseCreatePullRequestArgs({ ...base, unexpected: true }))
      .toThrow("Unknown tool argument: unexpected");
  });

  it("passes normalized input to the client", async () => {
    const createPullRequest = vi.fn().mockResolvedValue({ id: 12 });
    const client = { createPullRequest } as unknown as BitbucketClient;

    await createPullRequestTool.handle({ ...base, description: "Correct the failing flow." }, client);

    expect(createPullRequest).toHaveBeenCalledWith("team", "repo", {
      sourceBranch: "bugfix/issue-1",
      destinationBranch: "master",
      title: "Fix issue",
      description: "Correct the failing flow.",
    });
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

  it("rejects unknown or incomplete line placement arguments", () => {
    expect(() => parsePullRequestCommentArgs({
      ...base,
      file_path: "src/index.ts",
      line_side: "new",
    })).toThrow("line_side requires line and line_type");
    expect(() => parsePullRequestCommentArgs({
      ...base,
      unexpected: true,
    })).toThrow("Unknown tool argument: unexpected");
  });
});

describe("pull request arguments", () => {
  it("rejects unknown properties", () => {
    expect(() => parsePullRequestArgs({
      workspace: "team",
      repository: "repo",
      pull_request_id: 7,
      unexpected: true,
    })).toThrow("Unknown tool argument: unexpected");
  });
});

describe("pull request diff arguments", () => {
  it("normalizes optional ignore patterns", () => {
    expect(parsePullRequestDiffArgs({
      workspace: "team",
      repository: "repo",
      pull_request_id: 7,
      ignore_patterns: ["package-lock.json", "dist/"],
    }).ignore_patterns).toEqual(["**/package-lock.json", "dist/**"]);
  });

  it("rejects a non-array ignore_patterns value", () => {
    expect(() => parsePullRequestDiffArgs({
      workspace: "team",
      repository: "repo",
      pull_request_id: 7,
      ignore_patterns: "dist/**",
    })).toThrow("ignore_patterns must be an array of glob strings");
  });

  it("validates review controls and rejects unknown properties", () => {
    expect(parsePullRequestDiffArgs({
      workspace: " team ",
      repository: " repo ",
      pull_request_id: 7,
      path: "src/index.ts",
      context: 5,
      ignore_whitespace: true,
      renames: false,
    })).toMatchObject({
      workspace: "team",
      repository: "repo",
      path: "src/index.ts",
      context: 5,
      ignore_whitespace: true,
      renames: false,
    });
    expect(() => parsePullRequestDiffArgs({
      workspace: "team",
      repository: "repo",
      pull_request_id: 7,
      ignore_whitespaces: true,
    })).toThrow("Unknown tool argument: ignore_whitespaces");
  });

  it("returns matching text and structured MCP output", async () => {
    const diff: PullRequestDiff = {
      provider: "cloud",
      pull_request_id: 7,
      rawDiff: "diff",
      rawDiffBytes: 4,
      rawDiffSource: "provider_raw",
      files: [],
      filesStatus: { available: true, complete: true, returned: 0 },
      truncated: false,
    };
    const getPullRequestDiff = vi.fn().mockResolvedValue(diff);
    const client = { getPullRequestDiff } as unknown as BitbucketClient;

    const result = await getPullRequestDiffTool.handle({
      workspace: "team",
      repository: "repo",
      pull_request_id: 7,
    }, client);

    expect(getPullRequestDiffTool.outputSchema).toBeDefined();
    expect(result.structuredContent).toEqual(diff);
    expect(JSON.parse(result.content[0]?.type === "text" ? result.content[0].text : ""))
      .toEqual(diff);
  });
});
