import type { BitbucketConfig } from "./config.js";
import { z } from "zod";
import { BitbucketHttpError } from "./errors.js";
import {
  filterRawDiff,
  filterStructuredFiles,
  normalizeIgnorePatterns,
} from "./ignore.js";

export type BitbucketProvider = "cloud" | "server";
export type FetchFunction = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type DiffTruncationReason = "input_limit" | "output_limit" | "provider_limit";
export type DiffSource = "provider_raw" | "server_structured";
export type DiffFilesLimitReason = "max_files" | "max_pages";
export type CommentLimitReason = "max_comments" | "max_pages";
export type CommitLimitReason = "max_commits" | "max_pages";

export interface PullRequestDiffFilesStatus {
  available: boolean;
  complete: boolean;
  returned: number;
  reason?: "unsupported" | DiffFilesLimitReason;
}

export interface PullRequestCommentsStatus {
  complete: boolean;
  returned: number;
  reason?: CommentLimitReason;
}

export interface PullRequestComments {
  provider: BitbucketProvider;
  pull_request_id: number;
  comments: unknown[];
  commentsStatus: PullRequestCommentsStatus;
}

export interface PullRequestCommitsStatus {
  complete: boolean;
  returned: number;
  reason?: CommitLimitReason;
}

export interface PullRequestCommits {
  provider: BitbucketProvider;
  pull_request_id: number;
  commits: unknown[];
  commitsStatus: PullRequestCommitsStatus;
}

export interface PullRequestChangedFile {
  path: string;
  status: string;
  oldPath?: string;
}

export interface PullRequestDiff {
  provider: BitbucketProvider;
  pull_request_id: number;
  rawDiff: string;
  rawDiffBytes: number;
  rawDiffSource: DiffSource;
  files?: PullRequestChangedFile[];
  filesStatus: PullRequestDiffFilesStatus;
  truncated: boolean;
  truncationReason?: DiffTruncationReason;
  ignored?: {
    patterns: string[];
    files: string[];
    rawDiffFiltered: boolean;
  };
}

export interface PullRequestDiffOptions {
  ignorePatterns?: readonly string[];
  path?: string;
  context?: number;
  ignoreWhitespace?: boolean;
  renames?: boolean;
}

export type CommentLineType = "added" | "removed" | "context";
export type CommentLineSide = "old" | "new";

export interface PullRequestCommentInput {
  comment: string;
  filePath?: string;
  sourceFilePath?: string;
  line?: number;
  lineType?: CommentLineType;
  lineSide?: CommentLineSide;
}

export interface CreatePullRequestInput {
  sourceBranch: string;
  destinationBranch: string;
  title: string;
  description?: string;
}

function appendApiPath(url: URL, marker: string): URL {
  const normalized = new URL(url.origin);
  const path = url.pathname.replace(/\/+$/, "");
  const markerIndex = path.toLowerCase().indexOf(marker.toLowerCase());
  const prefix = markerIndex >= 0 ? path.slice(0, markerIndex) : path;
  normalized.pathname = `${prefix}${marker}`.replace(/\/{2,}/g, "/");
  return normalized;
}

function encodePathSegment(value: string): string {
  return encodeURIComponent(value);
}

function utf8Length(value: string): number {
  let bytes = 0;
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
  }
  return bytes;
}

function extractServerActivityComments(activities: unknown[]): unknown[] {
  return activities.flatMap((activity) => {
    if (typeof activity !== "object" || activity === null || !("comment" in activity)) {
      return [];
    }
    const comment = activity.comment;
    return comment === undefined || comment === null ? [] : [comment];
  });
}


function truncateUtf8(value: string, maxBytes: number): {
  text: string;
  bytes: number;
  truncated: boolean;
} {
  let bytes = 0;
  let end = 0;
  for (const character of value) {
    const characterBytes = utf8Length(character);
    if (bytes + characterBytes > maxBytes) {
      return { text: value.slice(0, end), bytes, truncated: true };
    }
    bytes += characterBytes;
    end += character.length;
  }
  return { text: value, bytes, truncated: false };
}

