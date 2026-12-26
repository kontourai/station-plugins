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

## Follow a failure

Select a repository and choose **Refresh**. The pane opens on the first
unresolved incident, or on the latest main run when there are none. The
headline always describes main, including while you inspect past incidents.
A successful workflow can skip a required check. **Recovery still pending**
means that the repository has yet to confirm recovery.

Choose a check to inspect its steps. On an incident, expand **View failure
log** for the recorded output. The graph follows evidence from the commit to
the result. It does not infer workflow dependencies. Failures appear first.
Use the arrows for more checks. Small panes switch to a vertical path.
**Latest run** returns to the current push from an incident.

Search **Incidents** by job, issue number, repository, commit subject or SHA.
Open **Incident details** for GitHub links, suspect commits and worker reports.
Open incidents also offer claim, revert and release controls there. A worker
report cannot verify recovery. **Pull request metrics** loads commit churn and
available turn counts on demand.

**Ask Guardian**, **Explain incident** and **Open revert PR** start chats with the
installed Guardian agent. **Open agent session** returns to the most recent
chat launched from this pane for that incident without sending a message.
A closed chat can reopen once Station has assigned a conversation.
The link stays in the browser tab, scoped to the Station API, account,
repository and episode. With tab storage disabled, it lasts only while the
pane is mounted. No session identifier is posted to GitHub. Workers running
elsewhere do not supply a chat link.

## MCP tools

- `ci_guardian_status` (read-only, auto-approved): Lists unresolved `ci-incident/v1`
  episodes, active claim leases, and `main` trunk health via GitHub Issues using
  the Plumb canonical default label `plumb:ci-incident` (repositories such as
  Station that apply both `plumb:ci-incident` and `ci:red` match automatically).
  - **Fail-closed trunk health**: Only a completed, non-skipped canonical `main`
    push `.github/workflows/ci.yml` run for the current main SHA can prove `trunkHealth: "green"`.
    Missing `.github/workflows/ci.yml`, no completed non-skipped run, or only
    unrelated checks report `"unknown"`. GitHub Actions API failures or
    offline mode with no open local episodes report `"unavailable"`.
  - With `includeMainRun: true` and a single repository, the graph requests
    the current main SHA, matching push run and up to 100 jobs from its
    specific attempt. It displays up to 50 steps per job. A missing run or
    failed job lookup cannot establish green in this mode. Partial job lists
    carry a warning and never determine incident recovery.
  - Recovery checks cover every job in `recoveryJobNames`, including failures
    from earlier runs. When `recoveryEvidenceIncomplete` is true, request
    operator review. The pane shows the outstanding checks and this warning.
  - Reviews up to 30 episodes per repository, prioritizing open trackers.
    Manual closure without verifier evidence stays visible. A truncated scan
    cannot establish green.
  - Paginates incident issues and exposes `dataQuality` (`issuesTruncated`,
    `runsTruncated`, `healthVerifiedByCiYml`, `warnings`).
- `ci_guardian_claim` (operator-approved): Claims a TTL-bounded lease on an open
  episode for this local Station worker (`workerKind: "local-station"`).
  Claims bind to an existing tracker. Reopen a manually closed, unverified
  issue before retrying so the original lease and failure history survive.
  Expected refusals (`already-claimed`, `conflict`, `already-resolved`) return
  structured refusal data rather than `isError`.
- `ci_guardian_release` (operator-approved): Releases a claimed lease and
  optionally records a structured outcome (`fixed`, `reverted` or `flake`).
  A claim saved by this installation is required. The tools omit lease tokens
  from results. GitHub issue comments are visible to readers, so tokens serve
  as coordination identifiers. Only the repository workflow can verify recovery.
- `ci_guardian_landing_tax` (read-only, auto-approved): Measures **PR commit
  churn** (`metric: "commit-churn"`) — post-PR-open commits as a percentage of
  classified PR commits. It also reports the change between earlier and
  later PRs. The main-branch merge estimate counts multi-parent commits
  whose subject names a merge of `main` or `master`. It can miss custom
  subjects. Optional receipts count agent turns. Neither metric measures
  token spend. It paginates both pull requests and PR commits and surfaces
  missing or truncated data in `dataQuality` (`pullsScanTruncated`,
  `prsWithTruncatedCommits`, `prsWithMissingCommits`,
  `commitsWithMissingTimestamps`, `usageReceiptsStatus`, `warnings`).

## Connect Station to GitHub

The pane calls the installed Agent's tools. Configure a Station model connection
so that the Agent loads. Reading status does not run a model. Set the default
repository in the plugin settings or enter it in the pane.

The installed MCP server starts offline. To opt in, sign in using GitHub CLI
on the Station host. Use an account with access only to the intended repositories.
Reading status needs repository, contents, Actions and issue read access.
PR metrics also need pull request read access. Claims and releases need issue
write access. Station must be able to run `gh` on its PATH.

In the active plugin data directory
(`<STATION_HOME>/plugins/.data/plugin-ci-guardian/<installation-id>/`), create
`github-cli.json` as the Station user with owner-only permissions (0600 on Unix).
Use the directory for the current installation. Enter only the login and the
repositories that this worker may access.

```json
{"account":"octocat","repositories":["octocat/example"]}
```

Restart Station. The server requests the selected github.com account from
GitHub CLI and keeps the credential in memory. The repository list applies to
all four tools. It limits plugin requests, not the scopes of the CLI credential.
The installed server ignores ambient tokens and API URL overrides. Remove
the file and restart to disconnect. Do not put tokens in plugin settings.
A previous version exposed a masked setting that Station stored in plaintext.
Clear any old value and rotate that credential if you used it.

Optional agent turn receipts belong in `usage-receipts.json` in that same
directory. Each record needs `repository`, `prNumber`, `buildTurns` and
`postOpenTurns`. Only a unique repository and PR match is counted.

## Standalone MCP environment (without PLUGIN_DATA)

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
