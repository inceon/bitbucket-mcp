import type { ToolHandler } from "./types.js";
import {
  parsePullRequestDiffArgs,
  pullRequestDiffInputSchema,
  pullRequestDiffOutputSchema,
  structuredJsonResult,
} from "./types.js";

export const getPullRequestDiffTool: ToolHandler = {
  name: "get_pull_request_diff",
  description:
    "Retrieves a git-style review diff and, when available, a structured list of changed files for a specific Bitbucket pull request, with optional file exclusions.",
  inputSchema: pullRequestDiffInputSchema,
  outputSchema: pullRequestDiffOutputSchema,
  async handle(args, client) {
    const input = parsePullRequestDiffArgs(args);
    const diff = await client.getPullRequestDiff(
      input.workspace,
      input.repository,
      input.pull_request_id,
      {
        ignorePatterns: input.ignore_patterns,
        ...(input.path === undefined ? {} : { path: input.path }),
        ...(input.context === undefined ? {} : { context: input.context }),
        ...(input.ignore_whitespace === undefined
          ? {}
          : { ignoreWhitespace: input.ignore_whitespace }),
        ...(input.renames === undefined ? {} : { renames: input.renames }),
      },
    );
    return structuredJsonResult(diff);
  },
};
