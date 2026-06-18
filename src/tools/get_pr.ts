import type { ToolHandler } from "./types.js";
import { jsonTextResult, parsePullRequestArgs, pullRequestInputSchema } from "./types.js";

export const getPullRequestTool: ToolHandler = {
  name: "get_pull_request",
  description:
    "Retrieves metadata, description, state/status, author, reviewers, source branch, destination branch, timestamps, and links for a specific Bitbucket pull request.",
  inputSchema: pullRequestInputSchema,
  async handle(args, client) {
    const input = parsePullRequestArgs(args);
    const pullRequest = await client.getPullRequest(
      input.workspace,
      input.repository,
      input.pull_request_id,
    );
    return jsonTextResult(pullRequest);
  },
};
