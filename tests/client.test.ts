import { describe, expect, it, vi } from "vitest";
import { BitbucketClient, type FetchFunction } from "../src/client.js";
import type { BitbucketConfig } from "../src/config.js";

function config(overrides: Partial<BitbucketConfig> = {}): BitbucketConfig {
  return {
    url: "https://api.bitbucket.org",
    token: "secret-token",
    authType: "bearer",
    maxDiffBytes: 1_000_000,
    ...overrides,
  };
}

describe("BitbucketClient", () => {
  it.each([
    ["https://api.bitbucket.org", "https://api.bitbucket.org/2.0"],
    ["https://bitbucket.org/2.0/", "https://bitbucket.org/2.0"],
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

    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer secret-token" }) }),
    );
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

    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: `Basic ${Buffer.from("alice:secret-token").toString("base64")}`,
        }),
      }),
    );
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
      .mockResolvedValueOnce(new Response("diff --git a/a.txt b/a.txt", { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ values: [{ path: { toString: "a.txt" } }] }), { status: 200 }),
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
    expect(result).toMatchObject({ provider: "server", pull_request_id: 9, truncated: false });
    expect(result.files).toHaveLength(1);
  });

  it("calls the Cloud diff and diffstat paths", async () => {
    const fetchMock = vi.fn<FetchFunction>()
      .mockResolvedValueOnce(new Response("diff content", { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ values: [{ status: "modified" }] }), { status: 200 }),
      );
    const client = new BitbucketClient(config(), fetchMock);

    const result = await client.getPullRequestDiff("team", "repo", 7);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://api.bitbucket.org/2.0/repositories/team/repo/pullrequests/7/diff",
      "https://api.bitbucket.org/2.0/repositories/team/repo/pullrequests/7/diffstat",
    ]);
    expect(result).toMatchObject({ provider: "cloud", pull_request_id: 7, truncated: false });
    expect(result.files).toEqual([{ status: "modified" }]);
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
});
