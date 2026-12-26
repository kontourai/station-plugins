import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_GITHUB_INCIDENT_LABEL,
  DEFAULT_LEASE_TTL_SECONDS,
  type IncidentLeaseStore,
  type IncidentOutcomeKind,
  MAX_LEASE_TTL_SECONDS,
} from '@kontourai/plumb/lease';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { readConnection } from './connection.js';
import { GuardianGitHubClient } from './github.js';
import { computeLandingTaxReport } from './landing-tax.js';
import { LocalGuardianState, validateRepository } from './store.js';
import { publicLease } from './types.js';
import type {
  EpisodeStatusView,
  GuardianClaimResult,
  GuardianOutcomeInput,
  GuardianReleaseResult,
  GuardianStatusReport,
  TrunkHealth,
} from './types.js';

export const VERSION = '1.2.0';

export interface GuardianServerDeps {
  readonly dataDir: string;
  readonly githubApiUrl: string;
  readonly githubToken?: string;
  readonly allowedRepositories?: readonly string[];
  readonly defaultRepositories: readonly string[];
  readonly defaultWorkerId: string;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly now: () => Date;
}

function ok(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 1) }],
    structuredContent: { result: data } as Record<string, unknown>,
  };
}

/**
 * Expected refusals (already-claimed leases, invalid repository names, missing
 * tokens) return structured data instead of `isError: true`: Station masks
 * plugin `isError` text so secrets never leak to the pane.
 */
function refused<T extends Record<string, unknown>>(data: T) {
  const payload = { refused: true, ...data };
  return {
    content: [
      { type: 'text' as const, text: JSON.stringify(payload, null, 1) },
    ],
    structuredContent: { result: payload } as Record<string, unknown>,
  };
}

function mapGuardianOutcome(
  outcome: GuardianOutcomeInput,
  summaryInput?: string,
): {
  readonly kind: IncidentOutcomeKind;
  readonly summary: string;
} {
  const trimmed = summaryInput?.trim();
  if (outcome === 'fixed') {
    return {
      kind: 'fix-proposed',
      summary: trimmed
        ? `[fixed] ${trimmed}`
        : '[fixed] Express fix PR opened.',
    };
  }
  if (outcome === 'reverted') {
    return {
      kind: 'fix-proposed',
      summary: trimmed
        ? `[reverted] ${trimmed}`
        : '[reverted] Clean revert PR opened to restore trunk.',
    };
  }
  if (outcome === 'flake') {
    return {
      kind: 'not-reproduced',
      summary: trimmed
        ? `[flake] ${trimmed}`
        : '[flake] Confirmed transient failure; not reproduced on trunk.',
    };
  }
  throw new Error('Only repository reconciliation can verify recovery.');
}

function combineTrunkHealth(levels: readonly TrunkHealth[]): TrunkHealth {
  if (levels.length === 0) return 'unknown';
  if (levels.includes('broken')) return 'broken';
  if (levels.includes('degraded')) return 'degraded';
  if (levels.includes('unavailable')) return 'unavailable';
  if (levels.includes('unknown')) return 'unknown';
  return 'green';
}

const outcomeEnum = z.enum(['fixed', 'reverted', 'flake']);

