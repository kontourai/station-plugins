import {
  type CiIncident,
  extractCiIncidentFromText,
} from '@kontourai/plumb/incident';
import {
  DEFAULT_GITHUB_INCIDENT_LABEL,
  GitHubIssueLeaseStore,
} from '@kontourai/plumb/lease';
import type { PullRequestSample } from './landing-tax.js';
import { validateRepository } from './store.js';
import { publicLease, type EpisodeStatusView, type MainRun, type TrunkHealth } from './types.js';

const MAX_API_JSON_BYTES = 4 * 1024 * 1024;
const EPISODE_MARKER_PREFIX = '<!-- plumb:episode/v1 ';
const MARKER_SUFFIX = ' -->';

const CANONICAL_CI_WORKFLOW_FILE = 'ci.yml';
const CANONICAL_CI_WORKFLOW_PATH = `.github/workflows/${CANONICAL_CI_WORKFLOW_FILE}`;
const CANONICAL_MAIN_BRANCH = 'main';
const MAX_ISSUE_PAGES = 5;
const ISSUES_PER_PAGE = 100;
const MAX_CI_RUN_PAGES = 3;
const CI_RUNS_PER_PAGE = 20;
const MAX_CLOSED_PR_PAGES = 5;
const MAX_OPEN_PR_PAGES = 2;
const MAX_PR_COMMIT_PAGES = 3;
const PR_COMMITS_PER_PAGE = 100;
const GITHUB_PR_COMMIT_CAP = 250;

class GitHubApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
  }
}

interface GitHubIssueRow {
  readonly number: number;
  readonly title?: string;
  readonly state: string;
  readonly html_url?: string;
  readonly body?: string | null;
  readonly pull_request?: unknown;
}

interface GitHubPullRow {
  readonly number: number;
  readonly title?: string;
  readonly html_url?: string;
  readonly state: string;
  readonly created_at: string;
  readonly merged_at?: string | null;
  readonly user?: { readonly login?: string } | null;
  readonly head?: { readonly ref?: string } | null;
}

interface GitHubPrCommitRow {
  readonly sha: string;
  readonly parents?: readonly unknown[];
  readonly commit?: {
    readonly message?: string;
    readonly author?: { readonly date?: string } | null;
    readonly committer?: { readonly date?: string } | null;
  };
}

interface GitHubWorkflowRunRow {
  readonly id?: number;
  readonly run_attempt?: number;
  readonly head_sha?: string;
  readonly conclusion?: string | null;
  readonly status?: string | null;
  readonly path?: string | null;
  readonly event?: string | null;
  readonly head_branch?: string | null;
}

interface GitHubWorkflowRunsResponse {
  readonly total_count?: number;
  readonly workflow_runs?: readonly GitHubWorkflowRunRow[];
}

export interface GitHubClientConfig {
  readonly apiBaseUrl: string;
  readonly token?: string;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly now: () => Date;
}

export interface EpisodeListResult {
  readonly episodes: EpisodeStatusView[];
  readonly trunkHealth: TrunkHealth;
  readonly issuesTruncated: boolean;
  readonly runsTruncated: boolean;
  readonly healthVerifiedByCiYml: boolean;
  readonly warnings: readonly string[];
}

export interface PullRequestListResult {
  readonly pullRequests: PullRequestSample[];
  readonly pullsScanTruncated: boolean;
}

function extractEpisodeKeyFromBody(
  body: string | null | undefined,
): string | null {
  if (!body) return null;
  const start = body.indexOf(EPISODE_MARKER_PREFIX);
  if (start !== -1) {
    const jsonStart = start + EPISODE_MARKER_PREFIX.length;
    const end = body.indexOf(MARKER_SUFFIX, jsonStart);
    if (end !== -1) {
      try {
        const parsed = JSON.parse(body.slice(jsonStart, end)) as {
          episodeKey?: unknown;
        };
        if (typeof parsed.episodeKey === 'string' && parsed.episodeKey.trim()) {
          return parsed.episodeKey.trim();
        }
      } catch {
        // Fall through to incident marker parsing.
      }
    }
  }
  return extractCiIncidentFromText(body)?.episodeKey ?? null;
}

