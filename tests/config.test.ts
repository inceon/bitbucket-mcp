import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("keeps write tools disabled by default", () => {
    const config = loadConfig({
      BITBUCKET_URL: "https://api.bitbucket.org",
      BITBUCKET_TOKEN: "token",
    });

    expect(config.enableWriteTools).toBe(false);
  });

  it("enables write tools only with an explicit true value", () => {
    const config = loadConfig({
      BITBUCKET_URL: "https://api.bitbucket.org",
      BITBUCKET_TOKEN: "token",
      BITBUCKET_ENABLE_WRITE_TOOLS: "true",
    });

    expect(config.enableWriteTools).toBe(true);
  });

  it("rejects ambiguous write-tool values", () => {
    expect(() => loadConfig({
      BITBUCKET_URL: "https://api.bitbucket.org",
      BITBUCKET_TOKEN: "token",
      BITBUCKET_ENABLE_WRITE_TOOLS: "yes",
    })).toThrow("BITBUCKET_ENABLE_WRITE_TOOLS must be either 'true' or 'false'");
  });

  it("parses comma-separated default ignore patterns", () => {
    const config = loadConfig({
      BITBUCKET_URL: "https://api.bitbucket.org",
      BITBUCKET_TOKEN: "token",
      BITBUCKET_IGNORE_PATTERNS: "dist/**, **/*.generated.ts, package-lock.json",
    });

    expect(config.ignorePatterns).toEqual([
      "dist/**",
      "**/*.generated.ts",
      "**/package-lock.json",
    ]);
  });

  it("loads bounded diff retrieval defaults", () => {
    const config = loadConfig({
      BITBUCKET_URL: "https://api.bitbucket.org",
      BITBUCKET_TOKEN: "token",
    });

    expect(config).toMatchObject({
      maxDiffBytes: 200_000,
      maxDiffInputBytes: 10_000_000,
      maxJsonBytes: 10_000_000,
      maxCommentCount: 5_000,
      maxCommentPages: 100,
      maxCommitCount: 5_000,
      maxCommitPages: 100,
      maxDiffFiles: 5_000,
      maxDiffPages: 100,
      requestTimeoutMs: 30_000,
    });
  });

  it("rejects an input byte limit smaller than the output limit", () => {
    expect(() => loadConfig({
      BITBUCKET_URL: "https://api.bitbucket.org",
      BITBUCKET_TOKEN: "token",
      BITBUCKET_MAX_DIFF_BYTES: "100",
      BITBUCKET_MAX_DIFF_INPUT_BYTES: "99",
    })).toThrow("BITBUCKET_MAX_DIFF_INPUT_BYTES must be greater than or equal");
  });
});
