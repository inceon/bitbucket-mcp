import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { BitbucketClient } from "../client.js";

export interface PullRequestArgs {
  workspace: string;
  repository: string;
  pull_request_id: number;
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

export function jsonTextResult(value: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
  };
}
