import { describe, expect, it, vi } from "vitest";
import { BitbucketClient, type FetchFunction } from "../src/client.js";
import type { BitbucketConfig } from "../src/config.js";

function config(overrides: Partial<BitbucketConfig> = {}): BitbucketConfig {
  return {
    url: "https://api.bitbucket.org",
    token: "secret-token",
    authType: "bearer",
    maxDiffBytes: 1_000_000,
    maxDiffInputBytes: 10_000_000,
    maxJsonBytes: 10_000_000,
    maxDiffFiles: 5_000,
    maxDiffPages: 100,
    requestTimeoutMs: 30_000,
    enableWriteTools: false,
    ignorePatterns: [],
    ...overrides,
  };
}

function serverDiff(truncated = false): object {
  return {
    diffs: [{
      source: { toString: "a.txt" },
      destination: { toString: "a.txt" },
      hunks: [{
        sourceLine: 1,
        sourceSpan: 1,
        destinationLine: 1,
        destinationSpan: 1,
        segments: [
          { type: "REMOVED", lines: [{ line: "old" }] },
          { type: "ADDED", lines: [{ line: "new" }] },
        ],
      }],
      truncated,
    }],
  };
}

function cloudFile(path: string, status = "modified", oldPath?: string): object {
  return {
    status,
    new: { path },
    ...(oldPath === undefined ? {} : { old: { path: oldPath } }),
  };
}

function serverFile(path: string, type = "MODIFY", oldPath?: string): object {
  return {
    type,
    path: { toString: path },
    ...(oldPath === undefined ? {} : { srcPath: { toString: oldPath } }),
  };
}

