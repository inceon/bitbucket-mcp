import type { BitbucketConfig } from "./config.js";
import { BitbucketHttpError } from "./errors.js";

export type BitbucketProvider = "cloud" | "server";
export type FetchFunction = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface PullRequestDiff {
  provider: BitbucketProvider;
  pull_request_id: number;
  rawDiff: string;
  files?: unknown[];
  truncated: boolean;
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

function truncateUtf8(value: string, maxBytes: number): { text: string; truncated: boolean } {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.byteLength <= maxBytes) {
    return { text: value, truncated: false };
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });
  let end = maxBytes;
  while (end > 0) {
    try {
      return { text: decoder.decode(bytes.subarray(0, end)), truncated: true };
    } catch {
      end -= 1;
    }
  }

  return { text: "", truncated: true };
}

export class BitbucketClient {
  readonly provider: BitbucketProvider;
  readonly baseUrl: string;

  private readonly token: string;
  private readonly username?: string;
  private readonly authType: BitbucketConfig["authType"];
  private readonly maxDiffBytes: number;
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
    this.baseUrl = appendApiPath(
      configuredUrl,
      this.provider === "cloud" ? "/2.0" : "/rest/api/1.0",
    ).toString().replace(/\/$/, "");
    this.token = config.token;
    this.username = config.username;
    this.authType = config.authType;
    this.maxDiffBytes = config.maxDiffBytes;
    this.fetchFunction = fetchFunction;
  }

  async getPullRequest(workspace: string, repository: string, pullRequestId: number): Promise<unknown> {
    return this.requestJson(this.pullRequestPath(workspace, repository, pullRequestId));
  }

  async getPullRequestDiff(
    workspace: string,
    repository: string,
    pullRequestId: number,
  ): Promise<PullRequestDiff> {
    const root = this.pullRequestPath(workspace, repository, pullRequestId);
    const rawDiff = await this.requestText(`${root}/diff`);
    const truncatedDiff = truncateUtf8(rawDiff, this.maxDiffBytes);
    const filesPayload = await this.getPullRequestChangesOrDiffstat(workspace, repository, pullRequestId);
    const files = this.extractFiles(filesPayload);

    return {
      provider: this.provider,
      pull_request_id: pullRequestId,
      rawDiff: truncatedDiff.text,
      ...(files === undefined ? {} : { files }),
      truncated: truncatedDiff.truncated,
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
      if (error instanceof BitbucketHttpError) {
        return undefined;
      }
      throw error;
    }
  }

  private pullRequestPath(workspace: string, repository: string, pullRequestId: number): string {
    const encodedWorkspace = encodePathSegment(workspace);
    const encodedRepository = encodePathSegment(repository);
    if (this.provider === "cloud") {
      return `/repositories/${encodedWorkspace}/${encodedRepository}/pullrequests/${pullRequestId}`;
    }
    return `/projects/${encodedWorkspace}/repos/${encodedRepository}/pull-requests/${pullRequestId}`;
  }

  private extractFiles(payload: unknown): unknown[] | undefined {
    if (typeof payload !== "object" || payload === null) {
      return undefined;
    }
    const values = (payload as { values?: unknown }).values;
    return Array.isArray(values) ? values : undefined;
  }

  private authorizationHeader(): string {
    if (this.authType === "basic") {
      return `Basic ${Buffer.from(`${this.username ?? ""}:${this.token}`, "utf8").toString("base64")}`;
    }
    return `Bearer ${this.token}`;
  }

  private async requestJson(endpoint: string): Promise<unknown> {
    const response = await this.request(endpoint, "application/json");
    return response.json() as Promise<unknown>;
  }

  private async requestText(endpoint: string): Promise<string> {
    const response = await this.request(endpoint, "text/plain, application/json;q=0.9");
    return response.text();
  }

  private async request(endpoint: string, accept: string): Promise<Response> {
    const response = await this.fetchFunction(`${this.baseUrl}${endpoint}`, {
      method: "GET",
      headers: {
        Accept: accept,
        Authorization: this.authorizationHeader(),
      },
    });

    if (!response.ok) {
      const responseBody = await response.text();
      throw new BitbucketHttpError(
        response.status,
        endpoint,
        this.redact(responseBody).replace(/\s+/g, " ").trim().slice(0, 500),
      );
    }

    return response;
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
