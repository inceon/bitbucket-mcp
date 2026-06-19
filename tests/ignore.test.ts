import { describe, expect, it } from "vitest";
import {
  filterRawDiff,
  filterStructuredFiles,
  matchesIgnorePattern,
  normalizeIgnorePatterns,
} from "../src/ignore.js";

describe("ignore patterns", () => {
  it.each([
    ["package-lock.json", "nested/package-lock.json"],
    ["dist/**", "dist/assets/app.js"],
    ["**/*.generated.ts", "src/api/client.generated.ts"],
    ["assets/", "assets/icons/logo.svg"],
    ["src/?.ts", "src/a.ts"],
  ])("matches %s against %s", (pattern, path) => {
    expect(matchesIgnorePattern(path, normalizeIgnorePatterns([pattern]))).toBe(true);
  });

  it("does not let a single star cross directories", () => {
    expect(matchesIgnorePattern("src/nested/a.ts", normalizeIgnorePatterns(["src/*.ts"])))
      .toBe(false);
  });

  it("filters complete git diff sections and preserves included sections", () => {
    const diff = [
      "diff --git a/vendor/a.js b/vendor/a.js\n--- a/vendor/a.js\n+++ b/vendor/a.js\n@@ -1 +1 @@\n-old\n+new\n",
      "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n",
    ].join("");

    const result = filterRawDiff(diff, normalizeIgnorePatterns(["vendor/**"]));

    expect(result.rawDiff).not.toContain("vendor/a.js");
    expect(result.rawDiff).toContain("src/a.ts");
    expect(result.ignoredPaths).toEqual(["vendor/a.js"]);
    expect(result.filtered).toBe(true);
  });

  it("keeps an unrecognized raw format and reports that it was not filtered", () => {
    const result = filterRawDiff("unrecognized diff response", normalizeIgnorePatterns(["dist/**"]));

    expect(result.rawDiff).toBe("unrecognized diff response");
    expect(result.filtered).toBe(false);
  });

  it("filters a renamed file when its old path matches", () => {
    const diff = [
      "diff --git a/generated/old.ts b/src/new.ts\n",
      "similarity index 90%\n",
      "rename from generated/old.ts\n",
      "rename to src/new.ts\n",
      "--- a/generated/old.ts\n",
      "+++ b/src/new.ts\n",
    ].join("");

    const result = filterRawDiff(diff, normalizeIgnorePatterns(["generated/**"]));

    expect(result.rawDiff).toBe("");
    expect(result.ignoredPaths).toEqual(["generated/old.ts"]);
  });

  it("filters Cloud and Server structured file shapes", () => {
    const files = [
      { new: { path: "dist/app.js" }, old: null },
      { path: { toString: "src/index.ts" } },
      { path: { components: ["vendor", "library.js"] } },
    ];

    const result = filterStructuredFiles(
      files,
      normalizeIgnorePatterns(["dist/**", "vendor/**"]),
    );

    expect(result.files).toEqual([{ path: { toString: "src/index.ts" } }]);
    expect(result.ignoredPaths).toEqual(["dist/app.js", "vendor/library.js"]);
  });
});
