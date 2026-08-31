import type { ToolHandler } from "./types.js";
import { jsonTextResult, parseCreatePullRequestArgs } from "./types.js";

export const createPullRequestTool: ToolHandler = {
  name: "create_pull_request",
  description:
    "Create a Bitbucket pull request from source_branch into destination_branch. Use after the source branch is pushed and the target branch is chosen. This changes Bitbucket and requires BITBUCKET_ENABLE_WRITE_TOOLS=true. title identifies the review; description is optional.",
  inputSchema: {
    type: "object",
    properties: {
      workspace: {
        type: "string",
        description: "Bitbucket Cloud workspace ID or Bitbucket Server/Data Center project key.",
      },
      repository: {
        type: "string",
        description: "Repository slug or repository name.",
      },
      source_branch: {
        type: "string",
        minLength: 1,
        description: "Pushed source branch name for the pull request.",
      },
      destination_branch: {
        type: "string",
        minLength: 1,
        description: "Target branch name, such as master.",
      },
      title: {
        type: "string",
        minLength: 1,
        description: "Pull request title.",
      },
      description: {
        type: "string",
        description: "Optional pull request description.",
      },
    },
    required: ["workspace", "repository", "source_branch", "destination_branch", "title"],
    additionalProperties: false,
  },
  async handle(args, client) {
    const input = parseCreatePullRequestArgs(args);
    const pullRequest = await client.createPullRequest(input.workspace, input.repository, {
      sourceBranch: input.source_branch,
      destinationBranch: input.destination_branch,
      title: input.title,
      description: input.description,
    });
    return jsonTextResult(pullRequest);
  },
};
