import type { ToolHandler } from "./types.js";
import { jsonTextResult, parsePullRequestArgs, pullRequestInputSchema } from "./types.js";

export const getPullRequestCommentsTool: ToolHandler = {
  name: "get_pull_request_comments",
  description:
    "Read existing general and inline discussion for one Bitbucket pull request before assessing duplicate findings or posting a new comment. Returns provider-native comment objects across bounded pages; use get_pull_request_diff to inspect code and add_pull_request_comment only to publish a confirmed finding. Results are read-only and can be incomplete when configured comment limits are reached.",
  inputSchema: pullRequestInputSchema,
  async handle(args, client) {
    const input = parsePullRequestArgs(args);
    const comments = await client.getPullRequestComments(
      input.workspace,
      input.repository,
      input.pull_request_id,
    );
    return jsonTextResult(comments);
  },
};