function trimIncompleteUtf8(bytes: Uint8Array): Uint8Array {
  if (bytes.length === 0) {
    return bytes;
  }
  let leadIndex = bytes.length - 1;
  while (leadIndex >= 0 && ((bytes[leadIndex] ?? 0) & 0xc0) === 0x80) {
    leadIndex -= 1;
  }
  if (leadIndex < 0) {
    return bytes.subarray(0, 0);
  }
  const lead = bytes[leadIndex] ?? 0;
  const expected = lead < 0x80 ? 1 : lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : lead < 0xf8 ? 4 : 1;
  return bytes.length - leadIndex < expected ? bytes.subarray(0, leadIndex) : bytes;
}

const ServerDiffSegmentTypeSchema = z.enum(["CONTEXT", "ADDED", "REMOVED"]);
const ServerDiffPathSchema = z.object({
  toString: z.string().optional(),
  components: z.array(z.string()).optional(),
}).passthrough();
const ServerDiffLineSchema = z.object({
  line: z.string(),
  truncated: z.boolean().optional(),
}).passthrough();
const ServerDiffSegmentSchema = z.object({
  type: ServerDiffSegmentTypeSchema,
  lines: z.array(ServerDiffLineSchema),
  truncated: z.boolean().optional(),
}).passthrough();
const ServerDiffHunkSchema = z.object({
  sourceLine: z.number().int(),
  sourceSpan: z.number().int(),
  destinationLine: z.number().int(),
  destinationSpan: z.number().int(),
  context: z.string().optional(),
  segments: z.array(ServerDiffSegmentSchema),
  truncated: z.boolean().optional(),
}).passthrough();
const ServerDiffEntrySchema = z.object({
  source: ServerDiffPathSchema.nullish(),
  destination: ServerDiffPathSchema.nullish(),
  hunks: z.array(ServerDiffHunkSchema).default([]),
  binary: z.boolean().optional(),
  percentUnchanged: z.number().optional(),
  truncated: z.boolean().optional(),
}).passthrough();
const ServerDiffResponseSchema = z.object({
  diffs: z.array(ServerDiffEntrySchema),
  truncated: z.boolean().optional(),
}).passthrough();

const CloudChangedFileSchema = z.object({
  status: z.string(),
  old: z.object({ path: z.string() }).nullish(),
  new: z.object({ path: z.string() }).nullish(),
}).passthrough();
const ServerChangedFileSchema = z.object({
  type: z.string(),
  path: ServerDiffPathSchema,
  srcPath: ServerDiffPathSchema.nullish(),
}).passthrough();

const SERVER_CHANGE_STATUS: Record<string, string> = {
  ADD: "added",
  COPY: "copied",
  DELETE: "removed",
  MODIFY: "modified",
  MOVE: "renamed",
};

const PREFIX_BY_SEGMENT_TYPE: Record<z.infer<typeof ServerDiffSegmentTypeSchema>, string> = {
  CONTEXT: " ",
  ADDED: "+",
  REMOVED: "-",
};

function normalizeServerDiff(payload: unknown): { text: string; truncated: boolean } {
  const response = ServerDiffResponseSchema.parse(payload);
  const output: string[] = [];
  let truncated = response.truncated === true;

  for (const diff of response.diffs) {
    const sourcePath = extractServerPath(diff.source);
    const destinationPath = extractServerPath(diff.destination);
    if (sourcePath === undefined && destinationPath === undefined) {
      throw new TypeError("Bitbucket Server diff entry must contain a source or destination path");
    }
    const oldPath = sourcePath ?? destinationPath as string;
    const newPath = destinationPath ?? sourcePath as string;
    output.push(`diff --git a/${oldPath} b/${newPath}\n`);
    if (sourcePath !== undefined && destinationPath !== undefined && sourcePath !== destinationPath) {
      if (diff.percentUnchanged !== undefined && diff.percentUnchanged >= 0) {
        output.push(`similarity index ${diff.percentUnchanged}%\n`);
      }
      output.push(`rename from ${sourcePath}\n`, `rename to ${destinationPath}\n`);
    }
    output.push(
      sourcePath === undefined ? "--- /dev/null\n" : `--- a/${sourcePath}\n`,
      destinationPath === undefined ? "+++ /dev/null\n" : `+++ b/${destinationPath}\n`,
    );
    truncated ||= diff.truncated === true;

    if (diff.binary === true) {
      output.push(`Binary files a/${oldPath} and b/${newPath} differ\n`);
      continue;
    }
    for (const hunk of diff.hunks) {
      const context = hunk.context ? ` ${hunk.context}` : "";
      output.push(
        `@@ -${hunk.sourceLine},${hunk.sourceSpan} +${hunk.destinationLine},${hunk.destinationSpan} @@${context}\n`,
      );
      truncated ||= hunk.truncated === true;

      for (const segment of hunk.segments) {
        const prefix = PREFIX_BY_SEGMENT_TYPE[segment.type];
        truncated ||= segment.truncated === true;
        for (const line of segment.lines) {
          output.push(`${prefix}${line.line}\n`);
          truncated ||= line.truncated === true;
        }
      }
    }
  }

  return { text: output.join(""), truncated };
}