function parseHasNextPage(
  headers: Headers,
  pageLength: number,
  perPage: number,
): boolean {
  const link = headers.get('link');
  if (link) {
    return /<[^>]+>;\s*rel="next"/i.test(link);
  }
  return pageLength >= perPage;
}

function isCanonicalMainPushCiRun(
  run: GitHubWorkflowRunRow | null | undefined,
): run is GitHubWorkflowRunRow & { readonly conclusion: string } {
  return Boolean(
    run &&
      run.status === 'completed' &&
      run.event === 'push' &&
      run.head_branch === CANONICAL_MAIN_BRANCH &&
      run.path === CANONICAL_CI_WORKFLOW_PATH &&
      typeof run.conclusion === 'string' &&
      run.conclusion !== 'skipped',
  );
}

async function readBoundedJson<T>(
  response: Response,
  label: string,
): Promise<T> {
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_API_JSON_BYTES) {
    throw new Error(`GitHub API response exceeded byte limit for ${label}`);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`GitHub API returned invalid JSON for ${label}`);
  }
}

export class GuardianGitHubClient {
  private readonly apiBaseUrl: string;
  private readonly token?: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly now: () => Date;

  constructor(config: GitHubClientConfig) {
    this.apiBaseUrl = config.apiBaseUrl.replace(/\/+$/, '');
    this.token = config.token;
    this.fetchImpl = config.fetchImpl;
    this.now = config.now;
  }

  private headers(): Record<string, string> {
    return {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'station-ci-guardian/1.2.0',
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
    };
  }

