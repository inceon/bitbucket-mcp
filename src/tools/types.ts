import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type {
  BitbucketClient,
  CommentLineSide,
  CommentLineType,
} from "../client.js";
import { normalizeIgnorePatterns } from "../ignore.js";

export interface PullRequestArgs {
  workspace: string;
  repository: string;
  pull_request_id: number;
}

export interface PullRequestCommentArgs extends PullRequestArgs {
  comment: string;
  file_path?: string;
  source_file_path?: string;
  line?: number;
  line_type?: CommentLineType;
  line_side?: CommentLineSide;
}

export interface PullRequestDiffArgs extends PullRequestArgs {
  ignore_patterns: string[];
  path?: string;
  context?: number;
  ignore_whitespace?: boolean;
  renames?: boolean;
}

export interface CreatePullRequestArgs {
  workspace: string;
  repository: string;
  source_branch: string;
  destination_branch: string;
  title: string;
  description?: string;
}

export interface ToolHandler {
  name: string;
  description: string;
  inputSchema: Tool["inputSchema"];
  outputSchema?: Tool["outputSchema"];
  handle(args: unknown, client: BitbucketClient): Promise<CallToolResult>;
}

export const pullRequestInputSchema: Tool["inputSchema"] = {
  type: "object",
  properties: {
    workspace: {
      type: "string",
      description: "Bitbucket Cloud workspace ID or Bitbucket Server/Data Center project key",
    },
    repository: {
      type: "string",
      description: "Repository slug or repository name",
    },
    pull_request_id: {
      type: "integer",
      description: "Pull request ID",
    },
  },
  required: ["workspace", "repository", "pull_request_id"],
  additionalProperties: false,
};

export const pullRequestDiffInputSchema: Tool["inputSchema"] = {
  type: "object",
  properties: {
    ...pullRequestInputSchema.properties,
    ignore_patterns: {
      type: "array",
      maxItems: 100,
      items: { type: "string", minLength: 1, maxLength: 512 },
      description:
        "Optional file globs to exclude from this diff, such as dist/**, **/*.generated.ts, or package-lock.json.",
    },
    path: {
      type: "string",
      minLength: 1,
      maxLength: 4_096,
      description: "Limit the diff to one repository-relative path.",
    },
    context: {
      type: "integer",
      minimum: 0,
      maximum: 1_000,
      description: "Number of unchanged context lines around changes.",
    },
    ignore_whitespace: {
      type: "boolean",
      description: "Ignore whitespace-only changes.",
    },
    renames: {
      type: "boolean",
      description: "Enable or disable rename detection (Bitbucket Cloud only).",
    },
  },
  required: ["workspace", "repository", "pull_request_id"],
  additionalProperties: false,
};

export const pullRequestDiffOutputSchema: Tool["outputSchema"] = {
  type: "object",
  properties: {
    provider: { type: "string", enum: ["cloud", "server"] },
    pull_request_id: { type: "integer" },
    rawDiff: { type: "string" },
    rawDiffBytes: { type: "integer", minimum: 0 },
    rawDiffSource: {
      type: "string",
      enum: ["provider_raw", "server_structured"],
    },
    files: {
      type: "array",
      items: {
        type: "object",
        properties: {
          path: { type: "string" },
          status: { type: "string" },
          oldPath: { type: "string" },
        },
        required: ["path", "status"],
        additionalProperties: false,
      },
    },
    filesStatus: {
      type: "object",
      properties: {
        available: { type: "boolean" },
        complete: { type: "boolean" },
        returned: { type: "integer", minimum: 0 },
        reason: {
          type: "string",
          enum: ["unsupported", "max_files", "max_pages"],
        },
      },
      required: ["available", "complete", "returned"],
      additionalProperties: false,
    },
    truncated: { type: "boolean" },
    truncationReason: {
      type: "string",
      enum: ["input_limit", "output_limit", "provider_limit"],
    },
    ignored: {
      type: "object",
      properties: {
        patterns: { type: "array", items: { type: "string" } },
        files: { type: "array", items: { type: "string" } },
        rawDiffFiltered: { type: "boolean" },
      },
      required: ["patterns", "files", "rawDiffFiltered"],
      additionalProperties: false,
    },
  },
  required: [
    "provider",
    "pull_request_id",
    "rawDiff",
    "rawDiffBytes",
    "rawDiffSource",
    "filesStatus",
    "truncated",
  ],
  additionalProperties: false,
};

