import type { ToolHandler } from "./types.js";
import {
  jsonTextResult,
  parsePullRequestDiffArgs,
  pullRequestDiffInputSchema,
} from "./types.js";

export const getPullRequestDiffTool: ToolHandler = {
  name: "get_pull_request_diff",
  description:
    "Retrieves the raw diff and, when available, a structured list of changed files for a specific Bitbucket pull request, with optional file exclusions.",
  inputSchema: pullRequestDiffInputSchema,
  async handle(args, client) {
    const input = parsePullRequestDiffArgs(args);
    const diff = await client.getPullRequestDiff(
      input.workspace,
      input.repository,
      input.pull_request_id,
      input.ignore_patterns,
    );
    return jsonTextResult(diff);
  },
};
