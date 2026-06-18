import type { ToolHandler } from "./types.js";
import { jsonTextResult, parsePullRequestCommentArgs } from "./types.js";

export const addPullRequestCommentTool: ToolHandler = {
  name: "add_pull_request_comment",
  description:
    "Creates a general, file, or inline line comment on a Bitbucket pull request. This is a write operation and requires BITBUCKET_ENABLE_WRITE_TOOLS=true.",
  inputSchema: {
    type: "object",
    properties: {
      workspace: {
        type: "string",
        description: "Bitbucket Cloud workspace ID or Bitbucket Server/Data Center project key",
      },
      repository: {
        type: "string",
        description: "Repository slug or repository name",
      },
      pull_request_id: {
        type: "integer",
        description: "Pull request ID",
      },
      comment: {
        type: "string",
        minLength: 1,
        description: "Comment text. Bitbucket Cloud renders supported Markdown.",
      },
      file_path: {
        type: "string",
        minLength: 1,
        description: "Optional destination-side repository path for a file or line comment.",
      },
      source_file_path: {
        type: "string",
        minLength: 1,
        description: "Optional previous path for a renamed or copied file. Used by Server/Data Center.",
      },
      line: {
        type: "integer",
        minimum: 1,
        description: "Optional 1-based diff line number. Requires file_path and line_type.",
      },
      line_type: {
        type: "string",
        enum: ["added", "removed", "context"],
        description: "Kind of diff line. Requires file_path and line.",
      },
      line_side: {
        type: "string",
        enum: ["old", "new"],
        description: "Diff side. Defaults to old for removed lines and new otherwise.",
      },
    },
    required: ["workspace", "repository", "pull_request_id", "comment"],
    additionalProperties: false,
  },
  async handle(args, client) {
    const input = parsePullRequestCommentArgs(args);
    const createdComment = await client.addPullRequestComment(
      input.workspace,
      input.repository,
      input.pull_request_id,
      {
        comment: input.comment,
        filePath: input.file_path,
        sourceFilePath: input.source_file_path,
        line: input.line,
        lineType: input.line_type,
        lineSide: input.line_side,
      },
    );
    return jsonTextResult(createdComment);
  },
};
