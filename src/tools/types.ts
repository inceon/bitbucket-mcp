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
}

export interface ToolHandler {
  name: string;
  description: string;
  inputSchema: Tool["inputSchema"];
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
  },
  required: ["workspace", "repository", "pull_request_id"],
  additionalProperties: false,
};

export function parsePullRequestArgs(args: unknown): PullRequestArgs {
  if (typeof args !== "object" || args === null) {
    throw new TypeError("Tool arguments must be an object");
  }

  const candidate = args as Record<string, unknown>;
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
    workspace: candidate.workspace,
    repository: candidate.repository,
    pull_request_id: candidate.pull_request_id as number,
  };
}

export function parsePullRequestDiffArgs(args: unknown): PullRequestDiffArgs {
  const pullRequest = parsePullRequestArgs(args);
  const candidate = args as Record<string, unknown>;
  if (candidate.ignore_patterns !== undefined && !Array.isArray(candidate.ignore_patterns)) {
    throw new TypeError("ignore_patterns must be an array of glob strings");
  }

  return {
    ...pullRequest,
    ignore_patterns: normalizeIgnorePatterns(candidate.ignore_patterns as string[] | undefined ?? []),
  };
}

export function parsePullRequestCommentArgs(args: unknown): PullRequestCommentArgs {
  const pullRequest = parsePullRequestArgs(args);
  const candidate = args as Record<string, unknown>;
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

export function jsonTextResult(value: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
  };
}
