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
import type { EpisodeStatusView, TrunkHealth } from './types.js';

const MAX_API_JSON_BYTES = 4 * 1024 * 1024;
const EPISODE_MARKER_PREFIX = '<!-- plumb:episode/v1 ';
const MARKER_SUFFIX = ' -->';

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
  readonly conclusion?: string | null;
  readonly status?: string | null;
  readonly path?: string | null;
  readonly event?: string | null;
}

interface GitHubWorkflowRunsResponse {
  readonly workflow_runs?: readonly GitHubWorkflowRunRow[];
}

export interface GitHubClientConfig {
  readonly apiBaseUrl: string;
  readonly token?: string;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly now: () => Date;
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
      'User-Agent': 'station-ci-guardian/1.0.0',
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
    };
  }

  private async getJson<T>(path: string, label: string): Promise<T> {
    const response = await this.fetchImpl(`${this.apiBaseUrl}${path}`, {
      method: 'GET',
      headers: this.headers(),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(
        `GitHub API GET failed for ${label} (HTTP ${response.status})`,
      );
    }
    return readBoundedJson<T>(response, label);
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

  async listEpisodes(options: {
    readonly repository: string;
    readonly workerId: string;
    readonly label?: string;
    readonly includeResolved?: boolean;
  }): Promise<{
    readonly episodes: EpisodeStatusView[];
    readonly trunkHealth: TrunkHealth;
  }> {
    const repository = validateRepository(options.repository);
    const label = options.label?.trim() || DEFAULT_GITHUB_INCIDENT_LABEL;
    const issueState = options.includeResolved ? 'all' : 'open';
    const issues = await this.getJson<GitHubIssueRow[]>(
      `/repos/${repository}/issues?state=${issueState}&labels=${encodeURIComponent(label)}&per_page=50&sort=updated&direction=desc`,
      `incident issues for ${repository}`,
    );

    const store = this.token ? this.leaseStore(repository, label) : null;

    const seenKeys = new Set<string>();
    const episodes: EpisodeStatusView[] = [];
    for (const issue of Array.isArray(issues) ? issues : []) {
      if (!issue || issue.pull_request) continue;
      const incident: CiIncident | null = issue.body
        ? extractCiIncidentFromText(issue.body)
        : null;
      const episodeKey =
        incident?.episodeKey ?? extractEpisodeKeyFromBody(issue.body);
      if (!episodeKey || seenKeys.has(episodeKey)) continue;
      seenKeys.add(episodeKey);

      let statusState: EpisodeStatusView['state'] =
        issue.state === 'closed' ? 'resolved' : 'unclaimed';
      let lease: EpisodeStatusView['lease'] = null;
      let outcome: EpisodeStatusView['outcome'] = null;
      let issueNumber: number | undefined = issue.number;
      let issueUrl: string | undefined = issue.html_url;

      if (store) {
        const liveStatus = await store.status(episodeKey, this.now());
        statusState = liveStatus.state;
        lease = liveStatus.lease ?? null;
        outcome = liveStatus.outcome ?? null;
        issueNumber = liveStatus.issueNumber ?? issue.number;
        issueUrl = liveStatus.issueUrl ?? issue.html_url;
      }

      if (!options.includeResolved && statusState === 'resolved') continue;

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
        isMine:
          statusState === 'claimed' &&
          lease !== null &&
          lease.workerId === options.workerId,
      });
    }

    const trunkHealth = await this.inferTrunkHealth(repository, episodes);
    return { episodes, trunkHealth };
  }

  private async inferTrunkHealth(
    repository: string,
    episodes: readonly EpisodeStatusView[],
  ): Promise<TrunkHealth> {
    const unresolved = episodes.filter((ep) => ep.state !== 'resolved');
    if (unresolved.length > 0) {
      const allMitigated = unresolved.every(
        (ep) =>
          ep.outcome?.kind === 'fix-proposed' ||
          ep.outcome?.kind === 'not-reproduced',
      );
      return allMitigated ? 'degraded' : 'broken';
    }

    try {
      const runs = await this.getJson<GitHubWorkflowRunsResponse>(
        `/repos/${repository}/actions/runs?branch=main&event=push&status=completed&per_page=20`,
        `main workflow runs for ${repository}`,
      );
      const completedPushRuns = (
        Array.isArray(runs.workflow_runs) ? runs.workflow_runs : []
      ).filter(
        (run) =>
          run &&
          run.status === 'completed' &&
          (!run.event || run.event === 'push') &&
          typeof run.conclusion === 'string' &&
          run.conclusion !== 'skipped',
      );
      const latest =
        completedPushRuns.find(
          (run) => run.path === '.github/workflows/ci.yml',
        ) ?? completedPushRuns[0];
      if (!latest) return 'green';
      if (latest.conclusion === 'success') return 'green';
      if (
        latest.conclusion === 'failure' ||
        latest.conclusion === 'timed_out'
      ) {
        return 'broken';
      }
      return 'degraded';
    } catch {
      return 'green';
    }
  }

  async listPullRequestsWithCommits(options: {
    readonly repository: string;
    readonly limit: number;
    readonly state: 'closed' | 'open' | 'all';
  }): Promise<PullRequestSample[]> {
    const repository = validateRepository(options.repository);
    const selected: GitHubPullRow[] = [];
    const seenNumbers = new Set<number>();

    if (options.state === 'closed') {
      const perPage = Math.min(100, Math.max(options.limit * 4, 40));
      const maxPages = 3;
      for (
        let page = 1;
        page <= maxPages && selected.length < options.limit;
        page++
      ) {
        const pageRows = await this.getJson<GitHubPullRow[]>(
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
        if (pageRows.length < perPage) break;
      }
    } else {
      const pulls = await this.getJson<GitHubPullRow[]>(
        `/repos/${repository}/pulls?state=${options.state}&sort=updated&direction=desc&per_page=${options.limit}`,
        `pull requests for ${repository}`,
      );
      for (const pr of Array.isArray(pulls) ? pulls : []) {
        if (!pr || typeof pr.number !== 'number') continue;
        if (seenNumbers.has(pr.number)) continue;
        seenNumbers.add(pr.number);
        selected.push(pr);
        if (selected.length >= options.limit) break;
      }
    }

    const samples: PullRequestSample[] = [];
    for (const pr of selected.slice(0, options.limit)) {
      const commits = await this.getJson<GitHubPrCommitRow[]>(
        `/repos/${repository}/pulls/${pr.number}/commits?per_page=100`,
        `commits for ${repository}#${pr.number}`,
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
        commits: (Array.isArray(commits) ? commits : []).map((row) => ({
          sha: row.sha,
          message: row.commit?.message ?? '',
          committedAt:
            row.commit?.committer?.date ??
            row.commit?.author?.date ??
            pr.created_at,
          parentCount: Array.isArray(row.parents) ? row.parents.length : 1,
        })),
      });
    }
    return samples;
  }
}
