# CI Guardian

Flagship Station plugin showcasing portable `ci-incident/v1` tracking,
TTL-bounded worker leases via `@kontourai/plumb` (`GitHubIssueLeaseStore` and
`FileIncidentLeaseStore`), and **Landing Tax %** efficiency measurement.

Any repository running a `Main: Guardian` workflow with `@kontourai/plumb` keeps
zero hard dependency on Station: GitHub Actions coordinates episodes and leases
through durable GitHub issue comments, and this plugin plugs directly into the
same protocol from a local Station workspace.

## What this plugin ships

| Surface | Path | Purpose |
| --- | --- | --- |
| Manifest | `plugin.json` | Agent Plugins 1.0 manifest with `extensions["io.kontourai.station"]` |
| MCP config | `mcp.json` | Zero-install stdio server declaration using `${PLUGIN_ROOT}` and `${PLUGIN_DATA}` |
| Bundled MCP server | `server/ci-guardian-mcp.mjs` | Self-contained server bundling `@kontourai/plumb/incident` + `@kontourai/plumb/lease` |
| Workspace Pane | `src/index.tsx` | Live `main` health, active `ci-incident/v1` episodes, one-click claim/triage/revert/release, and Landing Tax % table |
| Guardian Agent | `agents/ci-guardian/agent.json` | Wired to `agent-plugin-7b2a5e81b956605494982954` with read-only tools in `autoApprove` |
| Skills | `skills/triage-main-failure/SKILL.md`, `skills/remediate-trunk/SKILL.md` | Flake confirmation, bounded bisect, express fix-forward vs clean `git revert` discipline |

## MCP tools

- `ci_guardian_status` (read-only, auto-approved): Lists open `ci-incident/v1`
  episodes, active claim leases, and inferred `main` trunk health via GitHub
  Issues (`plumb:ci-incident`) or local state fallback when `GITHUB_TOKEN` is
  unset.
- `ci_guardian_claim` (operator-approved): Claims a TTL-bounded lease on an open
  episode for this local Station worker (`workerKind: "local-station"`).
  Expected refusals (`already-claimed`, `conflict`, `already-resolved`) return
  structured refusal data rather than `isError`.
- `ci_guardian_release` (operator-approved): Releases a claimed lease and
  optionally records a structured outcome (`fixed`, `reverted`, `flake`, or
  `verified-green`).
- `ci_guardian_landing_tax` (read-only, auto-approved): Computes **Landing Tax %**
  (post-PR-open commits and merge-main churn, before/after trend delta, and
  optional Station usage receipt turn-tax join) across recent pull requests.

## Environment variables

- `GITHUB_TOKEN` (or `GH_TOKEN`): Enables live `GitHubIssueLeaseStore` and PR
  Landing Tax queries. When unset, the server falls back to local state in
  `${PLUGIN_DATA}`.
- `CI_GUARDIAN_REPOS`: Optional comma-separated default repositories in
  `owner/repo` format.
- `CI_GUARDIAN_WORKER_ID`: Optional stable worker identifier for local claims.
- `CI_GUARDIAN_GITHUB_API_URL`: Optional GitHub REST API base URL override
  (defaults to `https://api.github.com`).

## Build, verify, and install

From the repository root:

```bash
npm run dependencies:ci
npm run bundle:ci-guardian
npm run check
```

To preview and install into an isolated local Station:

```bash
station target
station plugin preview ./plugins/ci-guardian
station plugin install ./plugins/ci-guardian
```
