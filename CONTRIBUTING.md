# Contributing

Thanks for helping improve Bitbucket MCP Server. Bug fixes, documentation improvements, tests, and focused read-only tools are welcome.

## Before you start

- Search existing issues before opening a new one.
- Open an issue before large changes so the approach can be discussed early.
- Do not include Bitbucket tokens, private URLs, proprietary diffs, or other credentials in issues, tests, or pull requests.
- Keep write operations narrowly scoped, disabled by default, and documented with explicit safety guidance. Discuss new write tools in an issue first.

## Local development

1. Fork and clone the repository.
2. Install dependencies with `npm ci`.
3. Create a branch from the default branch.
4. Make a focused change with tests.
5. Run `npm run check` before opening a pull request.

Use Node.js 22 or newer. Tests must not call a live Bitbucket instance; mock `fetch` instead.

## Adding a tool

Add a small handler under `src/tools` that implements `ToolHandler`, export it through `src/tools/index.ts`, and add focused tests. Tool handlers should return MCP text content, validate all input, and avoid writing to stdout.

## Pull requests

Describe the user-facing behavior, explain important implementation choices, and list the verification you ran. Keep unrelated refactors out of the same pull request. By contributing, you agree that your work will be licensed under the MIT License.
