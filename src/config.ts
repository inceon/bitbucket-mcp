import { ConfigError } from "./errors.js";
import { normalizeIgnorePatterns } from "./ignore.js";

export type AuthType = "basic" | "bearer";

export interface BitbucketConfig {
  url: string;
  token: string;
  username?: string;
  authType: AuthType;
  maxDiffBytes: number;
  enableWriteTools: boolean;
  ignorePatterns: string[];
}

const DEFAULT_MAX_DIFF_BYTES = 1_000_000;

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

  const rawMaxDiffBytes = environment.BITBUCKET_MAX_DIFF_BYTES?.trim();
  const maxDiffBytes = rawMaxDiffBytes === undefined
    ? DEFAULT_MAX_DIFF_BYTES
    : Number(rawMaxDiffBytes);

  if (!Number.isSafeInteger(maxDiffBytes) || maxDiffBytes <= 0) {
    throw new ConfigError("BITBUCKET_MAX_DIFF_BYTES must be a positive integer");
  }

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
    enableWriteTools: rawEnableWriteTools === "true",
    ignorePatterns,
  };
}
