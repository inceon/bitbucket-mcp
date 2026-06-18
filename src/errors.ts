export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export class BitbucketHttpError extends Error {
  readonly status: number;
  readonly endpoint: string;

  constructor(status: number, endpoint: string, bodySnippet: string) {
    const suffix = bodySnippet ? `: ${bodySnippet}` : "";
    super(`Bitbucket request failed with HTTP ${status} for ${endpoint}${suffix}`);
    this.name = "BitbucketHttpError";
    this.status = status;
    this.endpoint = endpoint;
  }
}
