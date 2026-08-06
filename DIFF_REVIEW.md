# Pull-request diff response review

**Scope:** `get_pull_request_diff`, with an assessment of Atlassian Rovo MCP's `bitbucketPullRequest.diff` capability.

## Executive decision

Keep the direct Bitbucket API implementation authoritative. It supports Bitbucket Cloud plus Server/Data Center and exposes a local contract for filtering and truncation. Correct the response-completeness and failure-transparency issues before extending it.

Do **not** replace it with Rovo based solely on the supported-tools page. Rovo documents that `bitbucketPullRequest` has a `diff` action, but not its arguments, payload, pagination, limits, filtering, or truncation semantics.

## Implementation status

Implemented in the repository after this review:

- Paginated Cloud `diffstat` and Server/Data Center `changes`, bounded by files/pages configuration, normalized to compact `{path,status,oldPath}` entries, and reported through `filesStatus`.
- Strict partial-failure handling: only HTTP 404 becomes `unsupported`; other failures fail the tool call.
- Bounded streamed Cloud raw-diff reads and validated Server/Data Center structured-diff normalization, request deadlines, UTF-8-safe output limits, byte counts, source metadata, and truncation reasons.
- Typed review controls for path on both providers, context, whitespace, and Cloud rename detection.
- MCP `outputSchema` plus matching `structuredContent` and JSON text.
- Runtime unknown-argument validation and pure-rename/binary/quoted-path filtering coverage.
- Server/Data Center provider truncation is exposed as `provider_limit`; normalized text is identified by `rawDiffSource: "server_structured"`.
- Context-oriented defaults cap `rawDiff` at 200 KB and support Server/Data Center path-scoped diff retrieval.

The finding locations below describe the pre-implementation state. The Rovo adapter was intentionally not added: Atlassian's public page does not define a compatible wire contract, and no authorized live Rovo deployment was available for the required read-only schema/result verification.

## Findings

### 1. High — structured files can silently be incomplete

**Evidence:** `src/client.ts:119-120,142-156,222-228` reads one `diffstat` / `changes` response and returns only `payload.values`. There is no pagination traversal, cursor, or `complete` marker. `README.md:201` already records pagination as unfinished work.

**Impact:** For a large PR, a caller can interpret a partial `files` list as the complete changed-file set. This is especially unsafe when `rawDiff` is also truncated.

**Recommendation:** Follow provider pagination to a defined cap, or expose `complete`, `next`, and returned/total counts. Prefer complete results within a configurable cap for a review-oriented tool.

### 2. High — structured-file HTTP failures are presented as missing capability

**Evidence:** `src/client.ts:150-156` catches every `BitbucketHttpError` from the optional `diffstat` / `changes` endpoint and returns `undefined`. `README.md:195` says omission occurs when the instance does not provide the endpoint.

**Impact:** `403`, `429`, and `5xx` responses are indistinguishable from an unsupported endpoint. A successful raw diff can conceal missing metadata caused by permissions, rate limits, or outages.

**Recommendation:** Only suppress verified endpoint-unavailable statuses after provider-specific confirmation. Propagate authorization, rate-limit, and server failures, or return explicit availability/error metadata.

### 3. Medium — `BITBUCKET_MAX_DIFF_BYTES` is an output cap, not a resource bound

**Evidence:** `src/client.ts:115-118,242-244` first buffers the entire response with `response.text()`, filters it, then truncates it. `truncateUtf8` creates a full `Buffer` copy (`src/client.ts:50-66`). `src/client.ts:247-267` does not set a timeout or `AbortSignal`. Structured `files` has no response-size limit.

**Impact:** A very large or slow upstream response can consume memory and time before the configured 1 MB default cap applies. The returned UTF-8-safe prefix can also end in the middle of a line or hunk.

**Recommendation:** Add request deadlines; stream and stop after a safe input/output threshold when possible; avoid duplicate full-buffer allocations; expose returned byte counts and truncation reason. Document `rawDiff` as review text, not an applicable patch.

### 4. Medium — the MCP output is untyped JSON text

**Evidence:** `src/tools/get_diff.ts:21` returns `jsonTextResult`; `src/tools/types.ts:167-170` serializes the result as a single text item. `PullRequestDiff` is internal (`src/client.ts:12-22`); there is no public output schema.

**Impact:** Clients must parse JSON text and cannot rely on a schema for presence, completeness, truncation, or partial-failure semantics.

**Recommendation:** Publish a stable output schema / structured result when supported by the SDK. At minimum, document response invariants and machine-readable completeness/error fields.

### 5. Low — pure rename filtering may miss an ignored old path

**Evidence:** `src/ignore.ts:132-146` primarily reads `---` / `+++` paths and otherwise falls back to the last token of the `diff --git` header. A pure rename without those markers can omit the old path from matching.

**Impact:** An ignored generated or sensitive old path can remain in the filtered diff.

