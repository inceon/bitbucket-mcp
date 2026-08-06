export interface FilteredRawDiff {
  rawDiff: string;
  ignoredPaths: string[];
  filtered: boolean;
}

const MAX_IGNORE_PATTERNS = 100;
const MAX_PATTERN_LENGTH = 512;

export function normalizeIgnorePatterns(patterns: readonly string[]): string[] {
  if (patterns.length > MAX_IGNORE_PATTERNS) {
    throw new TypeError(`ignore patterns cannot contain more than ${MAX_IGNORE_PATTERNS} entries`);
  }

  const normalized = patterns.map((pattern) => {
    if (typeof pattern !== "string") {
      throw new TypeError("each ignore pattern must be a string");
    }

    let value = pattern.trim().replace(/\\/g, "/");
    while (value.startsWith("./") || value.startsWith("/")) {
      value = value.replace(/^\.?\//, "");
    }
    if (!value || value.includes("\0")) {
      throw new TypeError("ignore patterns must be non-empty paths or globs");
    }
    if (value.length > MAX_PATTERN_LENGTH) {
      throw new TypeError(`ignore patterns cannot exceed ${MAX_PATTERN_LENGTH} characters`);
    }
    if (value.endsWith("/")) {
      value += "**";
    }
    if (!value.includes("/")) {
      value = `**/${value}`;
    }
    return value;
  });

  return Array.from(new Set(normalized));
}

export function matchesIgnorePattern(path: string, patterns: readonly string[]): boolean {
  const normalizedPath = normalizeRepositoryPath(path);
  return patterns.some((pattern) => globToRegExp(pattern).test(normalizedPath));
}

export function filterRawDiff(rawDiff: string, patterns: readonly string[]): FilteredRawDiff {
  if (patterns.length === 0 || rawDiff === "") {
    return { rawDiff, ignoredPaths: [], filtered: patterns.length > 0 };
  }

  const sectionStarts = Array.from(rawDiff.matchAll(/^diff --git /gm), (match) => match.index);
  if (sectionStarts.length === 0) {
    return { rawDiff, ignoredPaths: [], filtered: false };
  }

  const keptSections: string[] = [rawDiff.slice(0, sectionStarts[0])];
  const ignoredPaths = new Set<string>();

  for (let index = 0; index < sectionStarts.length; index += 1) {
    const start = sectionStarts[index];
    const end = sectionStarts[index + 1] ?? rawDiff.length;
    const section = rawDiff.slice(start, end);
    const paths = extractDiffPaths(section);
    const matchingPaths = paths.filter((path) => matchesIgnorePattern(path, patterns));

    if (matchingPaths.length > 0) {
      matchingPaths.forEach((path) => ignoredPaths.add(path));
    } else {
      keptSections.push(section);
    }
  }

  return {
    rawDiff: keptSections.join(""),
    ignoredPaths: Array.from(ignoredPaths).sort(),
    filtered: true,
  };
}

export function filterStructuredFiles(
  files: unknown[] | undefined,
  patterns: readonly string[],
): { files: unknown[] | undefined; ignoredPaths: string[] } {
  if (!files || patterns.length === 0) {
    return { files, ignoredPaths: [] };
  }

  const ignoredPaths = new Set<string>();
  const filteredFiles = files.filter((file) => {
    const paths = extractStructuredPaths(file);
    const matchingPaths = paths.filter((path) => matchesIgnorePattern(path, patterns));
    matchingPaths.forEach((path) => ignoredPaths.add(path));
    return matchingPaths.length === 0;
  });

  return {
    files: filteredFiles,
    ignoredPaths: Array.from(ignoredPaths).sort(),
  };
}

function normalizeRepositoryPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\//, "");
}

function globToRegExp(pattern: string): RegExp {
  let source = "^";

  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern.charAt(index);
    if (character === "*" && pattern.charAt(index + 1) === "*") {
      if (pattern.charAt(index + 2) === "/") {
        source += "(?:.*/)?";
        index += 2;
      } else {
        source += ".*";
        index += 1;
      }
    } else if (character === "*") {
      source += "[^/]*";
    } else if (character === "?") {
      source += "[^/]";
    } else {
      source += "\\^$+?.()|{}[]".includes(character) ? `\\${character}` : character;
    }
  }

  return new RegExp(`${source}$`);
}

function extractDiffPaths(section: string): string[] {
  const paths: string[] = [];
  for (const marker of ["+++ ", "--- "]) {
    const line = section.split("\n").find((candidate) => candidate.startsWith(marker));
    if (!line) {
      continue;
    }

    const path = parseDiffHeaderPath(line.slice(marker.length));
    if (path !== "/dev/null") {
      paths.push(stripDiffPrefix(path));
    }
  }

  if (paths.length > 0) {
    return Array.from(new Set(paths));
  }

  const firstLine = section.slice(0, section.indexOf("\n") === -1 ? section.length : section.indexOf("\n"));
  const tokens = firstLine.match(/"(?:\\.|[^"])*"|\S+/g);
  if (!tokens || tokens.length < 4 || tokens[0] !== "diff" || tokens[1] !== "--git") {
    return [];
  }
  return Array.from(new Set(
    tokens.slice(2, 4).map((path) => stripDiffPrefix(parseDiffHeaderPath(path))),
  ));
}

function parseDiffHeaderPath(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function stripDiffPrefix(path: string): string {
  return normalizeRepositoryPath(path.replace(/^[ab]\//, ""));
}

function extractStructuredPaths(file: unknown): string[] {
  if (!isRecord(file)) {
    return [];
  }

  const candidates = [file.path, file.srcPath];
  if (isRecord(file.new)) {
    candidates.push(file.new.path);
  }
  if (isRecord(file.old)) {
    candidates.push(file.old.path);
  }

  return Array.from(new Set(candidates.flatMap(extractPathValue)));
}

function extractPathValue(value: unknown): string[] {
  if (typeof value === "string") {
    return [normalizeRepositoryPath(value)];
  }
  if (!isRecord(value)) {
    return [];
  }
  const stringPath = value["toString"];
  if (typeof stringPath === "string") {
    return [normalizeRepositoryPath(stringPath)];
  }
  if (Array.isArray(value.components) && value.components.every((part) => typeof part === "string")) {
    return [normalizeRepositoryPath(value.components.join("/"))];
  }
  return [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