export function parsePullRequestArgs(args: unknown): PullRequestArgs {
  const candidate = pullRequestCandidate(args);
  assertOnlyProperties(candidate, ["workspace", "repository", "pull_request_id"]);
  return parsePullRequestFields(candidate);
}

function pullRequestCandidate(args: unknown): Record<string, unknown> {
  if (typeof args !== "object" || args === null) {
    throw new TypeError("Tool arguments must be an object");
  }
  return args as Record<string, unknown>;
}

function parsePullRequestFields(candidate: Record<string, unknown>): PullRequestArgs {
  if (typeof candidate.workspace !== "string" || candidate.workspace.trim() === "") {
    throw new TypeError("workspace must be a non-empty string");
  }
  if (typeof candidate.repository !== "string" || candidate.repository.trim() === "") {
    throw new TypeError("repository must be a non-empty string");
  }
  if (!Number.isSafeInteger(candidate.pull_request_id) || (candidate.pull_request_id as number) <= 0) {
    throw new TypeError("pull_request_id must be a positive integer");
  }

  return {
    workspace: candidate.workspace.trim(),
    repository: candidate.repository.trim(),
    pull_request_id: candidate.pull_request_id as number,
  };
}

export function parsePullRequestDiffArgs(args: unknown): PullRequestDiffArgs {
  const candidate = pullRequestCandidate(args);
  assertOnlyProperties(candidate, [
    "workspace",
    "repository",
    "pull_request_id",
    "ignore_patterns",
    "path",
    "context",
    "ignore_whitespace",
    "renames",
  ]);
  const pullRequest = parsePullRequestFields(candidate);
  if (candidate.ignore_patterns !== undefined && !Array.isArray(candidate.ignore_patterns)) {
    throw new TypeError("ignore_patterns must be an array of glob strings");
  }
  const path = optionalNonEmptyString(candidate.path, "path");
  if (
    candidate.context !== undefined
    && (!Number.isSafeInteger(candidate.context)
      || (candidate.context as number) < 0
      || (candidate.context as number) > 1_000)
  ) {
    throw new TypeError("context must be an integer between 0 and 1000");
  }
  for (const name of ["ignore_whitespace", "renames"] as const) {
    if (candidate[name] !== undefined && typeof candidate[name] !== "boolean") {
      throw new TypeError(`${name} must be a boolean`);
    }
  }

  return {
    ...pullRequest,
    ignore_patterns: normalizeIgnorePatterns(candidate.ignore_patterns as string[] | undefined ?? []),
    ...(path === undefined ? {} : { path }),
    ...(candidate.context === undefined ? {} : { context: candidate.context as number }),
    ...(candidate.ignore_whitespace === undefined
      ? {}
      : { ignore_whitespace: candidate.ignore_whitespace as boolean }),
    ...(candidate.renames === undefined ? {} : { renames: candidate.renames as boolean }),
  };
}