function extractServerPath(
  value: z.infer<typeof ServerDiffPathSchema> | null | undefined,
): string | undefined {
  if (value?.toString !== undefined) {
    return value.toString;
  }
  return value?.components?.join("/");
}

function compactChangedFiles(
  provider: BitbucketProvider,
  files: readonly unknown[],
): PullRequestChangedFile[] {
  if (provider === "cloud") {
    return files.map((value) => {
      const file = CloudChangedFileSchema.parse(value);
      const path = file.new?.path ?? file.old?.path;
      if (path === undefined) {
        throw new TypeError("Bitbucket Cloud changed file must contain an old or new path");
      }
      const oldPath = file.old?.path;
      return {
        path,
        status: file.status.toLowerCase(),
        ...(oldPath === undefined || oldPath === path ? {} : { oldPath }),
      };
    });
  }

  return files.map((value) => {
    const file = ServerChangedFileSchema.parse(value);
    const path = extractServerPath(file.path);
    if (path === undefined) {
      throw new TypeError("Bitbucket Server changed file must contain a path");
    }
    const oldPath = extractServerPath(file.srcPath);
    return {
      path,
      status: SERVER_CHANGE_STATUS[file.type] ?? file.type.toLowerCase(),
      ...(oldPath === undefined || oldPath === path ? {} : { oldPath }),
    };
  });
}

export class BitbucketClient {
  readonly provider: BitbucketProvider;
  readonly baseUrl: string;

  private readonly token: string;
  private readonly username?: string;
  private readonly authType: BitbucketConfig["authType"];
  private readonly maxDiffBytes: number;
  private readonly maxDiffInputBytes: number;
  private readonly maxJsonBytes: number;
  private readonly maxCommentCount: number;
  private readonly maxCommentPages: number;
  private readonly maxCommitCount: number;
  private readonly maxCommitPages: number;
  private readonly maxDiffFiles: number;
  private readonly maxDiffPages: number;
  private readonly requestTimeoutMs: number;
  private readonly enableWriteTools: boolean;
  private readonly ignorePatterns: string[];
  private readonly fetchFunction: FetchFunction;

  constructor(config: BitbucketConfig, fetchFunction: FetchFunction = fetch) {
    let configuredUrl: URL;
    try {
      configuredUrl = new URL(config.url);
    } catch {
      throw new TypeError("BITBUCKET_URL must be a valid absolute URL");
    }

    const host = configuredUrl.hostname.toLowerCase();
    this.provider = host === "bitbucket.org" || host === "api.bitbucket.org" ? "cloud" : "server";
    if (host === "bitbucket.org") {
      configuredUrl.hostname = "api.bitbucket.org";
    }
    this.baseUrl = appendApiPath(
      configuredUrl,
      this.provider === "cloud" ? "/2.0" : "/rest/api/1.0",
    ).toString().replace(/\/$/, "");
    this.token = config.token;
    this.username = config.username;
    this.authType = config.authType;
    this.maxDiffBytes = config.maxDiffBytes;
    this.maxDiffInputBytes = config.maxDiffInputBytes ?? Math.max(config.maxDiffBytes, 10_000_000);
    this.maxJsonBytes = config.maxJsonBytes ?? 10_000_000;
    this.maxCommentCount = config.maxCommentCount ?? 5_000;
    this.maxCommentPages = config.maxCommentPages ?? 100;
    this.maxCommitCount = config.maxCommitCount ?? 5_000;
    this.maxCommitPages = config.maxCommitPages ?? 100;
    this.maxDiffFiles = config.maxDiffFiles ?? 5_000;
    this.maxDiffPages = config.maxDiffPages ?? 100;
    this.requestTimeoutMs = config.requestTimeoutMs ?? 30_000;
    this.enableWriteTools = config.enableWriteTools;
    this.ignorePatterns = config.ignorePatterns;
    this.fetchFunction = fetchFunction;
  }

