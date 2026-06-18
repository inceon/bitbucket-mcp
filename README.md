# Bitbucket MCP Server

A read-only Model Context Protocol server for retrieving pull request metadata and diffs from Bitbucket Cloud or Bitbucket Server/Data Center. It uses the official TypeScript MCP SDK and stdio transport.

## Installation

Requires Node.js 18 or newer.

```bash
npm install
npm run build
```

For local development, run `npm run dev`. For the compiled server, run `npm start`.

## Environment variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `BITBUCKET_URL` | Yes | - | Bitbucket base URL, such as `https://api.bitbucket.org` or `https://bitbucket.example.com/bitbucket` |
| `BITBUCKET_TOKEN` | Yes | - | API token, app password, or personal access token |
| `BITBUCKET_AUTH_TYPE` | No | `bearer` | `bearer` or `basic` |
| `BITBUCKET_USERNAME` | For basic auth | - | Username paired with the token for basic auth |
| `BITBUCKET_MAX_DIFF_BYTES` | No | `1000000` | Maximum UTF-8 byte size returned in `rawDiff` |

The server writes startup errors only to stderr and never logs credentials.

## MCP configuration

Claude Desktop configuration:

```json
{
  "mcpServers": {
    "bitbucket": {
      "command": "node",
      "args": ["/absolute/path/to/my-bitbucket-mcp/dist/index.js"],
      "env": {
        "BITBUCKET_URL": "https://api.bitbucket.org",
        "BITBUCKET_TOKEN": "your-token"
      }
    }
  }
}
```

Codex `config.toml` configuration:

```toml
[mcp_servers.bitbucket]
command = "node"
args = ["/absolute/path/to/my-bitbucket-mcp/dist/index.js"]

[mcp_servers.bitbucket.env]
BITBUCKET_URL = "https://api.bitbucket.org"
BITBUCKET_TOKEN = "your-token"
```

## Tools

Retrieve pull request metadata:

```json
{
  "name": "get_pull_request",
  "arguments": {
    "workspace": "my-workspace",
    "repository": "my-repository",
    "pull_request_id": 123
  }
}
```

Retrieve the raw diff and structured changed files when available:

```json
{
  "name": "get_pull_request_diff",
  "arguments": {
    "workspace": "PROJECT_KEY",
    "repository": "my-repository",
    "pull_request_id": 123
  }
}
```

Diff output includes `provider`, `pull_request_id`, `rawDiff`, optional `files`, and `truncated`. Truncation respects UTF-8 character boundaries.

## Provider behavior

The URL host determines the provider. `bitbucket.org` and `api.bitbucket.org` use Bitbucket Cloud; all other hosts use Server/Data Center.

Cloud URLs are normalized to one `/2.0` API prefix and use:

- `/repositories/{workspace}/{repository}/pullrequests/{id}`
- `/repositories/{workspace}/{repository}/pullrequests/{id}/diff`
- `/repositories/{workspace}/{repository}/pullrequests/{id}/diffstat`

Server/Data Center URLs preserve a context path such as `/bitbucket`, normalize to one `/rest/api/1.0` prefix, and use:

- `/projects/{project}/repos/{repository}/pull-requests/{id}`
- `/projects/{project}/repos/{repository}/pull-requests/{id}/diff`
- `/projects/{project}/repos/{repository}/pull-requests/{id}/changes`

The optional `diffstat` or `changes` request is omitted from the result when the Bitbucket instance does not provide it.

## Verification

```bash
npm run build
npm test
```