  private async getJsonWithMeta<T>(
    path: string,
    label: string,
  ): Promise<{ readonly data: T; readonly headers: Headers }> {
    const response = await this.fetchImpl(`${this.apiBaseUrl}${path}`, {
      method: 'GET',
      headers: this.headers(),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new GitHubApiError(
        `GitHub API GET failed for ${label} (HTTP ${response.status})`,
        response.status,
      );
    }
    const data = await readBoundedJson<T>(response, label);
    return { data, headers: response.headers };
  }

  leaseStore(
    repository: string,
    label = DEFAULT_GITHUB_INCIDENT_LABEL,
  ): GitHubIssueLeaseStore {
    const repo = validateRepository(repository);
    if (!this.token) {
      throw new Error('GITHUB_TOKEN is required to mutate GitHub issue leases');
    }
    return new GitHubIssueLeaseStore({
      repository: repo,
      token: this.token,
      apiBaseUrl: this.apiBaseUrl,
      label,
      fetch: this.fetchImpl,
      now: this.now,
    });
  }

  // Display evidence only. Never use a partial job list to close an episode.
  async mainRun(repository: string): Promise<MainRun | undefined> {
    const root = `/repos/${validateRepository(repository)}`;
    const { data: tip } = await this.getJsonWithMeta<{ sha: string }>(
      `${root}/commits/main`, 'main tip',
    );
    if (!/^[a-f0-9]{40}$/i.test(tip.sha)) return;
    const { data } = await this.getJsonWithMeta<GitHubWorkflowRunsResponse>(
      `${root}/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${tip.sha}&per_page=1`,
      'main CI run',
    );
    const run = data.workflow_runs?.[0];
    if (!run || run.head_sha !== tip.sha || run.event !== 'push' ||
        run.head_branch !== 'main' || run.path !== CANONICAL_CI_WORKFLOW_PATH ||
        !run.id || !Number.isSafeInteger(run.id) || !run.run_attempt ||
        !Number.isSafeInteger(run.run_attempt)) return;

    type Job = {
      id: number; run_id: number; run_attempt: number; head_sha: string;
      name: string; status: string; conclusion: string | null;
      steps?: { name: string; status: string; conclusion: string | null }[];
    };
    const { data: page, headers } = await this.getJsonWithMeta<{ jobs: Job[]; total_count: number }>(
      `${root}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,
      'main CI jobs',
    );
    const jobs = page.jobs.filter(job => job.run_id === run.id &&
      job.run_attempt === run.run_attempt && job.head_sha === tip.sha &&
      Number.isSafeInteger(job.id) && typeof job.name === 'string');
    return {
      repository, sha: tip.sha, id: run.id, attempt: run.run_attempt,
      state: run.conclusion ?? run.status ?? 'unknown',
      incomplete: !jobs.length || jobs.length !== page.total_count ||
        jobs.length !== page.jobs.length || parseHasNextPage(headers, page.jobs.length, 100),
      jobs: jobs.map(job => ({
        id: job.id, name: job.name, state: job.conclusion ?? job.status ?? 'unknown',
        steps: (job.steps ?? []).slice(0, 50).map(step =>
          `${step.name} · ${step.conclusion ?? step.status ?? 'unknown'}`),
      })),
    };
  }

  async listEpisodes(options: {
    readonly repository: string;
    readonly ownsLease: (episode: string, token: string) => boolean;
    readonly label?: string;
    readonly includeResolved?: boolean;
  }): Promise<EpisodeListResult> {
    const repository = validateRepository(options.repository);
    const label = options.label?.trim() || DEFAULT_GITHUB_INCIDENT_LABEL;
    // Manually closed proposals still need verifier evidence.
    const warnings: string[] = [];

    const issues: GitHubIssueRow[] = [];
    let issuesTruncated = false;
    for (let page = 1; page <= MAX_ISSUE_PAGES; page++) {
      const { data: pageRows, headers } = await this.getJsonWithMeta<
        GitHubIssueRow[]
      >(
        `/repos/${repository}/issues?state=all&labels=${encodeURIComponent(label)}&per_page=${ISSUES_PER_PAGE}&sort=updated&direction=desc&page=${page}`,
        `incident issues for ${repository} (page ${page})`,
      );
      if (!Array.isArray(pageRows)) throw new Error('Invalid incident issue listing');
      if (pageRows.length === 0) break;
      issues.push(...pageRows);
      const hasNext = parseHasNextPage(headers, pageRows.length, ISSUES_PER_PAGE);
      if (!hasNext) break;
      if (page === MAX_ISSUE_PAGES) {
        issuesTruncated = true;
        warnings.push(
          `Incident issue scan for ${repository} reached the ${MAX_ISSUE_PAGES * ISSUES_PER_PAGE}-issue pagination cap; older tracking issues may be omitted.`,
        );
      }
    }

    const store = this.token ? this.leaseStore(repository, label) : null;

    const seenKeys = new Set<string>();
    const episodes: EpisodeStatusView[] = [];
    // Bound the number of lease replays (each can involve multiple pages).
    // Check open issues first so old history cannot hide an active incident.
    let remaining = 30;
    issues.sort((a, b) => Number(a.state === 'closed') - Number(b.state === 'closed'));
    for (const issue of issues) {
      if (!issue || issue.pull_request) continue;
      const incident: CiIncident | null = issue.body
        ? extractCiIncidentFromText(issue.body)
        : null;
      const episodeKey =
        incident?.episodeKey ?? extractEpisodeKeyFromBody(issue.body);
      if (!episodeKey || seenKeys.has(episodeKey)) continue;
      if (remaining-- <= 0) {
        warnings.push('Stopped after 30 incident checks. Older episodes remain unverified.');
        issuesTruncated = true;
        break;
      }

      let statusState: EpisodeStatusView['state'] = 'unclaimed';
      let isMine = false;
      let lease: EpisodeStatusView['lease'] = null;
      let outcome: EpisodeStatusView['outcome'] = null;
      let issueNumber: number | undefined = issue.number;
      let issueUrl: string | undefined = issue.html_url;

      if (store) {
        const liveStatus = await store.status(episodeKey, this.now());
        if (liveStatus.issueNumber !== issue.number) {
          warnings.push(`Ignored issue #${issue.number} because it does not match the trusted tracker.`);
          continue;
        }
        statusState = liveStatus.state;
        lease = liveStatus.lease ? publicLease(liveStatus.lease) : null;
        isMine = statusState === 'claimed' && !!liveStatus.lease &&
          options.ownsLease(episodeKey, liveStatus.lease.leaseToken);
        outcome = liveStatus.outcome ?? null;
        issueNumber = liveStatus.issueNumber ?? issue.number;
        issueUrl = liveStatus.issueUrl ?? issue.html_url;
      }

      seenKeys.add(episodeKey);
      if (!options.includeResolved && statusState === 'resolved') continue;
      if (issue.state === 'closed' && statusState !== 'resolved') {
        warnings.push(`Closed issue #${issue.number} lacks verified recovery. Review it before claiming.`);
      }
      episodes.push({
        repository,
        episodeKey,
        state: statusState,
        issueNumber,
        issueUrl,
        issueTitle: issue.title,
        incident,
        lease,
        outcome,
        isMine,
      });
    }