  async getPullRequest(workspace: string, repository: string, pullRequestId: number): Promise<unknown> {
    return this.requestJson(this.pullRequestPath(workspace, repository, pullRequestId));
  }

  async getPullRequestComments(
    workspace: string,
    repository: string,
    pullRequestId: number,
  ): Promise<PullRequestComments> {
    const root = this.pullRequestPath(workspace, repository, pullRequestId);
    const endpoint = `${root}/${this.provider === "cloud" ? "comments" : "activities"}`;
    const firstEndpoint = `${endpoint}?${this.provider === "cloud" ? "pagelen" : "limit"}=100`;
    const comments: unknown[] = [];
    const seenContinuations = new Set<string>();
    let payload = await this.requestJson(firstEndpoint);
    let pages = 0;

    while (true) {
      pages += 1;
      if (typeof payload !== "object" || payload === null) {
        throw new TypeError("Bitbucket pull request comments response must be an object");
      }
      const record = payload as Record<string, unknown>;
      if (!Array.isArray(record.values)) {
        throw new TypeError("Bitbucket pull request comments response must contain a values array");
      }

      const pageComments = this.provider === "cloud"
        ? record.values
        : extractServerActivityComments(record.values);
      const remaining = this.maxCommentCount - comments.length;
      comments.push(...pageComments.slice(0, remaining));
      if (pageComments.length > remaining) {
        return this.pullRequestCommentsResult(pullRequestId, comments, "max_comments");
      }

      let continuation: string | undefined;
      if (this.provider === "cloud") {
        if (record.next !== undefined && typeof record.next !== "string") {
          throw new TypeError("Bitbucket Cloud comments next link must be a string");
        }
        continuation = record.next as string | undefined;
      } else if (record.isLastPage === false) {
        if (!Number.isSafeInteger(record.nextPageStart) || (record.nextPageStart as number) < 0) {
          throw new TypeError("Bitbucket Server comments response is missing nextPageStart");
        }
        continuation = `${endpoint}?limit=100&start=${record.nextPageStart as number}`;
      }

      if (continuation === undefined) {
        return this.pullRequestCommentsResult(pullRequestId, comments);
      }
      if (comments.length >= this.maxCommentCount) {
        return this.pullRequestCommentsResult(pullRequestId, comments, "max_comments");
      }
      if (pages >= this.maxCommentPages) {
        return this.pullRequestCommentsResult(pullRequestId, comments, "max_pages");
      }
      if (seenContinuations.has(continuation)) {
        throw new TypeError("Bitbucket pull request comments pagination returned a repeated continuation");
      }
      seenContinuations.add(continuation);
      payload = await this.requestJson(continuation);
    }
  }

  async getPullRequestCommits(
    workspace: string,
    repository: string,
    pullRequestId: number,
  ): Promise<PullRequestCommits> {
    const root = this.pullRequestPath(workspace, repository, pullRequestId);
    const endpoint = `${root}/commits`;
    const firstEndpoint = `${endpoint}?${this.provider === "cloud" ? "pagelen" : "limit"}=100`;
    const commits: unknown[] = [];
    const seenContinuations = new Set<string>();
    let payload = await this.requestJson(firstEndpoint);
    let pages = 0;

    while (true) {
      pages += 1;
      if (typeof payload !== "object" || payload === null) {
        throw new TypeError("Bitbucket pull request commits response must be an object");
      }
      const record = payload as Record<string, unknown>;
      if (!Array.isArray(record.values)) {
        throw new TypeError("Bitbucket pull request commits response must contain a values array");
      }

      const remaining = this.maxCommitCount - commits.length;
      commits.push(...record.values.slice(0, remaining));
      if (record.values.length > remaining) {
        return this.pullRequestCommitsResult(pullRequestId, commits, "max_commits");
      }

      let continuation: string | undefined;
      if (this.provider === "cloud") {
        if (record.next !== undefined && typeof record.next !== "string") {
          throw new TypeError("Bitbucket Cloud commits next link must be a string");
        }
        continuation = record.next as string | undefined;
      } else if (record.isLastPage === false) {
        if (!Number.isSafeInteger(record.nextPageStart) || (record.nextPageStart as number) < 0) {
          throw new TypeError("Bitbucket Server commits response is missing nextPageStart");
        }
        continuation = `${endpoint}?limit=100&start=${record.nextPageStart as number}`;
      }

      if (continuation === undefined) {
        return this.pullRequestCommitsResult(pullRequestId, commits);
      }
      if (commits.length >= this.maxCommitCount) {
        return this.pullRequestCommitsResult(pullRequestId, commits, "max_commits");
      }
      if (pages >= this.maxCommitPages) {
        return this.pullRequestCommitsResult(pullRequestId, commits, "max_pages");
      }
      if (seenContinuations.has(continuation)) {
        throw new TypeError("Bitbucket pull request commits pagination returned a repeated continuation");
      }
      seenContinuations.add(continuation);
      payload = await this.requestJson(continuation);
    }
  }