export function createGuardianServer(deps: GuardianServerDeps): McpServer {
  const server = new McpServer({ name: 'ci-guardian', version: VERSION });
  const localState = new LocalGuardianState(deps.dataDir);
  const github = new GuardianGitHubClient({
    apiBaseUrl: deps.githubApiUrl,
    token: deps.githubToken,
    fetchImpl: deps.fetchImpl,
    now: deps.now,
  });

  function checkedRepository(raw: string) {
    const repo = validateRepository(raw);
    if (deps.allowedRepositories && !deps.allowedRepositories.some(value => value.toLowerCase() === repo.toLowerCase())) {
      throw new Error('The repository is outside the configured GitHub CLI connection.');
    }
    return repo;
  }

  function resolveStore(
    repository: string,
    label?: string,
  ): {
    readonly source: 'github' | 'local';
    readonly store: IncidentLeaseStore;
  } {
    if (deps.githubToken) {
      return {
        source: 'github',
        store: github.leaseStore(
          repository,
          label?.trim() || DEFAULT_GITHUB_INCIDENT_LABEL,
        ),
      };
    }
    return {
      source: 'local',
      store: localState.leaseStoreForRepo(repository, deps.now),
    };
  }

  server.registerTool(
    'ci_guardian_status',
    {
      description:
        'List unresolved ci-incident/v1 episodes (default Plumb label "plumb:ci-incident"), active TTL-bounded claim leases, and main-branch trunk health verified strictly by canonical main push .github/workflows/ci.yml runs. Returns "unknown" when no canonical ci.yml evidence exists and "unavailable" on GitHub Actions API failure or offline local state.',
      inputSchema: z.object({
        repository: z
          .string()
          .optional()
          .describe('Single repository in owner/repo format'),
        repositories: z
          .array(z.string())
          .max(10)
          .optional()
          .describe('Multiple repositories in owner/repo format'),
        label: z
          .string()
          .max(100)
          .optional()
          .describe(
            `GitHub tracking issue label (default Plumb canonical label "${DEFAULT_GITHUB_INCIDENT_LABEL}")`,
          ),
        includeMainRun: z.boolean().optional().describe(
          'Include current main push ci.yml jobs for a single repository',
        ),
        includeResolved: z
          .boolean()
          .optional()
          .describe('Include resolved episodes in the response'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ repository, repositories, label, includeResolved, includeMainRun }) => {
      const requested = [
        ...(repository ? [repository] : []),
        ...(repositories ?? []),
      ];
      const localFile = localState.readLocalState();
      const rawRepos =
        requested.length > 0
          ? requested
          : deps.defaultRepositories.length > 0
            ? [...deps.defaultRepositories]
            : [...(localFile.repositories ?? [])];

      if (rawRepos.length === 0) {
        const notice =
          'No repository configured. Pass repository ("owner/repo") or set CI_GUARDIAN_REPOS.';
        const empty: GuardianStatusReport = {
          source: deps.githubToken ? 'github' : 'local',
          repositories: [],
          trunkHealth: 'unknown',
          checkedAt: deps.now().toISOString(),
          workerId: deps.defaultWorkerId,
          episodes: [],
          dataQuality: {
            issuesTruncated: false,
            runsTruncated: false,
            healthVerifiedByCiYml: false,
            warnings: [notice],
          },
          notice,
        };
        return ok(empty);
      }

      const normalizedRepos: string[] = [];
      for (const raw of rawRepos) {
        try {
          const valid = checkedRepository(raw);
          if (!normalizedRepos.includes(valid)) normalizedRepos.push(valid);
        } catch (error) {
          return refused({
            reason: 'invalid-input',
            message: (error as Error).message,
          });
        }
      }

      if (deps.githubToken) {
        const allEpisodes: EpisodeStatusView[] = [];
        const healthLevels: TrunkHealth[] = [];
        const warnings: string[] = [];
        let issuesTruncated = false;
        let runsTruncated = false;
        let healthVerifiedByCiYml = true;
        try {
          for (const repo of normalizedRepos) {
            const result = await github.listEpisodes({
              repository: repo,
              ownsLease: (episode, token) => localState.getSavedLease(repo, episode)?.leaseToken === token,
              label,
              includeResolved,
            });
            allEpisodes.push(...result.episodes);
            healthLevels.push(result.trunkHealth);
            if (result.issuesTruncated) issuesTruncated = true;
            if (result.runsTruncated) runsTruncated = true;
            if (!result.healthVerifiedByCiYml) healthVerifiedByCiYml = false;
            warnings.push(...result.warnings);
          }
        } catch (error) {
          return refused({
            reason: 'github-unavailable',
            message: (error as Error).message,
          });
        }

        let mainRun: GuardianStatusReport['mainRun'];
        if (includeMainRun && normalizedRepos.length === 1) {
          try {
            mainRun = await github.mainRun(normalizedRepos[0]);
            if (!mainRun) warnings.push('No canonical push run matched the current main commit.');
          } catch {
            warnings.push('Could not retrieve the current main job graph.');
          }
          if (mainRun?.incomplete) warnings.push('Only partial job data is available for this attempt.');
          if (healthLevels[0] === 'green' && mainRun?.state !== 'success') {
            healthLevels[0] = 'unknown';
            healthVerifiedByCiYml = false;
          }
        }
        const report: GuardianStatusReport = {
          ...(mainRun ? { mainRun } : {}),
          source: 'github',
          repositories: normalizedRepos,
          trunkHealth: combineTrunkHealth(healthLevels),
          checkedAt: deps.now().toISOString(),
          workerId: deps.defaultWorkerId,
          episodes: allEpisodes,
          dataQuality: {
            issuesTruncated,
            runsTruncated,
            healthVerifiedByCiYml,
            warnings,
          },
          ...(warnings.length > 0 ? { notice: warnings.join(' ') } : {}),
        };
        return ok(report);
      }

      // Local state fallback (offline / demo mode via FileIncidentLeaseStore).
      const allEpisodes: EpisodeStatusView[] = [];
      for (const repo of normalizedRepos) {
        const store = localState.leaseStoreForRepo(repo, deps.now);
        const incidents = (localFile.incidents ?? []).filter(
          (inc) => inc.repository === repo,
        );
        for (const incident of incidents) {
          const status = await store.status(incident.episodeKey, deps.now());
          if (!includeResolved && status.state === 'resolved') continue;
          allEpisodes.push({
            repository: repo,
            episodeKey: incident.episodeKey,
            state: status.state,
            incident,
            lease: status.lease ? publicLease(status.lease) : null,
            outcome: status.outcome ?? null,
            isMine:
              status.state === 'claimed' &&
              !!status.lease && localState.getSavedLease(repo, incident.episodeKey)?.leaseToken === status.lease.leaseToken,
          });
        }
      }

      const unresolved = allEpisodes.filter((ep) => ep.state !== 'resolved');
      const trunkHealth: TrunkHealth =
        unresolved.length > 0
          ? unresolved.every(
              (ep) =>
                ep.outcome?.kind === 'fix-proposed' ||
                ep.outcome?.kind === 'not-reproduced',
            )
            ? 'degraded'
            : 'broken'
          : 'unavailable';
      const offlineNotice =
        'Running in offline local state mode. Live canonical main push .github/workflows/ci.yml health is unavailable; configure github-cli.json for Station or GITHUB_TOKEN for standalone use.';
      const report: GuardianStatusReport = {
        source: 'local',
        repositories: normalizedRepos,
        trunkHealth,
        checkedAt: deps.now().toISOString(),
        workerId: deps.defaultWorkerId,
        episodes: allEpisodes,
        dataQuality: {
          issuesTruncated: false,
          runsTruncated: false,
          healthVerifiedByCiYml: false,
          warnings: [offlineNotice],
        },
        notice: offlineNotice,
      };
      return ok(report);
    },
  );

  server.registerTool(
    'ci_guardian_claim',
    {
      description:
        'Claim a TTL-bounded worker lease on an open ci-incident/v1 episode for this local Station worker (default workerKind: "local-station"). Returns structured refusal data when already claimed, conflicted, or resolved.',
      inputSchema: z.object({
        repository: z.string().describe('Repository in owner/repo format'),
        episodeKey: z.string().min(1).max(256),
        workerId: z.string().min(1).max(128).optional(),
        workerKind: z.string().min(1).max(64).optional(),
        ttlSeconds: z
          .number()
          .int()
          .min(60)
          .max(MAX_LEASE_TTL_SECONDS)
          .optional(),
        label: z.string().max(100).optional(),
      }),
    },
    async ({
      repository: rawRepo,
      episodeKey,
      workerId,
      workerKind,
      ttlSeconds,
      label,
    }) => {
      let repository: string;
      try {
        repository = checkedRepository(rawRepo);
      } catch (error) {
        const result: GuardianClaimResult = {
          refused: true,
          acquired: false,
          reason: 'invalid-input',
          message: (error as Error).message,
          repository: rawRepo,
          episodeKey,
        };
        return refused(result);
      }

      const resolvedWorkerId = workerId?.trim() || deps.defaultWorkerId;
      const resolvedWorkerKind = workerKind?.trim() || 'local-station';
      const resolvedTtl = ttlSeconds ?? DEFAULT_LEASE_TTL_SECONDS;

      try {
        const { store, source } = resolveStore(repository, label);
        const expectedIssueNumber = source === 'github'
          ? (await store.status(episodeKey, deps.now())).issueNumber
          : undefined;
        if (source === 'github' && !expectedIssueNumber) {
          throw new Error('A trusted GitHub tracking issue is required before claiming.');
        }
        if ([resolvedWorkerId, resolvedWorkerKind].some(value => value.includes('<!-- plumb:'))) {
          throw new Error('Worker names must not contain incident control markers.');
        }
        const claim = await store.claim({
          episodeKey,
          expectedIssueNumber,
          workerId: resolvedWorkerId,
          workerKind: resolvedWorkerKind,
          ttlSeconds: resolvedTtl,
          now: deps.now(),
        });

        if (!claim.acquired) {
          const holderDetail = claim.holder
            ? ` by ${claim.holder.workerId} (${claim.holder.workerKind}) until ${claim.holder.expiresAt}`
            : '';
          const message =
            claim.reason === 'already-resolved'
              ? `Episode ${episodeKey} is already resolved.`
              : `Episode ${episodeKey} could not be claimed (${claim.reason}${holderDetail}).`;
          const result: GuardianClaimResult = {
            refused: true,
            acquired: false,
            reason: claim.reason,
            message,
            repository,
            episodeKey,
            ...(claim.holder ? { holder: publicLease(claim.holder) } : {}),
          };
          return refused(result);
        }

        localState.saveLease(repository, claim.lease);
        const result: GuardianClaimResult = {
          acquired: true,
          repository,
          episodeKey,
          lease: publicLease(claim.lease),
        };
        return ok(result);
      } catch (error) {
        return refused({
          acquired: false,
          reason: 'invalid-input',
          message: (error as Error).message,
          repository,
          episodeKey,
        });
      }
    },
  );

  server.registerTool(
    'ci_guardian_release',
    {
      description:
        'Release a claimed lease and optionally record a structured remediation outcome (fixed, reverted or flake). Requires a claim saved by this installation.',
      inputSchema: z.object({
        repository: z.string().describe('Repository in owner/repo format'),
        episodeKey: z.string().min(1).max(256),
        outcome: outcomeEnum.optional(),
        summary: z.string().max(4000).optional(),
        prUrl: z.string().url().optional(),
        fixSha: z.string().min(7).max(64).optional(),
        reason: z.string().max(256).optional(),
        label: z.string().max(100).optional(),
      }),
    },
    async ({
      repository: rawRepo,
      episodeKey,
      outcome,
      summary,
      prUrl,
      fixSha,
      reason,
      label,
    }) => {
      let repository: string;
      try {
        repository = checkedRepository(rawRepo);
      } catch (error) {
        const result: GuardianReleaseResult = {
          refused: true,
          released: false,
          reason: 'invalid-input',
          message: (error as Error).message,
          repository: rawRepo,
          episodeKey,
        };
        return refused(result);
      }

      const saved = localState.getSavedLease(repository, episodeKey);
      const token = saved?.leaseToken;

      if (!token) {
        const result: GuardianReleaseResult = {
          refused: true,
          released: false,
          reason: 'missing-lease-token',
          message: `No active local lease token found for ${episodeKey}. Claim the episode on this installation first.`,
          repository,
          episodeKey,
        };
        return refused(result);
      }

      try {
        if ([summary, reason, prUrl].some(value => value?.includes('<!-- plumb:'))) {
          throw new Error('Worker text must not contain incident control markers.');
        }
        const { store } = resolveStore(repository, label);
        let recordedOutcome:
          | Awaited<ReturnType<IncidentLeaseStore['recordOutcome']>>
          | undefined;

        if (outcome) {
          const current = await store.status(episodeKey, deps.now());
          if (current.state !== 'claimed' || current.lease?.leaseToken !== token) {
            throw new Error('Recording an outcome requires the active lease token.');
          }
          const mapped = mapGuardianOutcome(outcome, summary);
          recordedOutcome = await store.recordOutcome({
            episodeKey,
            leaseToken: token,
            outcome: {
              kind: mapped.kind,
              summary: mapped.summary,
              ...(prUrl ? { prUrl } : {}),
              ...(fixSha ? { fixSha } : {}),
              workerId: saved?.workerId ?? deps.defaultWorkerId,
            },
            closeIssue: false,
            now: deps.now(),
          });
        }

        let released = false;
        const releaseRes = await store.release({
          episodeKey,
          leaseToken: token,
          reason:
            reason?.trim() ||
            (outcome ? `outcome:${outcome}` : 'released-by-operator'),
          now: deps.now(),
        });
        if (!releaseRes.released) {
          if (!recordedOutcome) {
            const result: GuardianReleaseResult = {
              refused: true,
              released: false,
              reason: releaseRes.reason,
              message: `Could not release lease for ${episodeKey} (${releaseRes.reason}).`,
              repository,
              episodeKey,
            };
            return refused(result);
          }
          // FileIncidentLeaseStore clears the matching lease during recordOutcome.
          if (releaseRes.reason === 'not-found') {
            released = true;
          }
        } else {
          released = true;
        }
        localState.removeSavedLease(repository, episodeKey);

        const result: GuardianReleaseResult = {
          released,
          outcomeRecorded: Boolean(recordedOutcome),
          repository,
          episodeKey,
          ...(recordedOutcome ? { outcome: recordedOutcome } : {}),
          message: recordedOutcome
            ? `Recorded ${outcome} outcome${released ? ' and released lease' : ''} for ${episodeKey}.`
            : `Released lease for ${episodeKey}.`,
        };
        return ok(result);
      } catch (error) {
        const result: GuardianReleaseResult = {
          refused: true,
          released: false,
          reason: 'release-failed',
          message: (error as Error).message,
          repository,
          episodeKey,
        };
        return refused(result);
      }
    },
  );

  server.registerTool(
    'ci_guardian_landing_tax',
    {
      description:
        'Measure PR commit churn (post-PR-open commits as a percentage of PR commits, plus merge-main churn and before/after trend delta) across recent PRs, with optional Station usage receipt join for build vs post-open agent turns. Reports commit churn (and optional agent turn counts), not token usage. Paginates PRs and PR commits and exposes missing or truncated data in dataQuality.',
      inputSchema: z.object({
        repository: z.string().describe('Repository in owner/repo format'),
        limit: z.number().int().min(1).max(30).optional(),
        state: z.enum(['closed', 'open', 'all']).optional(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ repository: rawRepo, limit, state }) => {
      let repository: string;
      try {
        repository = checkedRepository(rawRepo);
      } catch (error) {
        return refused({
          reason: 'invalid-input',
          message: (error as Error).message,
        });
      }

      const prLimit = limit ?? 10;
      const prState = state ?? 'closed';
      const usageReceipts = localState.readUsageReceipts(repository);

      if (deps.githubToken) {
        try {
          const { pullRequests, pullsScanTruncated } =
            await github.listPullRequestsWithCommits({
              repository,
              limit: prLimit,
              state: prState,
            });
          return ok(
            computeLandingTaxReport({
              source: 'github',
              repository,
              pullRequests,
              usageReceipts,
              checkedAt: deps.now().toISOString(),
              requestedPrLimit: prLimit,
              pullsScanTruncated,
            }),
          );
        } catch (error) {
          return refused({
            reason: 'github-unavailable',
            message: (error as Error).message,
          });
        }
      }

      const localFile = localState.readLocalState();
      const localPrs = (localFile.pullRequests?.[repository] ?? []).slice(
        0,
        prLimit,
      );
      return ok(
        computeLandingTaxReport({
          source: 'local',
          repository,
          pullRequests: localPrs,
          usageReceipts,
          checkedAt: deps.now().toISOString(),
          requestedPrLimit: prLimit,
          pullsScanTruncated: false,
          notice:
            'Computed from local state fixtures. Connect GitHub CLI in Station or set GITHUB_TOKEN for standalone use.',
        }),
      );
    },
  );

  return server;
}

export function depsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): GuardianServerDeps {
  const dataDir =
    env.PLUGIN_DATA ||
    env.CI_GUARDIAN_DATA_DIR ||
    join(homedir(), '.kontour', 'ci-guardian');
  const connection = env.PLUGIN_DATA ? readConnection(env.PLUGIN_DATA) : undefined;
  const githubApiUrl = env.PLUGIN_DATA ? 'https://api.github.com' :
    env.CI_GUARDIAN_GITHUB_API_URL || 'https://api.github.com';
  const githubToken = env.PLUGIN_DATA ? connection?.token :
    env.GITHUB_TOKEN?.trim() || env.GH_TOKEN?.trim() || undefined;
  const defaultRepositories = (env.CI_GUARDIAN_REPOS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const defaultWorkerId =
    env.CI_GUARDIAN_WORKER_ID?.trim() ||
    `station-${hostname().replace(/[^A-Za-z0-9._-]/g, '-')}`;
  const fixedNow = env.CI_GUARDIAN_TEST_NOW
    ? Date.parse(env.CI_GUARDIAN_TEST_NOW)
    : Number.NaN;
  const now = Number.isFinite(fixedNow)
    ? () => new Date(fixedNow)
    : () => new Date();

  return {
    dataDir,
    githubApiUrl,
    githubToken,
    allowedRepositories: connection?.repositories,
    defaultRepositories: connection?.repositories ?? defaultRepositories,
    defaultWorkerId,
    fetchImpl: globalThis.fetch,
    now,
  };
}

export async function main(): Promise<void> {
  const server = createGuardianServer(depsFromEnv());
  await server.connect(new StdioServerTransport());
}
