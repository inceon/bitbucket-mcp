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
    "Read changed code for one Bitbucket pull request as a git-style diff and, when available, a compact changed-file list. Use it for code review after obtaining pull-request context; use path to inspect one file and ignore_patterns to omit generated or vendored files. Results can be truncated by configured size limits; renames applies only to Bitbucket Cloud.",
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
