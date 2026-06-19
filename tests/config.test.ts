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
});