**Recommendation:** Parse both `diff --git` header paths, including quoted paths, and add coverage for pure renames, binary diffs, and quoted filenames.

### 6. Low — schema and runtime validation disagree

**Evidence:** `src/tools/types.ts:55-69` advertises `additionalProperties: false`; `parsePullRequestDiffArgs` (`src/tools/types.ts:94-104`) does not reject extra properties.

**Impact:** Calls that bypass MCP schema enforcement can silently accept misspelled arguments.

**Recommendation:** Validate unknown keys at runtime or relax the advertised schema.

## Existing strengths

- Cloud and Server/Data Center endpoint paths are encoded correctly.
- The raw diff is filtered before truncation.
- UTF-8 truncation is character-safe and signaled by `truncated`.
- Ignore patterns and ignored-file metadata are exposed.
- Tests cover Cloud/Server endpoint construction, UTF-8 boundaries, and basic filtering.

## Rovo MCP assessment

The official [Atlassian Rovo supported-tools page](https://support.atlassian.com/atlassian-rovo-mcp-server/docs/supported-tools/#read) lists `bitbucketPullRequest` read actions `list`, `get`, `comments`, and `diff`, requiring `read:pullrequest:bitbucket`.

It also states that Bitbucket tools are Cloud-only, API-token-only, require organization-admin enablement, require the workspace to be linked to an Atlassian organization, and require a `cloudId` obtained from `getAccessibleAtlassianResources`.

The page does **not** specify the `diff` action's arguments, response format, raw-patch semantics, pagination, limits, truncation, filtering, or Server/Data Center support.

The underlying [Bitbucket Cloud REST diff endpoint](https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/#api-repositories-workspace-repo-slug-pullrequests-pull-request-id-diff-get) redirects to a raw git-style `text/plain` repository diff. Its underlying endpoint supports review-oriented query options including `path`, `context`, `ignore_whitespace`, `binary`, `renames`, `merge`, and `topic`. That REST behavior is **not** proof that Rovo forwards these inputs or returns the same payload.

### Recommendation

- Keep the direct endpoint for deterministic response handling and Server/Data Center coverage.
- Consider Rovo only as a Cloud-only optional backend after examining its live `tools/list` schema and a controlled `diff` response.
- Do not silently map an unverified Rovo response into the current contract.
- Add provider-side narrowing (`path`, `context`, `ignore_whitespace`, `renames`) to the direct API contract; it reduces review volume and avoids downloading irrelevant diff content.

## Implementation prompts

Use these prompts in order. Each prompt is intentionally scoped and includes acceptance criteria.

### Step 1 — define the response contract and fix pagination

```text
Implement complete, explicit structured-file pagination for get_pull_request_diff.

Context:
- src/client.ts currently fetches one Cloud /diffstat or Server/DC /changes page and returns payload.values without a completeness indicator.
- The public response currently contains provider, pull_request_id, rawDiff, optional files, truncated, and optional ignored.

Requirements:
1. Reuse the existing BitbucketClient and provider abstractions; do not change unrelated tool behavior.
2. Follow provider-provided continuation links/cursors rather than constructing Cloud next URLs manually.
3. Add a finite configurable maximum for collected structured-file entries/pages so the operation is bounded.
4. Return explicit structured-file metadata: values, complete, and a continuation/limit reason whenever completeness is false. Preserve the existing files field only if public compatibility requires it; otherwise perform a clean migration of all callers and documentation.
5. Filter every collected page using the existing ignore filtering behavior.
6. Add deterministic Cloud and Server/DC tests for multi-page success, configured limit reached, and an empty final page.
7. Update README documentation for exact files completeness semantics.

Validation:
- Run npm run lint, npm run typecheck, npm test, and npm run build.
- Report the exact tests added and their observable contracts.
```

### Step 2 — make optional metadata failures transparent

```text
Fix get_pull_request_diff so a failed structured-file request is not silently reported as an unsupported endpoint.

Context:
- src/client.ts getPullRequestChangesOrDiffstat catches every BitbucketHttpError and returns undefined.
- README currently promises omission only when the Bitbucket instance does not provide the endpoint.

Requirements:
1. Establish provider-specific endpoint-unavailable statuses from official provider documentation or existing test fixtures; suppress only those statuses.
2. For auth failures, rate limits, server errors, invalid JSON, and transport failures, choose one consistent contract:
   - propagate the failure; or
   - return raw diff plus an explicit machine-readable files availability/error object.
3. Do not expose token or authorization data in returned errors.
4. Ensure the response contract distinguishes unavailable, forbidden, rate-limited, and incomplete metadata where applicable.
5. Add tests for 404/unsupported, 403, 429, 5xx, malformed JSON, and network failure.
6. Update README to match the implemented behavior precisely.

Validation:
- Run npm run lint, npm run typecheck, npm test, and npm run build.
- Include the expected response/error shape for each failure class in the implementation summary.
```

### Step 3 — bound diff retrieval resources and add review controls

```text
Harden raw diff retrieval against large or slow Bitbucket responses, and add provider-side review narrowing options.

Context:
- response.text() buffers the complete diff before BITBUCKET_MAX_DIFF_BYTES truncation is applied.
- The direct Bitbucket Cloud diff API supports path, context, ignore_whitespace, binary, renames, merge, and topic query controls; do not assume Rovo exposes them.

Requirements:
1. Add a request timeout using AbortSignal and make timeout failure clear and redact-safe.
2. Enforce an input/output byte bound while reading the diff body when the Fetch response stream is available; do not retain an unnecessary full string and full Buffer copy.
3. Preserve UTF-8 correctness. Define and test a line/hunk-boundary policy for truncated review output, or explicitly mark the result as a byte prefix.
4. Add typed optional get_pull_request_diff inputs for path, context, ignore_whitespace, and renames. Validate them strictly and map them only to the documented direct Bitbucket API query parameters.
5. Preserve existing defaults and public behavior when new inputs are absent.
6. Return returnedRawDiffBytes and a machine-readable truncation reason.
7. Add tests for timeout, byte limit, UTF-8 boundary behavior, query construction, and no-query default behavior.

Validation:
- Run npm run lint, npm run typecheck, npm test, and npm run build.
- Smoke-test the tool against a mocked streamed response that exceeds the configured limit.
```

### Step 4 — make the MCP response schema explicit

```text
Add a stable, typed output contract for get_pull_request_diff.

Context:
- The tool currently JSON.stringify()s its internal result into one MCP text content item without an output schema.

Requirements:
1. Check the installed @modelcontextprotocol/sdk version and existing project patterns before choosing structuredContent/outputSchema support.
2. Define response types for raw diff availability, truncation, structured-file completeness, ignored paths, and metadata availability/error state.
3. Preserve backward compatibility for existing consumers of JSON text unless the project intentionally makes a documented breaking release. If compatibility is retained, make text JSON and structured output represent the same object.
4. Add handler-level tests that invoke getPullRequestDiffTool.handle and assert the MCP CallToolResult contract, not just internal client objects.
5. Document a concise response example for complete and partial results.

Validation:
- Run npm run lint, npm run typecheck, npm test, and npm run build.
- State which MCP clients/SDK capability motivated the selected shape.
```

### Step 5 — complete diff-path filtering coverage

```text
Correct and harden ignore filtering for rename and non-standard git diff cases.

Context:
- src/ignore.ts may only see the new path for pure rename sections without ---/+++ headers.

Requirements:
1. Parse both old and new paths from git diff headers, including quoted paths and escaped characters supported by the existing parser scope.
2. A diff section must be excluded when either relevant repository path matches an ignore pattern; document the chosen rename rule.
3. Preserve the existing fail-safe behavior: unrecognized raw responses must remain unfiltered and set rawDiffFiltered=false rather than silently losing content.
4. Add tests for pure rename where only old path matches, pure rename where only new path matches, quoted paths, binary section, and unrecognized response.
5. Do not rewrite the glob engine unless tests demonstrate a specific defect in it.

Validation:
- Run npm run lint, npm run typecheck, npm test, and npm run build.
```

### Step 6 — evaluate an optional Rovo adapter

```text
Investigate, but do not silently enable, Atlassian Rovo MCP as an optional Bitbucket Cloud diff backend.

Context:
- Rovo documentation only confirms bitbucketPullRequest.diff exists. It does not document argument or result schema, limits, pagination, filtering, or truncation.
- The direct client must remain authoritative for Server/Data Center and deterministic response semantics.

Requirements:
1. Use MCP tools/list against an authorized Rovo deployment to capture the live bitbucketPullRequest input and output schemas.
2. Execute a controlled read-only diff request against a non-sensitive test PR and record: required identifiers, exact result shape, raw-versus-structured content, pagination, truncation/size behavior, and errors.
3. Compare those observations against this repository's documented response contract.
4. Implement an adapter only if it can either preserve the contract exactly or declare explicit capability gaps in a separate backend mode.
5. Gate the adapter behind explicit configuration. Never use it automatically as a fallback for the direct client.
6. Keep credentials, cloudId, and Rovo-specific behavior isolated from the direct Bitbucket client.
7. Add mocked adapter tests for capability detection, response normalization, unsupported contract fields, and direct-client fallback policy.

Validation:
- Run npm run lint, npm run typecheck, npm test, and npm run build.
- Document the observed Rovo schema and the reason for either enabling or rejecting the adapter.
```

## Test gaps to close

- Cloud and Server/DC pagination and collection limits.
- Structured endpoint `404`, `403`, `429`, `5xx`, malformed JSON, and network failures.
- Raw-diff timeout, stream/byte cap, and truncation boundary semantics.
- Tool-handler MCP result serialization/output schema.
- Provider-side query argument validation and URL construction.
- Pure rename matching against old and new paths.
