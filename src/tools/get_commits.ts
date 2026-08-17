import type { ToolHandler } from "./types.js";
import { jsonTextResult, parsePullRequestArgs, pullRequestInputSchema } from "./types.js";

export const getPullRequestCommitsTool: ToolHandler = {
  name: "get_pull_request_commits",
  description:
    "Read the commits currently included in one Bitbucket pull request to identify change provenance or determine whether later work addresses a review finding. Use get_pull_request_diff for changed code and get_pull_request_comments for discussion. Returns provider-native commit objects across bounded pages; results can be incomplete when configured commit limits are reached.",
  inputSchema: pullRequestInputSchema,
  async handle(args, client) {
    const input = parsePullRequestArgs(args);
    const commits = await client.getPullRequestCommits(
      input.workspace,
      input.repository,
      input.pull_request_id,
    );
    return jsonTextResult(commits);
  },
};
