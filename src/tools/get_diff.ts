import type { ToolHandler } from "./types.js";
import { jsonTextResult, parsePullRequestArgs, pullRequestInputSchema } from "./types.js";

export const getPullRequestDiffTool: ToolHandler = {
  name: "get_pull_request_diff",
  description:
    "Retrieves the raw diff and, when available, a structured list of changed files for a specific Bitbucket pull request.",
  inputSchema: pullRequestInputSchema,
  async handle(args, client) {
    const input = parsePullRequestArgs(args);
    const diff = await client.getPullRequestDiff(
      input.workspace,
      input.repository,
      input.pull_request_id,
    );
    return jsonTextResult(diff);
  },
};