    const health = await this.inferTrunkHealth(repository, episodes);
    return {
      episodes,
      trunkHealth: issuesTruncated && health.trunkHealth === 'green' ? 'unknown' : health.trunkHealth,
      issuesTruncated,
      runsTruncated: health.runsTruncated,
      healthVerifiedByCiYml: !issuesTruncated && health.healthVerifiedByCiYml,
      warnings: [...warnings, ...health.warnings],
    };
  }

  private async inferTrunkHealth(
    repository: string,
    episodes: readonly EpisodeStatusView[],
  ): Promise<{
    readonly trunkHealth: TrunkHealth;
    readonly runsTruncated: boolean;
    readonly healthVerifiedByCiYml: boolean;
    readonly warnings: readonly string[];
  }> {
    const unresolved = episodes.filter((ep) => ep.state !== 'resolved');
    if (unresolved.length > 0) {
      const allMitigated = unresolved.every(
        (ep) =>
          ep.outcome?.kind === 'fix-proposed' ||
          ep.outcome?.kind === 'not-reproduced',
      );
      return {
        trunkHealth: allMitigated ? 'degraded' : 'broken',
        runsTruncated: false,
        healthVerifiedByCiYml: false,
        warnings: [],
      };
    }

    let runsTruncated = false;
    try {
      for (let page = 1; page <= MAX_CI_RUN_PAGES; page++) {
        const { data: runs, headers } =
          await this.getJsonWithMeta<GitHubWorkflowRunsResponse>(
            `/repos/${repository}/actions/workflows/${CANONICAL_CI_WORKFLOW_FILE}/runs?branch=${CANONICAL_MAIN_BRANCH}&event=push&status=completed&per_page=${CI_RUNS_PER_PAGE}&page=${page}`,
            `canonical main push ${CANONICAL_CI_WORKFLOW_FILE} runs for ${repository} (page ${page})`,
          );
        const pageRuns = Array.isArray(runs.workflow_runs)
          ? runs.workflow_runs
          : [];
        const latest = pageRuns.find(isCanonicalMainPushCiRun);
        if (latest) {
          if (latest.conclusion === 'success') {
            const { data: tip } = await this.getJsonWithMeta<{ sha?: string }>(
              `/repos/${repository}/commits/main`,
              `current main commit for ${repository}`,
            );
            if (!latest.head_sha || !/^[a-f0-9]{40}$/i.test(latest.head_sha) || tip.sha !== latest.head_sha) {
              return {
                trunkHealth: 'unknown',
                runsTruncated: false,
                healthVerifiedByCiYml: false,
                warnings: ['The successful CI run does not verify the current main commit.'],
              };
            }
            return {
              trunkHealth: 'green',
              runsTruncated: false,
              healthVerifiedByCiYml: true,
              warnings: [],
            };
          }
          if (
            latest.conclusion === 'failure' ||
            latest.conclusion === 'timed_out' ||
            latest.conclusion === 'startup_failure'
          ) {
            return {
              trunkHealth: 'broken',
              runsTruncated: false,
              healthVerifiedByCiYml: true,
              warnings: [
                `Latest canonical main push ${CANONICAL_CI_WORKFLOW_PATH} run for ${repository} concluded "${latest.conclusion}".`,
              ],
            };
          }
          return {
            trunkHealth: 'degraded',
            runsTruncated: false,
            healthVerifiedByCiYml: true,
            warnings: [
              `Latest canonical main push ${CANONICAL_CI_WORKFLOW_PATH} run for ${repository} concluded "${latest.conclusion}".`,
            ],
          };
        }

        if (pageRuns.length === 0) break;
        const hasNext = parseHasNextPage(
          headers,
          pageRuns.length,
          CI_RUNS_PER_PAGE,
        );
        if (!hasNext) break;
        if (page === MAX_CI_RUN_PAGES) {
          runsTruncated = true;
        }
      }

      return {
        trunkHealth: 'unknown',
        runsTruncated,
        healthVerifiedByCiYml: false,
        warnings: [
          runsTruncated
            ? `Scanned ${MAX_CI_RUN_PAGES * CI_RUNS_PER_PAGE} completed ${CANONICAL_CI_WORKFLOW_PATH} push runs on main for ${repository} without finding a non-skipped canonical run (pagination cap reached); trunk health is unknown.`
            : `No completed non-skipped canonical main push ${CANONICAL_CI_WORKFLOW_PATH} run found for ${repository}; trunk health is unknown.`,
        ],
      };
    } catch (error) {
      if (error instanceof GitHubApiError && error.status === 404) {
        return {
          trunkHealth: 'unknown',
          runsTruncated: false,
          healthVerifiedByCiYml: false,
          warnings: [
            `Canonical ${CANONICAL_CI_WORKFLOW_PATH} workflow was not found for ${repository}; trunk health is unknown.`,
          ],
        };
      }
      return {
        trunkHealth: 'unavailable',
        runsTruncated: false,
        healthVerifiedByCiYml: false,
        warnings: [
          `GitHub Actions API unavailable for ${repository} (${error instanceof Error ? error.message : String(error)}); trunk health could not be verified.`,
        ],
      };
    }
  }

  private async listPrCommits(
    repository: string,
    prNumber: number,
  ): Promise<{
    readonly commits: GitHubPrCommitRow[];
    readonly truncated: boolean;
  }> {
    const allCommits: GitHubPrCommitRow[] = [];
    const seenShas = new Set<string>();
    let truncated = false;

    for (let page = 1; page <= MAX_PR_COMMIT_PAGES; page++) {
      const { data: pageRows, headers } = await this.getJsonWithMeta<
        GitHubPrCommitRow[]
      >(
        `/repos/${repository}/pulls/${prNumber}/commits?per_page=${PR_COMMITS_PER_PAGE}&page=${page}`,
        `commits for ${repository}#${prNumber} (page ${page})`,
      );
      if (!Array.isArray(pageRows) || pageRows.length === 0) break;
      for (const row of pageRows) {
        if (!row || typeof row.sha !== 'string' || seenShas.has(row.sha)) {
          continue;
        }
        seenShas.add(row.sha);
        allCommits.push(row);
      }
      const hasNext = parseHasNextPage(
        headers,
        pageRows.length,
        PR_COMMITS_PER_PAGE,
      );
      if (!hasNext) break;
      if (page === MAX_PR_COMMIT_PAGES) {
        truncated = true;
      }
    }

    if (allCommits.length >= GITHUB_PR_COMMIT_CAP) {
      truncated = true;
    }

    return { commits: allCommits, truncated };
  }

  async listPullRequestsWithCommits(options: {
    readonly repository: string;
    readonly limit: number;
    readonly state: 'closed' | 'open' | 'all';
  }): Promise<PullRequestListResult> {
    const repository = validateRepository(options.repository);
    const selected: GitHubPullRow[] = [];
    const seenNumbers = new Set<number>();
    let pullsScanTruncated = false;

    if (options.state === 'closed') {
      const perPage = Math.min(100, Math.max(options.limit * 4, 40));
      for (
        let page = 1;
        page <= MAX_CLOSED_PR_PAGES && selected.length < options.limit;
        page++
      ) {
        const { data: pageRows, headers } = await this.getJsonWithMeta<
          GitHubPullRow[]
        >(
          `/repos/${repository}/pulls?state=closed&sort=updated&direction=desc&per_page=${perPage}&page=${page}`,
          `pull requests for ${repository} (page ${page})`,
        );
        if (!Array.isArray(pageRows) || pageRows.length === 0) break;
        for (const pr of pageRows) {
          if (!pr || typeof pr.number !== 'number') continue;
          if (!pr.merged_at) continue;
          if (seenNumbers.has(pr.number)) continue;
          seenNumbers.add(pr.number);
          selected.push(pr);
          if (selected.length >= options.limit) break;
        }
        const hasNext = parseHasNextPage(headers, pageRows.length, perPage);
        if (!hasNext) break;
        if (page === MAX_CLOSED_PR_PAGES && selected.length < options.limit) {
          pullsScanTruncated = true;
        }
      }
    } else {
      const perPage = Math.min(100, Math.max(options.limit, 1));
      for (
        let page = 1;
        page <= MAX_OPEN_PR_PAGES && selected.length < options.limit;
        page++
      ) {
        const { data: pageRows, headers } = await this.getJsonWithMeta<
          GitHubPullRow[]
        >(
          `/repos/${repository}/pulls?state=${options.state}&sort=updated&direction=desc&per_page=${perPage}&page=${page}`,
          `pull requests for ${repository} (page ${page})`,
        );
        if (!Array.isArray(pageRows) || pageRows.length === 0) break;
        for (const pr of pageRows) {
          if (!pr || typeof pr.number !== 'number') continue;
          if (seenNumbers.has(pr.number)) continue;
          seenNumbers.add(pr.number);
          selected.push(pr);
          if (selected.length >= options.limit) break;
        }
        const hasNext = parseHasNextPage(headers, pageRows.length, perPage);
        if (!hasNext) break;
        if (page === MAX_OPEN_PR_PAGES && selected.length < options.limit) {
          pullsScanTruncated = true;
        }
      }
    }

    const samples: PullRequestSample[] = [];
    for (const pr of selected.slice(0, options.limit)) {
      const { commits, truncated } = await this.listPrCommits(
        repository,
        pr.number,
      );
      samples.push({
        number: pr.number,
        title: pr.title ?? `PR #${pr.number}`,
        url:
          pr.html_url ?? `https://github.com/${repository}/pull/${pr.number}`,
        author: pr.user?.login ?? 'unknown',
        state: pr.merged_at ? 'merged' : pr.state,
        branch: pr.head?.ref ?? '',
        createdAt: pr.created_at,
        mergedAt: pr.merged_at ?? null,
        commitsTruncated: truncated,
        commits: commits.map((row) => ({
          sha: row.sha,
          message: row.commit?.message ?? '',
          committedAt:
            row.commit?.committer?.date ?? row.commit?.author?.date ?? null,
          parentCount: Array.isArray(row.parents) ? row.parents.length : 1,
        })),
      });
    }
    return { pullRequests: samples, pullsScanTruncated };
  }
}