export function parseCreatePullRequestArgs(args: unknown): CreatePullRequestArgs {
  const candidate = pullRequestCandidate(args);
  assertOnlyProperties(candidate, [
    "workspace",
    "repository",
    "source_branch",
    "destination_branch",
    "title",
    "description",
  ]);
  const workspace = optionalNonEmptyString(candidate.workspace, "workspace");
  const repository = optionalNonEmptyString(candidate.repository, "repository");
  const sourceBranch = optionalNonEmptyString(candidate.source_branch, "source_branch");
  const destinationBranch = optionalNonEmptyString(candidate.destination_branch, "destination_branch");
  const title = optionalNonEmptyString(candidate.title, "title");
  if (workspace === undefined || repository === undefined || sourceBranch === undefined
    || destinationBranch === undefined || title === undefined) {
    throw new TypeError("workspace, repository, source_branch, destination_branch, and title are required");
  }
  if (candidate.description !== undefined && typeof candidate.description !== "string") {
    throw new TypeError("description must be a string");
  }

  return {
    workspace,
    repository,
    source_branch: sourceBranch,
    destination_branch: destinationBranch,
    title,
    ...(candidate.description === undefined ? {} : { description: candidate.description }),
  };
}

export function parsePullRequestCommentArgs(args: unknown): PullRequestCommentArgs {
  const candidate = pullRequestCandidate(args);
  assertOnlyProperties(candidate, [
    "workspace",
    "repository",
    "pull_request_id",
    "comment",
    "file_path",
    "source_file_path",
    "line",
    "line_type",
    "line_side",
  ]);
  const pullRequest = parsePullRequestFields(candidate);
  if (typeof candidate.comment !== "string" || candidate.comment.trim() === "") {
    throw new TypeError("comment must be a non-empty string");
  }

  const filePath = optionalNonEmptyString(candidate.file_path, "file_path");
  const sourceFilePath = optionalNonEmptyString(candidate.source_file_path, "source_file_path");
  const line = candidate.line;
  const lineType = candidate.line_type;
  const lineSide = candidate.line_side;

  if (line !== undefined && (!Number.isSafeInteger(line) || (line as number) <= 0)) {
    throw new TypeError("line must be a positive integer");
  }
  if (lineType !== undefined && !["added", "removed", "context"].includes(lineType as string)) {
    throw new TypeError("line_type must be 'added', 'removed', or 'context'");
  }
  if (lineSide !== undefined && lineSide !== "old" && lineSide !== "new") {
    throw new TypeError("line_side must be 'old' or 'new'");
  }
  if ((line !== undefined || lineType !== undefined || lineSide !== undefined || sourceFilePath) && !filePath) {
    throw new TypeError("file_path is required for file or line comments");
  }
  if ((line === undefined) !== (lineType === undefined)) {
    throw new TypeError("line and line_type must be provided together");
  }
  if (lineSide !== undefined && line === undefined) {
    throw new TypeError("line_side requires line and line_type");
  }

  const resolvedLineSide = line === undefined
    ? undefined
    : (lineSide as CommentLineSide | undefined) ?? (lineType === "removed" ? "old" : "new");
  if (lineType === "added" && resolvedLineSide !== "new") {
    throw new TypeError("added lines must use line_side='new'");
  }
  if (lineType === "removed" && resolvedLineSide !== "old") {
    throw new TypeError("removed lines must use line_side='old'");
  }

  return {
    ...pullRequest,
    comment: candidate.comment,
    ...(filePath ? { file_path: filePath } : {}),
    ...(sourceFilePath ? { source_file_path: sourceFilePath } : {}),
    ...(line === undefined ? {} : { line: line as number }),
    ...(lineType === undefined ? {} : { line_type: lineType as CommentLineType }),
    ...(resolvedLineSide === undefined ? {} : { line_side: resolvedLineSide }),
  };
}

function optionalNonEmptyString(value: unknown, name: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  return value;
}

function assertOnlyProperties(candidate: Record<string, unknown>, allowed: readonly string[]): void {
  const allowedProperties = new Set(allowed);
  const unknown = Object.keys(candidate).find((property) => !allowedProperties.has(property));
  if (unknown !== undefined) {
    throw new TypeError(`Unknown tool argument: ${unknown}`);
  }
}

export function jsonTextResult(value: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
  };
}

export function structuredJsonResult(value: object): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
    structuredContent: value as Record<string, unknown>,
  };
}
