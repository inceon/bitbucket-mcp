import type { ToolHandler } from "./types.js";
import { jsonTextResult, parsePullRequestArgs, pullRequestInputSchema } from "./types.js";

export const getPullRequestTool: ToolHandler = {
  name: "get_pull_request",
  description:
    "Read metadata and review context for one Bitbucket pull request: description, state, participants, branches, timestamps, and links. Use this first when identifying a pull request or understanding its status; use get_pull_request_diff to inspect changed code. It does not return file diffs, commits, or build status.",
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