  async getPullRequestDiff(
    workspace: string,
    repository: string,
    pullRequestId: number,
    options: readonly string[] | PullRequestDiffOptions = {},
  ): Promise<PullRequestDiff> {
    const resolvedOptions: PullRequestDiffOptions = Array.isArray(options)
      ? { ignorePatterns: options }
      : options as PullRequestDiffOptions;
    const root = this.pullRequestPath(workspace, repository, pullRequestId);
    const rawDiffResponse = await this.getDiffText(root, resolvedOptions);
    const combinedPatterns = normalizeIgnorePatterns([
      ...this.ignorePatterns,
      ...(resolvedOptions.ignorePatterns ?? []),
    ]);
    const filteredDiff = filterRawDiff(rawDiffResponse.text, combinedPatterns);
    const truncatedDiff = truncateUtf8(filteredDiff.rawDiff, this.maxDiffBytes);
    const structuredFiles = await this.getPaginatedPullRequestFiles(
      workspace,
      repository,
      pullRequestId,
    );
    const filteredFiles = filterStructuredFiles(structuredFiles.files, combinedPatterns);
    const allCompactFiles = filteredFiles.files === undefined
      ? undefined
      : compactChangedFiles(this.provider, filteredFiles.files);
    const compactFiles = resolvedOptions.path === undefined
      ? allCompactFiles
      : allCompactFiles?.filter((file) =>
        file.path === resolvedOptions.path || file.oldPath === resolvedOptions.path
      );
    const ignoredFiles = Array.from(new Set([
      ...filteredDiff.ignoredPaths,
      ...filteredFiles.ignoredPaths,
    ])).sort();
    const truncationReason: DiffTruncationReason | undefined =
      rawDiffResponse.truncationReason
      ?? (truncatedDiff.truncated ? "output_limit" : undefined);

    return {
      provider: this.provider,
      pull_request_id: pullRequestId,
      rawDiff: truncatedDiff.text,
      rawDiffBytes: truncatedDiff.bytes,
      rawDiffSource: rawDiffResponse.source,
      ...(compactFiles === undefined ? {} : { files: compactFiles }),
      filesStatus: {
        ...structuredFiles.status,
        returned: compactFiles?.length ?? 0,
      },
      truncated: truncationReason !== undefined,
      ...(truncationReason === undefined ? {} : { truncationReason }),
      ...(combinedPatterns.length === 0 ? {} : {
        ignored: {
          patterns: combinedPatterns,
          files: ignoredFiles,
          rawDiffFiltered: filteredDiff.filtered,
        },
      }),
    };
  }

  async getPullRequestChangesOrDiffstat(
    workspace: string,
    repository: string,
    pullRequestId: number,
  ): Promise<unknown | undefined> {
    const root = this.pullRequestPath(workspace, repository, pullRequestId);
    const endpoint = `${root}/${this.provider === "cloud" ? "diffstat" : "changes"}`;

    try {
      return await this.requestJson(endpoint);
    } catch (error) {
      if (error instanceof BitbucketHttpError && error.status === 404) {
        return undefined;
      }
      throw error;
    }
  }