describe("BitbucketClient", () => {
  it.each([
    ["https://api.bitbucket.org", "https://api.bitbucket.org/2.0"],
    ["https://bitbucket.org/2.0/", "https://api.bitbucket.org/2.0"],
    ["https://api.bitbucket.org/2.0/2.0", "https://api.bitbucket.org/2.0"],
  ])("normalizes Cloud URL %s", (url, expected) => {
    expect(new BitbucketClient(config({ url })).baseUrl).toBe(expected);
  });

  it.each([
    ["https://bitbucket.example.com", "https://bitbucket.example.com/rest/api/1.0"],
    ["https://bitbucket.example.com/bitbucket", "https://bitbucket.example.com/bitbucket/rest/api/1.0"],
    [
      "https://bitbucket.example.com/bitbucket/rest/api/1.0/",
      "https://bitbucket.example.com/bitbucket/rest/api/1.0",
    ],
  ])("normalizes Server URL %s", (url, expected) => {
    expect(new BitbucketClient(config({ url })).baseUrl).toBe(expected);
  });

  it("sends bearer authentication by default", async () => {
    const fetchMock = vi.fn<FetchFunction>().mockResolvedValue(
      new Response(JSON.stringify({ id: 12 }), { status: 200 }),
    );
    const client = new BitbucketClient(config(), fetchMock);

    await client.getPullRequest("team", "repo", 12);

    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("Authorization"))
      .toBe("Bearer secret-token");
  });

  it("sends basic authentication when configured", async () => {
    const fetchMock = vi.fn<FetchFunction>().mockResolvedValue(
      new Response(JSON.stringify({ id: 12 }), { status: 200 }),
    );
    const client = new BitbucketClient(
      config({ authType: "basic", username: "alice" }),
      fetchMock,
    );

    await client.getPullRequest("team", "repo", 12);

    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("Authorization"))
      .toBe(`Basic ${Buffer.from("alice:secret-token").toString("base64")}`);
  });

  it("calls the Cloud pull request path", async () => {
    const fetchMock = vi.fn<FetchFunction>().mockResolvedValue(
      new Response(JSON.stringify({ id: 42 }), { status: 200 }),
    );
    const client = new BitbucketClient(config(), fetchMock);

    await client.getPullRequest("my workspace", "repo-name", 42);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://api.bitbucket.org/2.0/repositories/my%20workspace/repo-name/pullrequests/42",
    );
  });

  it("calls the Server diff and changes paths", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response(JSON.stringify(serverDiff()), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ values: [serverFile("a.txt")] }), { status: 200 }),
      );
    const client = new BitbucketClient(
      config({ url: "https://bitbucket.example.com/bitbucket" }),
      fetchMock,
    );

    const result = await client.getPullRequestDiff("PROJ", "repo", 9);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://bitbucket.example.com/bitbucket/rest/api/1.0/projects/PROJ/repos/repo/pull-requests/9/diff",
      "https://bitbucket.example.com/bitbucket/rest/api/1.0/projects/PROJ/repos/repo/pull-requests/9/changes",
    ]);
    expect(result).toMatchObject({
      provider: "server",
      pull_request_id: 9,
      rawDiffSource: "server_structured",
      truncated: false,
    });
    expect(result.rawDiff).toBe(
      "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1,1 +1,1 @@\n-old\n+new\n",
    );
    expect(result.files).toEqual([{ path: "a.txt", status: "modified" }]);
  });

  it("returns Server diffs when binary or asset entries omit hunks", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        diffs: [
          {
            source: { toString: "a.txt" },
            destination: { toString: "a.txt" },
            hunks: [{
              sourceLine: 1,
              sourceSpan: 1,
              destinationLine: 1,
              destinationSpan: 1,
              segments: [
                { type: "REMOVED", lines: [{ line: "old" }] },
                { type: "ADDED", lines: [{ line: "new" }] },
              ],
            }],
          },
          {
            source: { toString: "logo.png" },
            destination: { toString: "logo.png" },
            binary: true,
          },
          {
            destination: { toString: "empty-directory/.gitkeep" },
          },
        ],
      }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({
          values: [
            serverFile("a.txt"),
            serverFile("logo.png"),
            serverFile("empty-directory/.gitkeep", "ADD"),
          ],
        }), { status: 200 }),
      );
    const client = new BitbucketClient(
      config({ url: "https://bitbucket.example.com" }),
      fetchMock,
    );

    const result = await client.getPullRequestDiff("PROJ", "repo", 9);

    expect(result.rawDiff).toContain("@@ -1,1 +1,1 @@\n-old\n+new\n");
    expect(result.rawDiff).toContain("Binary files a/logo.png and b/logo.png differ\n");
    expect(result.rawDiff).toContain(
      "diff --git a/empty-directory/.gitkeep b/empty-directory/.gitkeep\n",
    );
  });

  it("filters normalized Server diffs and reports provider truncation", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response(JSON.stringify(serverDiff(true)), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ values: [serverFile("a.txt")] }), { status: 200 }),
      );
    const client = new BitbucketClient(
      config({ url: "https://bitbucket.example.com" }),
      fetchMock,
    );

    const result = await client.getPullRequestDiff("PROJ", "repo", 9, ["a.txt"]);

    expect(result).toMatchObject({
      rawDiff: "",
      rawDiffSource: "server_structured",
      files: [],
      truncated: true,
      truncationReason: "provider_limit",
      ignored: {
        files: ["a.txt"],
        rawDiffFiltered: true,
      },
    });
  });

  it("calls the Cloud diff and diffstat paths", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response("diff content", { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ values: [cloudFile("src/a.ts")] }), { status: 200 }),
      );
    const client = new BitbucketClient(config(), fetchMock);

    const result = await client.getPullRequestDiff("team", "repo", 7);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://api.bitbucket.org/2.0/repositories/team/repo/pullrequests/7/diff",
      "https://api.bitbucket.org/2.0/repositories/team/repo/pullrequests/7/diffstat",
    ]);
    expect(result).toMatchObject({ provider: "cloud", pull_request_id: 7, truncated: false });
    expect(result.files).toEqual([{ path: "src/a.ts", status: "modified" }]);
  });

  it("normalizes renamed files to compact metadata", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response("diff", { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [cloudFile("src/new.ts", "renamed", "src/old.ts")],
      }), { status: 200 }));
    const client = new BitbucketClient(config(), fetchMock);

    const result = await client.getPullRequestDiff("team", "repo", 7);

    expect(result.files).toEqual([{
      path: "src/new.ts",
      status: "renamed",
      oldPath: "src/old.ts",
    }]);
  });

  it("truncates diffs without splitting a UTF-8 character", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response("ab€z", { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ values: [] }), { status: 200 }));
    const client = new BitbucketClient(config({ maxDiffBytes: 4 }), fetchMock);

    const result = await client.getPullRequestDiff("team", "repo", 7);

    expect(result.rawDiff).toBe("ab");
    expect(result.truncated).toBe(true);
    expect(Buffer.byteLength(result.rawDiff, "utf8")).toBeLessThanOrEqual(4);
  });

  it("applies configured and per-call ignore patterns before truncation", async () => {
    const rawDiff = [
      "diff --git a/package-lock.json b/package-lock.json\n--- a/package-lock.json\n+++ b/package-lock.json\n@@ -1 +1 @@\n-old\n+new\n",
      "diff --git a/src/view.snap b/src/view.snap\n--- a/src/view.snap\n+++ b/src/view.snap\n@@ -1 +1 @@\n-old\n+new\n",
      "diff --git a/src/index.ts b/src/index.ts\n--- a/src/index.ts\n+++ b/src/index.ts\n@@ -1 +1 @@\n-old\n+new\n",
    ].join("");
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response(rawDiff, { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ values: [
        cloudFile("package-lock.json"),
        cloudFile("src/view.snap"),
        cloudFile("src/index.ts"),
      ] }), { status: 200 }));
    const client = new BitbucketClient(
      config({ ignorePatterns: ["package-lock.json"] }),
      fetchMock,
    );

    const result = await client.getPullRequestDiff("team", "repo", 7, ["**/*.snap"]);

    expect(result.rawDiff).toContain("src/index.ts");
    expect(result.rawDiff).not.toContain("package-lock.json");
    expect(result.rawDiff).not.toContain("src/view.snap");
    expect(result.files).toEqual([{ path: "src/index.ts", status: "modified" }]);
    expect(result.ignored).toEqual({
      patterns: ["**/package-lock.json", "**/*.snap"],
      files: ["package-lock.json", "src/view.snap"],
      rawDiffFiltered: true,
    });
  });

  it("follows Cloud diffstat next links and reports complete files", async () => {
    const next = "https://api.bitbucket.org/2.0/repositories/team/repo/diffstat/revisions?page=2";
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response("diff", { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [cloudFile("src/one.ts")],
        next,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [],
      }), { status: 200 }));
    const client = new BitbucketClient(config(), fetchMock);

    const result = await client.getPullRequestDiff("team", "repo", 7);

    expect(fetchMock.mock.calls[2]?.[0]).toBe(next);
    expect(result.files).toHaveLength(1);
    expect(result.filesStatus).toEqual({
      available: true,
      complete: true,
      returned: 1,
    });
  });

  it("follows Server changes cursors", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response(JSON.stringify(serverDiff()), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [serverFile("one.ts")],
        isLastPage: false,
        nextPageStart: 25,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [serverFile("two.ts")],
        isLastPage: true,
      }), { status: 200 }));
    const client = new BitbucketClient(
      config({ url: "https://bitbucket.example.com/bitbucket" }),
      fetchMock,
    );

    const result = await client.getPullRequestDiff("PROJ", "repo", 9);

    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      "https://bitbucket.example.com/bitbucket/rest/api/1.0/projects/PROJ/repos/repo/pull-requests/9/changes?start=25",
    );
    expect(result.filesStatus).toMatchObject({ complete: true, returned: 2 });
  });

  it("marks structured files incomplete at the configured file limit", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response("diff", { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [cloudFile("one.ts", "one"), cloudFile("two.ts", "two")],
      }), { status: 200 }));
    const client = new BitbucketClient(config({ maxDiffFiles: 1 }), fetchMock);

    const result = await client.getPullRequestDiff("team", "repo", 7);

    expect(result.files).toEqual([{ path: "one.ts", status: "one" }]);
    expect(result.filesStatus).toEqual({
      available: true,
      complete: false,
      returned: 1,
      reason: "max_files",
    });
  });

  it("marks structured files incomplete at the configured page limit", async () => {
    const next = "https://api.bitbucket.org/2.0/repositories/team/repo/diffstat/revisions?page=2";
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response("diff", { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [cloudFile("one.ts", "one")],
        next,
      }), { status: 200 }));
    const client = new BitbucketClient(config({ maxDiffPages: 1 }), fetchMock);

    const result = await client.getPullRequestDiff("team", "repo", 7);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.filesStatus).toEqual({
      available: true,
      complete: false,
      returned: 1,
      reason: "max_pages",
    });
  });

  it("reports an unavailable changed-file endpoint only for HTTP 404", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response("diff", { status: 200 }))
      .mockResolvedValueOnce(new Response("not found", { status: 404 }));
    const client = new BitbucketClient(config(), fetchMock);

    const result = await client.getPullRequestDiff("team", "repo", 7);

    expect(result.files).toBeUndefined();
    expect(result.filesStatus).toEqual({
      available: false,
      complete: false,
      returned: 0,
      reason: "unsupported",
    });
  });

  it.each([403, 429, 500])("propagates changed-file HTTP %s failures", async (status) => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response("diff", { status: 200 }))
      .mockResolvedValueOnce(new Response("failed", { status }));
    const client = new BitbucketClient(config(), fetchMock);

    await expect(client.getPullRequestDiff("team", "repo", 7))
      .rejects.toThrow(`HTTP ${status}`);
  });

  it("propagates malformed changed-file JSON", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response("diff", { status: 200 }))
      .mockResolvedValueOnce(new Response("{", { status: 200 }));
    const client = new BitbucketClient(config(), fetchMock);

    await expect(client.getPullRequestDiff("team", "repo", 7)).rejects.toBeInstanceOf(SyntaxError);
  });

  it("bounds changed-file JSON responses", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response("diff", { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ values: [] }), { status: 200 }));
    const client = new BitbucketClient(config({ maxJsonBytes: 5 }), fetchMock);

    await expect(client.getPullRequestDiff("team", "repo", 7))
      .rejects.toThrow("JSON response exceeded 5 bytes");
  });

  it("propagates changed-file transport failures", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response("diff", { status: 200 }))
      .mockRejectedValueOnce(new Error("connection reset"));
    const client = new BitbucketClient(config(), fetchMock);

    await expect(client.getPullRequestDiff("team", "repo", 7))
      .rejects.toThrow("connection reset");
  });

  it("bounds streamed input without splitting UTF-8", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response("ab€z", { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ values: [] }), { status: 200 }));
    const client = new BitbucketClient(
      config({ maxDiffBytes: 4, maxDiffInputBytes: 4 }),
      fetchMock,
    );

    const result = await client.getPullRequestDiff("team", "repo", 7);

    expect(result).toMatchObject({
      rawDiff: "ab",
      rawDiffBytes: 2,
      truncated: true,
      truncationReason: "input_limit",
    });
  });

  it("maps Cloud review controls to documented query parameters", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response("diff", { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ values: [] }), { status: 200 }));
    const client = new BitbucketClient(config(), fetchMock);

    await client.getPullRequestDiff("team", "repo", 7, {
      path: "src/a file.ts",
      context: 8,
      ignoreWhitespace: true,
      renames: false,
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://api.bitbucket.org/2.0/repositories/team/repo/pullrequests/7/diff?path=src%2Fa+file.ts&context=8&ignore_whitespace=true&renames=false",
    );
  });

  it("maps Server review controls and supports path-scoped diffs", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response(JSON.stringify(serverDiff()), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ values: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(serverDiff()), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [serverFile("src/a file.ts"), serverFile("src/other.ts")],
      }), { status: 200 }));
    const client = new BitbucketClient(
      config({ url: "https://bitbucket.example.com" }),
      fetchMock,
    );

    await client.getPullRequestDiff("PROJ", "repo", 9, {
      context: 4,
      ignoreWhitespace: true,
    });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://bitbucket.example.com/rest/api/1.0/projects/PROJ/repos/repo/pull-requests/9/diff?contextLines=4&whitespace=ignore-all",
    );
    const scopedResult = await client.getPullRequestDiff(
      "PROJ",
      "repo",
      9,
      { path: "src/a file.ts" },
    );
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      "https://bitbucket.example.com/rest/api/1.0/projects/PROJ/repos/repo/pull-requests/9/diff/src%2Fa%20file.ts",
    );
    expect(scopedResult.files).toEqual([
      { path: "src/a file.ts", status: "modified" },
    ]);
    await expect(client.getPullRequestDiff("PROJ", "repo", 9, { renames: true }))
      .rejects.toThrow("supported only for Bitbucket Cloud");
  });

  it("collects comments from paginated Server pull request activities", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [
          { action: "COMMENTED", comment: { id: 1, text: "First" } },
          { action: "APPROVED" },
        ],
        isLastPage: false,
        nextPageStart: 100,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [{ action: "COMMENTED", comment: { id: 2, text: "Second" } }],
        isLastPage: true,
      }), { status: 200 }));
    const client = new BitbucketClient(
      config({ url: "https://bitbucket.example.com/bitbucket" }),
      fetchMock,
    );

    const result = await client.getPullRequestComments("PROJ", "repo", 9);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://bitbucket.example.com/bitbucket/rest/api/1.0/projects/PROJ/repos/repo/pull-requests/9/activities?limit=100",
      "https://bitbucket.example.com/bitbucket/rest/api/1.0/projects/PROJ/repos/repo/pull-requests/9/activities?limit=100&start=100",
    ]);
    expect(result).toEqual({
      provider: "server",
      pull_request_id: 9,
      comments: [{ id: 1, text: "First" }, { id: 2, text: "Second" }],
      commentsStatus: { complete: true, returned: 2 },
    });
  });

  it("follows Cloud pull request comment continuation links", async () => {
    const next = "https://api.bitbucket.org/2.0/repositories/team/repo/pullrequests/7/comments?page=2";
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [{ id: 1, content: { raw: "First" } }],
        next,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [{ id: 2, content: { raw: "Second" } }],
      }), { status: 200 }));
    const client = new BitbucketClient(config(), fetchMock);

    const result = await client.getPullRequestComments("team", "repo", 7);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://api.bitbucket.org/2.0/repositories/team/repo/pullrequests/7/comments?pagelen=100",
      next,
    ]);
    expect(result.commentsStatus).toEqual({ complete: true, returned: 2 });
  });

  it("bounds pull request comments at the configured count", async () => {
    const fetchMock = vi.fn<FetchFunction>().mockResolvedValue(new Response(JSON.stringify({
      values: [
        { action: "COMMENTED", comment: { id: 1 } },
        { action: "COMMENTED", comment: { id: 2 } },
      ],
      isLastPage: false,
      nextPageStart: 100,
    }), { status: 200 }));
    const client = new BitbucketClient(
      config({ url: "https://bitbucket.example.com", maxCommentCount: 1 }),
      fetchMock,
    );

    const result = await client.getPullRequestComments("PROJ", "repo", 9);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      comments: [{ id: 1 }],
      commentsStatus: { complete: false, returned: 1, reason: "max_comments" },
    });
  });

  it("collects paginated Server pull request commits", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [{ id: "abc123", message: "First" }],
        isLastPage: false,
        nextPageStart: 100,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [{ id: "def456", message: "Second" }],
        isLastPage: true,
      }), { status: 200 }));
    const client = new BitbucketClient(
      config({ url: "https://bitbucket.example.com/bitbucket" }),
      fetchMock,
    );

    const result = await client.getPullRequestCommits("PROJ", "repo", 9);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://bitbucket.example.com/bitbucket/rest/api/1.0/projects/PROJ/repos/repo/pull-requests/9/commits?limit=100",
      "https://bitbucket.example.com/bitbucket/rest/api/1.0/projects/PROJ/repos/repo/pull-requests/9/commits?limit=100&start=100",
    ]);
    expect(result).toEqual({
      provider: "server",
      pull_request_id: 9,
      commits: [{ id: "abc123", message: "First" }, { id: "def456", message: "Second" }],
      commitsStatus: { complete: true, returned: 2 },
    });
  });

  it("follows Cloud pull request commit continuation links", async () => {
    const next = "https://api.bitbucket.org/2.0/repositories/team/repo/pullrequests/7/commits?page=2";
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [{ hash: "abc123" }],
        next,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        values: [{ hash: "def456" }],
      }), { status: 200 }));
    const client = new BitbucketClient(config(), fetchMock);

    const result = await client.getPullRequestCommits("team", "repo", 7);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://api.bitbucket.org/2.0/repositories/team/repo/pullrequests/7/commits?pagelen=100",
      next,
    ]);
    expect(result.commitsStatus).toEqual({ complete: true, returned: 2 });
  });

  it("bounds pull request commits at the configured count", async () => {
    const fetchMock = vi.fn<FetchFunction>().mockResolvedValue(new Response(JSON.stringify({
      values: [{ id: "abc123" }, { id: "def456" }],
      isLastPage: false,
      nextPageStart: 100,
    }), { status: 200 }));
    const client = new BitbucketClient(
      config({ url: "https://bitbucket.example.com", maxCommitCount: 1 }),
      fetchMock,
    );

    const result = await client.getPullRequestCommits("PROJ", "repo", 9);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      commits: [{ id: "abc123" }],
      commitsStatus: { complete: false, returned: 1, reason: "max_commits" },
    });
  });

  it("times out requests with a clear endpoint error", async () => {
    const fetchMock = vi.fn<FetchFunction>((_input, init) => {
      const { promise, reject } = Promise.withResolvers<Response>();
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      return promise;
    });
    const client = new BitbucketClient(config({ requestTimeoutMs: 5 }), fetchMock);

    await expect(client.getPullRequestDiff("team", "repo", 7))
      .rejects.toThrow("timed out after 5ms");
  });

  it("creates a Cloud pull request with branch names", async () => {
    const fetchMock = vi.fn<FetchFunction>().mockResolvedValue(
      new Response(JSON.stringify({ id: 95 }), { status: 201 }),
    );
    const client = new BitbucketClient(config({ enableWriteTools: true }), fetchMock);

    await client.createPullRequest("team", "repo", {
      sourceBranch: "bugfix/issue-1",
      destinationBranch: "master",
      title: "Fix issue",
      description: "Correct the failing flow.",
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://api.bitbucket.org/2.0/repositories/team/repo/pullrequests",
    );
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({
      title: "Fix issue",
      description: "Correct the failing flow.",
      source: { branch: { name: "bugfix/issue-1" } },
      destination: { branch: { name: "master" } },
    }));
  });

  it("creates a Server pull request with branch refs", async () => {
    const fetchMock = vi.fn<FetchFunction>().mockResolvedValue(
      new Response(JSON.stringify({ id: 96 }), { status: 201 }),
    );
    const client = new BitbucketClient(
      config({ url: "https://bitbucket.example.com", enableWriteTools: true }),
      fetchMock,
    );

    await client.createPullRequest("PROJ", "repo", {
      sourceBranch: "bugfix/issue-1",
      destinationBranch: "master",
      title: "Fix issue",
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://bitbucket.example.com/rest/api/1.0/projects/PROJ/repos/repo/pull-requests",
    );
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({
      title: "Fix issue",
      fromRef: { id: "refs/heads/bugfix/issue-1" },
      toRef: { id: "refs/heads/master" },
    }));
  });

  it("rejects pull request creation unless write tools are explicitly enabled", async () => {
    const fetchMock = vi.fn<FetchFunction>();
    const client = new BitbucketClient(config(), fetchMock);

    await expect(client.createPullRequest("team", "repo", {
      sourceBranch: "bugfix/issue-1",
      destinationBranch: "master",
      title: "Fix issue",
    })).rejects.toThrow("BITBUCKET_ENABLE_WRITE_TOOLS=true");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("creates a Cloud pull request comment with Cloud's request shape", async () => {
    const fetchMock = vi.fn<FetchFunction>().mockResolvedValue(
      new Response(JSON.stringify({ id: 88, content: { raw: "Looks good" } }), { status: 201 }),
    );
    const client = new BitbucketClient(config({ enableWriteTools: true }), fetchMock);

    await client.addPullRequestComment("team", "repo", 7, { comment: "Looks good" });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://api.bitbucket.org/2.0/repositories/team/repo/pullrequests/7/comments",
    );
    const request = fetchMock.mock.calls[0]?.[1];
    expect(request?.method).toBe("POST");
    expect(request?.body).toBe(JSON.stringify({ content: { raw: "Looks good" } }));
    expect(new Headers(request?.headers).get("Content-Type")).toBe("application/json");
  });

  it("creates a Server pull request comment with Server's request shape", async () => {
    const fetchMock = vi.fn<FetchFunction>().mockResolvedValue(
      new Response(JSON.stringify({ id: 88, text: "Please revise" }), { status: 201 }),
    );
    const client = new BitbucketClient(
      config({
        url: "https://bitbucket.example.com/bitbucket",
        enableWriteTools: true,
      }),
      fetchMock,
    );

    await client.addPullRequestComment("PROJ", "repo", 9, { comment: "Please revise" });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://bitbucket.example.com/bitbucket/rest/api/1.0/projects/PROJ/repos/repo/pull-requests/9/comments",
    );
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ text: "Please revise" }));
  });

  it("rejects comment creation unless write tools are explicitly enabled", async () => {
    const fetchMock = vi.fn<FetchFunction>();
    const client = new BitbucketClient(config(), fetchMock);

    await expect(client.addPullRequestComment("team", "repo", 7, { comment: "No write" }))
      .rejects.toThrow("BITBUCKET_ENABLE_WRITE_TOOLS=true");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("creates a Cloud inline comment on a new line", async () => {
    const fetchMock = vi.fn<FetchFunction>().mockResolvedValue(
      new Response(JSON.stringify({ id: 91 }), { status: 201 }),
    );
    const client = new BitbucketClient(config({ enableWriteTools: true }), fetchMock);

    await client.addPullRequestComment("team", "repo", 7, {
      comment: "Please handle this case",
      filePath: "src/index.ts",
      line: 42,
      lineType: "added",
      lineSide: "new",
    });

    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({
      content: { raw: "Please handle this case" },
      inline: { path: "src/index.ts", to: 42 },
    }));
  });

  it("creates a Cloud inline comment on an old line", async () => {
    const fetchMock = vi.fn<FetchFunction>().mockResolvedValue(
      new Response(JSON.stringify({ id: 92 }), { status: 201 }),
    );
    const client = new BitbucketClient(config({ enableWriteTools: true }), fetchMock);

    await client.addPullRequestComment("team", "repo", 7, {
      comment: "Why remove this?",
      filePath: "src/legacy.ts",
      line: 15,
      lineType: "removed",
      lineSide: "old",
    });

    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({
      content: { raw: "Why remove this?" },
      inline: { path: "src/legacy.ts", from: 15 },
    }));
  });

  it("creates a Server inline comment using the effective pull request diff", async () => {
    const fetchMock = vi.fn<FetchFunction>().mockResolvedValue(
      new Response(JSON.stringify({ id: 93 }), { status: 201 }),
    );
    const client = new BitbucketClient(
      config({ url: "https://bitbucket.example.com", enableWriteTools: true }),
      fetchMock,
    );

    await client.addPullRequestComment("PROJ", "repo", 9, {
      comment: "This branch needs a guard",
      filePath: "src/new.ts",
      sourceFilePath: "src/old.ts",
      line: 27,
      lineType: "context",
      lineSide: "new",
    });

    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({
      text: "This branch needs a guard",
      anchor: {
        path: "src/new.ts",
        srcPath: "src/old.ts",
        line: 27,
        lineType: "CONTEXT",
        fileType: "TO",
      },
    }));
  });

  it("creates a file-level comment when no line is supplied", async () => {
    const fetchMock = vi.fn<FetchFunction>().mockResolvedValue(
      new Response(JSON.stringify({ id: 94 }), { status: 201 }),
    );
    const client = new BitbucketClient(config({ enableWriteTools: true }), fetchMock);

    await client.addPullRequestComment("team", "repo", 7, {
      comment: "This file needs tests",
      filePath: "src/service.ts",
    });

    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({
      content: { raw: "This file needs tests" },
      inline: { path: "src/service.ts" },
    }));
  });
});
