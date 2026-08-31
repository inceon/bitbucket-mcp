import { addPullRequestCommentTool } from "./add_comment.js";
import { createPullRequestTool } from "./create_pr.js";
import { getPullRequestCommentsTool } from "./get_comments.js";
import { getPullRequestCommitsTool } from "./get_commits.js";
import { getPullRequestDiffTool } from "./get_diff.js";
import { getPullRequestTool } from "./get_pr.js";
import type { ToolHandler } from "./types.js";

const handlers: ToolHandler[] = [
  getPullRequestTool,
  getPullRequestCommentsTool,
  getPullRequestCommitsTool,
  getPullRequestDiffTool,
  addPullRequestCommentTool,
  createPullRequestTool,
];

export const toolRegistry = new Map<string, ToolHandler>(
  handlers.map((handler) => [handler.name, handler]),
);

export type { ToolHandler } from "./types.js";
