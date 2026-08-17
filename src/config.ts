import { ConfigError } from "./errors.js";
import { normalizeIgnorePatterns } from "./ignore.js";

export type AuthType = "basic" | "bearer";

export interface BitbucketConfig {
  url: string;
  token: string;
  username?: string;
  authType: AuthType;
  maxDiffBytes: number;
  maxDiffInputBytes?: number;
  maxJsonBytes?: number;
  maxCommentCount?: number;
  maxCommentPages?: number;
  maxCommitCount?: number;
  maxCommitPages?: number;
  maxDiffFiles?: number;
  maxDiffPages?: number;
  requestTimeoutMs?: number;
  enableWriteTools: boolean;
  ignorePatterns: string[];
}

const DEFAULT_MAX_DIFF_BYTES = 200_000;
const DEFAULT_MAX_DIFF_INPUT_BYTES = 10_000_000;
const DEFAULT_MAX_JSON_BYTES = 10_000_000;
const DEFAULT_MAX_COMMENT_COUNT = 5_000;
const DEFAULT_MAX_COMMENT_PAGES = 100;
const DEFAULT_MAX_COMMIT_COUNT = 5_000;
const DEFAULT_MAX_COMMIT_PAGES = 100;
const DEFAULT_MAX_DIFF_FILES = 5_000;
const DEFAULT_MAX_DIFF_PAGES = 100;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): BitbucketConfig {
  const url = environment.BITBUCKET_URL?.trim();
  const token = environment.BITBUCKET_TOKEN?.trim();

  if (!url) {
    throw new ConfigError("BITBUCKET_URL is required");
  }
  if (!token) {
    throw new ConfigError("BITBUCKET_TOKEN is required");
  }

  const rawAuthType = environment.BITBUCKET_AUTH_TYPE?.trim().toLowerCase() ?? "bearer";
  if (rawAuthType !== "basic" && rawAuthType !== "bearer") {
    throw new ConfigError("BITBUCKET_AUTH_TYPE must be either 'basic' or 'bearer'");
  }

  const username = environment.BITBUCKET_USERNAME?.trim();
  if (rawAuthType === "basic" && !username) {
    throw new ConfigError("BITBUCKET_USERNAME is required when BITBUCKET_AUTH_TYPE=basic");
  }

  const maxDiffBytes = positiveInteger(
    environment.BITBUCKET_MAX_DIFF_BYTES,
    DEFAULT_MAX_DIFF_BYTES,
    "BITBUCKET_MAX_DIFF_BYTES",
  );
  const maxDiffInputBytes = positiveInteger(
    environment.BITBUCKET_MAX_DIFF_INPUT_BYTES,
    DEFAULT_MAX_DIFF_INPUT_BYTES,
    "BITBUCKET_MAX_DIFF_INPUT_BYTES",
  );
  const maxJsonBytes = positiveInteger(
    environment.BITBUCKET_MAX_JSON_BYTES,
    DEFAULT_MAX_JSON_BYTES,
    "BITBUCKET_MAX_JSON_BYTES",
  );
  if (maxDiffInputBytes < maxDiffBytes) {
    throw new ConfigError("BITBUCKET_MAX_DIFF_INPUT_BYTES must be greater than or equal to BITBUCKET_MAX_DIFF_BYTES");
  }
  const maxCommentCount = positiveInteger(
    environment.BITBUCKET_MAX_COMMENT_COUNT,
    DEFAULT_MAX_COMMENT_COUNT,
    "BITBUCKET_MAX_COMMENT_COUNT",
  );
  const maxCommentPages = positiveInteger(
    environment.BITBUCKET_MAX_COMMENT_PAGES,
    DEFAULT_MAX_COMMENT_PAGES,
    "BITBUCKET_MAX_COMMENT_PAGES",
  );
  const maxCommitCount = positiveInteger(
    environment.BITBUCKET_MAX_COMMIT_COUNT,
    DEFAULT_MAX_COMMIT_COUNT,
    "BITBUCKET_MAX_COMMIT_COUNT",
  );
  const maxCommitPages = positiveInteger(
    environment.BITBUCKET_MAX_COMMIT_PAGES,
    DEFAULT_MAX_COMMIT_PAGES,
    "BITBUCKET_MAX_COMMIT_PAGES",
  );
  const maxDiffFiles = positiveInteger(
    environment.BITBUCKET_MAX_DIFF_FILES,
    DEFAULT_MAX_DIFF_FILES,
    "BITBUCKET_MAX_DIFF_FILES",
  );
  const maxDiffPages = positiveInteger(
    environment.BITBUCKET_MAX_DIFF_PAGES,
    DEFAULT_MAX_DIFF_PAGES,
    "BITBUCKET_MAX_DIFF_PAGES",
  );
  const requestTimeoutMs = positiveInteger(
    environment.BITBUCKET_REQUEST_TIMEOUT_MS,
    DEFAULT_REQUEST_TIMEOUT_MS,
    "BITBUCKET_REQUEST_TIMEOUT_MS",
  );

  const rawEnableWriteTools = environment.BITBUCKET_ENABLE_WRITE_TOOLS?.trim().toLowerCase() ?? "false";
  if (rawEnableWriteTools !== "true" && rawEnableWriteTools !== "false") {
    throw new ConfigError("BITBUCKET_ENABLE_WRITE_TOOLS must be either 'true' or 'false'");
  }

  let ignorePatterns: string[];
  try {
    const rawIgnorePatterns = environment.BITBUCKET_IGNORE_PATTERNS ?? "";
    const patterns = rawIgnorePatterns.split(/[,\n]/).filter((pattern) => pattern.trim() !== "");
    ignorePatterns = normalizeIgnorePatterns(patterns);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`Invalid BITBUCKET_IGNORE_PATTERNS: ${message}`);
  }

  return {
    url,
    token,
    username,
    authType: rawAuthType,
    maxDiffBytes,
    maxDiffInputBytes,
    maxCommentCount,
    maxCommentPages,
    maxCommitCount,
    maxCommitPages,
    maxDiffFiles,
    maxDiffPages,
    maxJsonBytes,
    requestTimeoutMs,
    enableWriteTools: rawEnableWriteTools === "true",
    ignorePatterns,
  };
}

function positiveInteger(rawValue: string | undefined, defaultValue: number, name: string): number {
  const value = rawValue === undefined ? defaultValue : Number(rawValue.trim());
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new ConfigError(`${name} must be a positive integer`);
  }
  return value;
}