  async createPullRequest(
    workspace: string,
    repository: string,
    input: CreatePullRequestInput,
  ): Promise<unknown> {
    if (!this.enableWriteTools) {
      throw new Error(
        "Pull request creation is disabled. Set BITBUCKET_ENABLE_WRITE_TOOLS=true to enable write tools.",
      );
    }

    const encodedWorkspace = encodePathSegment(workspace);
    const encodedRepository = encodePathSegment(repository);
    const endpoint = this.provider === "cloud"
      ? `/repositories/${encodedWorkspace}/${encodedRepository}/pullrequests`
      : `/projects/${encodedWorkspace}/repos/${encodedRepository}/pull-requests`;
    const body = this.provider === "cloud"
      ? {
        title: input.title,
        ...(input.description === undefined ? {} : { description: input.description }),
        source: { branch: { name: input.sourceBranch } },
        destination: { branch: { name: input.destinationBranch } },
      }
      : {
        title: input.title,
        ...(input.description === undefined ? {} : { description: input.description }),
        fromRef: { id: `refs/heads/${input.sourceBranch}` },
        toRef: { id: `refs/heads/${input.destinationBranch}` },
      };

    return this.requestJson(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async addPullRequestComment(
    workspace: string,
    repository: string,
    pullRequestId: number,
    input: PullRequestCommentInput,
  ): Promise<unknown> {
    if (!this.enableWriteTools) {
      throw new Error(
        "Comment creation is disabled. Set BITBUCKET_ENABLE_WRITE_TOOLS=true to enable write tools.",
      );
    }

    const endpoint = `${this.pullRequestPath(workspace, repository, pullRequestId)}/comments`;
    const body = this.provider === "cloud"
      ? this.cloudCommentBody(input)
      : this.serverCommentBody(input);

    return this.requestJson(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  private cloudCommentBody(input: PullRequestCommentInput): Record<string, unknown> {
    const body: Record<string, unknown> = { content: { raw: input.comment } };
    if (input.filePath) {
      const inline: Record<string, unknown> = { path: input.filePath };
      if (input.line !== undefined && input.lineSide) {
        inline[input.lineSide === "new" ? "to" : "from"] = input.line;
      }
      body.inline = inline;
    }
    return body;
  }

  private serverCommentBody(input: PullRequestCommentInput): Record<string, unknown> {
    const body: Record<string, unknown> = { text: input.comment };
    if (input.filePath) {
      const anchor: Record<string, unknown> = { path: input.filePath };
      if (input.sourceFilePath) {
        anchor.srcPath = input.sourceFilePath;
      }
      if (input.line !== undefined && input.lineType && input.lineSide) {
        anchor.line = input.line;
        anchor.lineType = input.lineType.toUpperCase();
        anchor.fileType = input.lineSide === "new" ? "TO" : "FROM";
      }
      body.anchor = anchor;
    }
    return body;
  }

  private pullRequestPath(workspace: string, repository: string, pullRequestId: number): string {
    const encodedWorkspace = encodePathSegment(workspace);
    const encodedRepository = encodePathSegment(repository);
    if (this.provider === "cloud") {
      return `/repositories/${encodedWorkspace}/${encodedRepository}/pullrequests/${pullRequestId}`;
    }
    return `/projects/${encodedWorkspace}/repos/${encodedRepository}/pull-requests/${pullRequestId}`;
  }

  private diffEndpoint(root: string, options: PullRequestDiffOptions): string {
    const parameters = new URLSearchParams();
    if (this.provider === "cloud") {
      if (options.path !== undefined) {
        parameters.set("path", options.path);
      }
      if (options.context !== undefined) {
        parameters.set("context", String(options.context));
      }
      if (options.ignoreWhitespace !== undefined) {
        parameters.set("ignore_whitespace", String(options.ignoreWhitespace));
      }
      if (options.renames !== undefined) {
        parameters.set("renames", String(options.renames));
      }
    } else {
      if (options.renames !== undefined) {
        throw new TypeError("renames diff option is supported only for Bitbucket Cloud");
      }
      if (options.context !== undefined) {
        parameters.set("contextLines", String(options.context));
      }
      if (options.ignoreWhitespace) {
        parameters.set("whitespace", "ignore-all");
      }
    }
    const query = parameters.toString();
    const endpoint = this.provider === "server" && options.path !== undefined
      ? `${root}/diff/${encodeURIComponent(options.path)}`
      : `${root}/diff`;
    return `${endpoint}${query === "" ? "" : `?${query}`}`;
  }

  private async getDiffText(
    root: string,
    options: PullRequestDiffOptions,
  ): Promise<{
    text: string;
    source: DiffSource;
    truncated: boolean;
    truncationReason?: DiffTruncationReason;
  }> {
    const endpoint = this.diffEndpoint(root, options);
    if (this.provider === "cloud") {
      const response = await this.requestTextLimited(endpoint, this.maxDiffInputBytes);
      return {
        text: response.text,
        source: "provider_raw",
        truncated: response.truncated,
        ...(response.truncated ? { truncationReason: "input_limit" as const } : {}),
      };
    }

    const response = normalizeServerDiff(await this.requestJson(endpoint));
    return {
      text: response.text,
      source: "server_structured",
      truncated: response.truncated,
      ...(response.truncated ? { truncationReason: "provider_limit" as const } : {}),
    };
  }

  private async getPaginatedPullRequestFiles(
    workspace: string,
    repository: string,
    pullRequestId: number,
  ): Promise<{ files?: unknown[]; status: PullRequestDiffFilesStatus }> {
    const root = this.pullRequestPath(workspace, repository, pullRequestId);
    const firstEndpoint = `${root}/${this.provider === "cloud" ? "diffstat" : "changes"}`;
    let payload = await this.getPullRequestChangesOrDiffstat(workspace, repository, pullRequestId);
    if (payload === undefined) {
      return {
        status: { available: false, complete: false, returned: 0, reason: "unsupported" },
      };
    }

    const files: unknown[] = [];
    const seenContinuations = new Set<string>();
    let pages = 0;
    while (true) {
      pages += 1;
      if (typeof payload !== "object" || payload === null) {
        throw new TypeError("Bitbucket changed-file response must be an object");
      }
      const record = payload as Record<string, unknown>;
      if (!Array.isArray(record.values)) {
        throw new TypeError("Bitbucket changed-file response must contain a values array");
      }

      const remaining = this.maxDiffFiles - files.length;
      files.push(...record.values.slice(0, remaining));
      if (record.values.length > remaining) {
        return {
          files,
          status: { available: true, complete: false, returned: files.length, reason: "max_files" },
        };
      }

      let continuation: string | undefined;
      if (this.provider === "cloud") {
        if (record.next !== undefined && typeof record.next !== "string") {
          throw new TypeError("Bitbucket Cloud diffstat next link must be a string");
        }
        continuation = record.next as string | undefined;
      } else if (record.isLastPage === false) {
        if (!Number.isSafeInteger(record.nextPageStart) || (record.nextPageStart as number) < 0) {
          throw new TypeError("Bitbucket Server changes response is missing nextPageStart");
        }
        continuation = `${firstEndpoint}?start=${record.nextPageStart as number}`;
      }

      if (continuation === undefined) {
        return {
          files,
          status: { available: true, complete: true, returned: files.length },
        };
      }
      if (files.length >= this.maxDiffFiles) {
        return {
          files,
          status: { available: true, complete: false, returned: files.length, reason: "max_files" },
        };
      }
      if (pages >= this.maxDiffPages) {
        return {
          files,
          status: { available: true, complete: false, returned: files.length, reason: "max_pages" },
        };
      }
      if (seenContinuations.has(continuation)) {
        throw new TypeError("Bitbucket changed-file pagination returned a repeated continuation");
      }
      seenContinuations.add(continuation);
      payload = await this.requestJson(continuation);
    }
  }
  private pullRequestCommentsResult(
    pullRequestId: number,
    comments: unknown[],
    reason?: CommentLimitReason,
  ): PullRequestComments {
    return {
      provider: this.provider,
      pull_request_id: pullRequestId,
      comments,
      commentsStatus: {
        complete: reason === undefined,
        returned: comments.length,
        ...(reason === undefined ? {} : { reason }),
      },
    };
  }
  private pullRequestCommitsResult(
    pullRequestId: number,
    commits: unknown[],
    reason?: CommitLimitReason,
  ): PullRequestCommits {
    return {
      provider: this.provider,
      pull_request_id: pullRequestId,
      commits,
      commitsStatus: {
        complete: reason === undefined,
        returned: commits.length,
        ...(reason === undefined ? {} : { reason }),
      },
    };
  }

  private authorizationHeader(): string {
    if (this.authType === "basic") {
      return `Basic ${Buffer.from(`${this.username ?? ""}:${this.token}`, "utf8").toString("base64")}`;
    }
    return `Bearer ${this.token}`;
  }

  private async requestJson(endpoint: string, init: RequestInit = {}): Promise<unknown> {
    const response = await this.request(endpoint, "application/json", init);
    try {
      const responseBody = await this.readResponseText(response, this.maxJsonBytes);
      if (responseBody.truncated) {
        throw new Error(`Bitbucket JSON response exceeded ${this.maxJsonBytes} bytes for ${endpoint}`);
      }
      return JSON.parse(responseBody.text) as unknown;

    } catch (error) {
      if (error instanceof DOMException && ["AbortError", "TimeoutError"].includes(error.name)) {
        throw new Error(
          `Bitbucket request timed out after ${this.requestTimeoutMs}ms for ${endpoint}`,
          { cause: error },
        );
      }
      throw error;
    }
  }

  private async requestTextLimited(
    endpoint: string,
    maxBytes: number,
  ): Promise<{ text: string; bytes: number; truncated: boolean }> {
    const response = await this.request(endpoint, "text/plain, application/json;q=0.9");
    try {
      return await this.readResponseText(response, maxBytes);
    } catch (error) {
      if (error instanceof DOMException && ["AbortError", "TimeoutError"].includes(error.name)) {
        throw new Error(
          `Bitbucket request timed out after ${this.requestTimeoutMs}ms for ${endpoint}`,
          { cause: error },
        );
      }
      throw error;
    }
  }

  private async readResponseText(
    response: Response,
    maxBytes: number,
  ): Promise<{ text: string; bytes: number; truncated: boolean }> {
    if (response.body === null) {
      return { text: "", bytes: 0, truncated: false };
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    let truncated = false;
    while (true) {
      const result = await reader.read();
      if (result.done) {
        break;
      }
      const remaining = maxBytes - bytes;
      if (remaining <= 0) {
        truncated = true;
        await reader.cancel();
        break;
      }
      const chunk = result.value.byteLength > remaining
        ? result.value.slice(0, remaining)
        : result.value;
      chunks.push(chunk);
      bytes += chunk.byteLength;
      if (chunk.byteLength < result.value.byteLength) {
        truncated = true;
        await reader.cancel();
        break;
      }
    }

    const combined = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const completeBytes = trimIncompleteUtf8(combined);
    return {
      text: new TextDecoder().decode(completeBytes),
      bytes: completeBytes.byteLength,
      truncated,
    };
  }

  private async request(endpoint: string, accept: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Accept", accept);
    headers.set("Authorization", this.authorizationHeader());
    const timeoutSignal = AbortSignal.timeout(this.requestTimeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
    const requestUrl = this.resolveRequestUrl(endpoint);

    let response: Response;
    try {
      response = await this.fetchFunction(requestUrl, {
        ...init,
        method: init.method ?? "GET",
        headers,
        signal,
      });
    } catch (error) {
      if (timeoutSignal.aborted) {
        throw new Error(
          `Bitbucket request timed out after ${this.requestTimeoutMs}ms for ${endpoint}`,
          { cause: error },
        );
      }
      throw error;
    }

    if (!response.ok) {
      let responseBody: { text: string; bytes: number; truncated: boolean };
      try {
        responseBody = await this.readResponseText(response, 4_096);
      } catch (error) {
        if (error instanceof DOMException && ["AbortError", "TimeoutError"].includes(error.name)) {
          throw new Error(
            `Bitbucket request timed out after ${this.requestTimeoutMs}ms for ${endpoint}`,
            { cause: error },
          );
        }
        throw error;
      }
      throw new BitbucketHttpError(
        response.status,
        endpoint,
        this.redact(responseBody.text).replace(/\s+/g, " ").trim().slice(0, 500),
      );
    }

    return response;
  }

  private resolveRequestUrl(endpoint: string): string {
    if (!URL.canParse(endpoint)) {
      return `${this.baseUrl}${endpoint}`;
    }
    const target = new URL(endpoint);
    const base = new URL(this.baseUrl);
    if (target.origin !== base.origin || !target.pathname.startsWith(`${base.pathname}/`)) {
      throw new TypeError("Bitbucket pagination link points outside the configured API");
    }
    return target.toString();
  }

  private redact(value: string): string {
    let redacted = value.split(this.token).join("[REDACTED]");
    if (this.username) {
      const basicValue = Buffer.from(`${this.username}:${this.token}`, "utf8").toString("base64");
      redacted = redacted.split(basicValue).join("[REDACTED]");
    }
    return redacted;
  }
}
