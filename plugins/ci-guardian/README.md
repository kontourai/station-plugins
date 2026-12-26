# CI Guardian

Flagship Station plugin showcasing portable `ci-incident/v1` tracking,
TTL-bounded worker leases via `@kontourai/plumb` (`GitHubIssueLeaseStore` and
`FileIncidentLeaseStore`), and **PR commit churn** measurement.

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
| Workspace Pane | `src/index.tsx` | Live `main` health, active `ci-incident/v1` episodes, one-click claim/triage/revert/release, and PR commit churn table |
| Guardian Agent | `agents/ci-guardian/agent.json` | Wired to `agent-plugin-7b2a5e81b956605494982954` with read-only tools in `autoApprove` |
| Skills | `skills/triage-main-failure/SKILL.md`, `skills/remediate-trunk/SKILL.md` | Flake confirmation, bounded bisect, express fix-forward vs clean `git revert` discipline |

## MCP tools

- `ci_guardian_status` (read-only, auto-approved): Lists open `ci-incident/v1`
  episodes, active claim leases, and `main` trunk health via GitHub Issues using
  the Plumb canonical default label `plumb:ci-incident` (repositories such as
  Station that apply both `plumb:ci-incident` and `ci:red` match automatically).
  - **Fail-closed trunk health**: Only a completed, non-skipped canonical `main`
    push `.github/workflows/ci.yml` run for the current main SHA can prove `trunkHealth: "green"`.
    Missing `.github/workflows/ci.yml`, no completed non-skipped run, or only
    unrelated checks report `"unknown"`. GitHub Actions API failures or offline
    local state mode (when `GITHUB_TOKEN` is unset and no local episodes are
    open) report `"unavailable"`.
  - Recovery checks cover every job in `recoveryJobNames`, including failures
    from earlier runs. When `recoveryEvidenceIncomplete` is true, request
    operator review. The pane shows the outstanding checks and this warning.
  - Paginates incident issues and exposes `dataQuality` (`issuesTruncated`,
    `runsTruncated`, `healthVerifiedByCiYml`, `warnings`).
- `ci_guardian_claim` (operator-approved): Claims a TTL-bounded lease on an open
  episode for this local Station worker (`workerKind: "local-station"`).
  Expected refusals (`already-claimed`, `conflict`, `already-resolved`) return
  structured refusal data rather than `isError`.
- `ci_guardian_release` (operator-approved): Releases a claimed lease and
  optionally records a structured outcome (`fixed`, `reverted` or `flake`).
  A current lease token is required for an outcome. Only the repository workflow can verify recovery.
- `ci_guardian_landing_tax` (read-only, auto-approved): Measures **PR commit
  churn** (`metric: "commit-churn"`) — post-PR-open commits as a percentage of
  classified PR commits, merge-main commit count, and before/after trend delta —
  plus an optional Station usage receipt join for build vs post-open **agent
  turns**. This tool measures commit churn (and optional turn counts), **not**
  token spend. It paginates both pull requests and PR commits and surfaces
  missing or truncated data in `dataQuality` (`pullsScanTruncated`,
  `prsWithTruncatedCommits`, `prsWithMissingCommits`,
  `commitsWithMissingTimestamps`, `usageReceiptsStatus`, `warnings`).

## Environment variables

- `GITHUB_TOKEN` (or `GH_TOKEN`): Enables live `GitHubIssueLeaseStore`,
  canonical `main` push `ci.yml` verification, and PR commit churn queries. When
  unset, the server falls back to offline local state in `${PLUGIN_DATA}` and
  reports `trunkHealth: "unavailable"` when no local episodes are open.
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
