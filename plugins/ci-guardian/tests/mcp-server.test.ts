import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  createCiIncident,
  formatCiIncidentMarker,
} from '@kontourai/plumb/incident';
import { DEFAULT_GITHUB_INCIDENT_LABEL } from '@kontourai/plumb/lease';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const PLUGIN_DIR = resolve(import.meta.dirname, '..');
const SERVER_BUNDLE = join(PLUGIN_DIR, 'server', 'ci-guardian-mcp.mjs');

interface MockIssue {
  number: number;
  title: string;
  state: 'open' | 'closed';
  html_url: string;
  body: string;
  labels: Array<{ name: string }>;
}

interface MockComment {
  id: number;
  body: string;
}

interface MockPullRequest {
  number: number;
  title: string;
  html_url: string;
  state: string;
  created_at: string;
  merged_at: string | null;
  user: { login: string };
  head: { ref: string };
  commits: Array<{
    sha: string;
    parents: Array<{ sha: string }>;
    commit: {
      message: string;
      author: { date: string };
      committer: { date: string };
    };
  }>;
}

async function readRequestBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

async function callToolJson<T = Record<string, unknown>>(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: Array<{ text?: string }>;
    isError?: boolean;
  };
  // Station masks isError text; refusals must always be structured data.
  expect(result.isError).toBeFalsy();
  const raw = result.content[0]?.text ?? '';
  return JSON.parse(raw) as T;
}

describe('plugins/ci-guardian bundled MCP server (GitHub loopback)', () => {
  const REPO = 'kontourai/demo-app';
  const incident = createCiIncident({
    repository: REPO,
    branch: 'main',
    headSha: 'abc1234567890abcdef1234567890abcdef12345',
    lastGreenSha: '111222333444555666777888999000aaabbbcccd',
    workflowName: 'Main: Guardian',
    workflowPath: '.github/workflows/main-guardian.yml',
    runId: 90421,
    runAttempt: 1,
    runUrl: `https://github.com/${REPO}/actions/runs/90421`,
    failedJobs: [
      {
        id: 7001,
        name: 'unit-tests',
        conclusion: 'failure',
        failedSteps: ['Run vitest'],
        logTail: 'FAIL src/router.test.ts: expected 200 received 500',
      },
    ],
    suspectCommits: [
      {
        sha: 'abc1234567890abcdef1234567890abcdef12345',
        subject: 'feat: tighten route guard (#412)',
        prNumber: 412,
      },
    ],
    createdAt: '2026-12-25T18:00:00.000Z',
  });

  let mockServer: Server;
  let mockOrigin: string;
  let dataDir: string;
  let client: Client;
  let nextCommentId = 100;

  const issues: MockIssue[] = [
    {
      number: 77,
      title: `CI Incident: ${incident.workflowName} (${incident.branch})`,
      state: 'open',
      html_url: `https://github.com/${REPO}/issues/77`,
      body: [
        `Tracking main-branch failure on \`${incident.branch}\`.`,
        '',
        `<!-- plumb:episode/v1 {"episodeKey":${JSON.stringify(incident.episodeKey)}} -->`,
        formatCiIncidentMarker(incident),
      ].join('\n'),
      labels: [{ name: DEFAULT_GITHUB_INCIDENT_LABEL }],
    },
  ];
  const commentsByIssue = new Map<number, MockComment[]>([[77, []]]);
  const pullRequests: MockPullRequest[] = [
    {
      number: 401,
      title: 'feat: add cache layer',
      html_url: `https://github.com/${REPO}/pull/401`,
      state: 'closed',
      created_at: '2026-12-20T12:00:00.000Z',
      merged_at: '2026-12-20T16:00:00.000Z',
      user: { login: 'alice' },
      head: { ref: 'feat/cache-layer' },
      commits: [
        {
          sha: 'aaa0001',
          parents: [{ sha: 'base' }],
          commit: {
            message: 'feat: implement cache',
            author: { date: '2026-12-20T11:00:00.000Z' },
            committer: { date: '2026-12-20T11:00:00.000Z' },
          },
        },
        {
          sha: 'aaa0002',
          parents: [{ sha: 'aaa0001' }],
          commit: {
            message: 'fix: satisfy lint after CI failure',
            author: { date: '2026-12-20T13:00:00.000Z' },
            committer: { date: '2026-12-20T13:00:00.000Z' },
          },
        },
        {
          sha: 'aaa0003',
          parents: [{ sha: 'aaa0002' }, { sha: 'main1' }],
          commit: {
            message: "Merge branch 'main' into feat/cache-layer",
            author: { date: '2026-12-20T14:00:00.000Z' },
            committer: { date: '2026-12-20T14:00:00.000Z' },
          },
        },
        {
          sha: 'aaa0004',
          parents: [{ sha: 'aaa0003' }],
          commit: {
            message: 'fix: retry flaky test',
            author: { date: '2026-12-20T15:00:00.000Z' },
            committer: { date: '2026-12-20T15:00:00.000Z' },
          },
        },
      ],
    },
    {
      number: 410,
      title: 'fix: normalize headers',
      html_url: `https://github.com/${REPO}/pull/410`,
      state: 'closed',
      created_at: '2026-12-24T12:00:00.000Z',
      merged_at: '2026-12-24T13:00:00.000Z',
      user: { login: 'bob' },
      head: { ref: 'fix/normalize-headers' },
      commits: [
        {
          sha: 'bbb0001',
          parents: [{ sha: 'base2' }],
          commit: {
            message: 'fix: normalize headers',
            author: { date: '2026-12-24T11:30:00.000Z' },
            committer: { date: '2026-12-24T11:30:00.000Z' },
          },
        },
        {
          sha: 'bbb0002',
          parents: [{ sha: 'bbb0001' }],
          commit: {
            message: 'test: add header edge case',
            author: { date: '2026-12-24T11:45:00.000Z' },
            committer: { date: '2026-12-24T11:45:00.000Z' },
          },
        },
        {
          sha: 'bbb0003',
          parents: [{ sha: 'bbb0002' }],
          commit: {
            message: 'chore: update docs',
            author: { date: '2026-12-24T11:55:00.000Z' },
            committer: { date: '2026-12-24T11:55:00.000Z' },
          },
        },
        {
          sha: 'bbb0004',
          parents: [{ sha: 'bbb0003' }],
          commit: {
            message: 'fix: snapshot update',
            author: { date: '2026-12-24T12:20:00.000Z' },
            committer: { date: '2026-12-24T12:20:00.000Z' },
          },
        },
      ],
    },
  ];

  beforeAll(async () => {
    mockServer = createServer(async (req, res) => {
      const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
      const { pathname, searchParams } = parsed;

      if (req.method === 'GET' && pathname === `/repos/${REPO}/issues`) {
        const state = searchParams.get('state') ?? 'open';
        const filtered = issues.filter((issue) =>
          state === 'all' ? true : issue.state === state,
        );
        sendJson(res, 200, filtered);
        return;
      }

      const issueCommentsMatch = pathname.match(
        new RegExp(`^/repos/${REPO}/issues/(\\d+)/comments$`),
      );
      if (issueCommentsMatch) {
        const issueNumber = Number(issueCommentsMatch[1]);
        if (req.method === 'GET') {
          sendJson(res, 200, commentsByIssue.get(issueNumber) ?? []);
          return;
        }
        if (req.method === 'POST') {
          const payload = JSON.parse(await readRequestBody(req)) as {
            body: string;
          };
          const created: MockComment = {
            id: nextCommentId++,
            body: payload.body,
          };
          const list = commentsByIssue.get(issueNumber) ?? [];
          list.push(created);
          commentsByIssue.set(issueNumber, list);
          sendJson(res, 201, created);
          return;
        }
      }

      const singleIssueMatch = pathname.match(
        new RegExp(`^/repos/${REPO}/issues/(\\d+)$`),
      );
      if (singleIssueMatch && req.method === 'PATCH') {
        const issueNumber = Number(singleIssueMatch[1]);
        const target = issues.find((i) => i.number === issueNumber);
        if (!target) {
          sendJson(res, 404, { message: 'Not Found' });
          return;
        }
        const patch = JSON.parse(await readRequestBody(req)) as {
          state?: 'open' | 'closed';
          body?: string;
        };
        if (patch.state) target.state = patch.state;
        if (patch.body !== undefined) target.body = patch.body;
        sendJson(res, 200, target);
        return;
      }

      if (req.method === 'GET' && pathname === `/repos/${REPO}/actions/runs`) {
        sendJson(res, 200, {
          workflow_runs: [{ status: 'completed', conclusion: 'success' }],
        });
        return;
      }

      if (req.method === 'GET' && pathname === `/repos/${REPO}/pulls`) {
        sendJson(
          res,
          200,
          pullRequests.map(({ commits: _commits, ...rest }) => rest),
        );
        return;
      }

      const prCommitsMatch = pathname.match(
        new RegExp(`^/repos/${REPO}/pulls/(\\d+)/commits$`),
      );
      if (prCommitsMatch && req.method === 'GET') {
        const prNumber = Number(prCommitsMatch[1]);
        const pr = pullRequests.find((entry) => entry.number === prNumber);
        sendJson(res, 200, pr?.commits ?? []);
        return;
      }

      sendJson(res, 404, { message: `Unhandled mock route: ${pathname}` });
    });

    mockServer.listen(0, '127.0.0.1');
    await once(mockServer, 'listening');
    mockOrigin = `http://127.0.0.1:${(mockServer.address() as { port: number }).port}`;

    dataDir = mkdtempSync(join(tmpdir(), 'ci-guardian-plugin-test-'));
    writeFileSync(
      join(dataDir, 'usage-receipts.json'),
      JSON.stringify([
        { prNumber: 401, buildTurns: 4, postOpenTurns: 6 },
        { branch: 'fix/normalize-headers', buildTurns: 4, postOpenTurns: 1 },
      ]),
      'utf8',
    );

    client = new Client({ name: 'ci-guardian-test', version: '1.0.0' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [SERVER_BUNDLE],
        env: {
          PLUGIN_DATA: dataDir,
          CI_GUARDIAN_DATA_DIR: dataDir,
          CI_GUARDIAN_GITHUB_API_URL: mockOrigin,
          CI_GUARDIAN_REPOS: REPO,
          CI_GUARDIAN_WORKER_ID: 'station-dev-box',
          CI_GUARDIAN_TEST_NOW: '2026-12-25T19:00:00.000Z',
          GITHUB_TOKEN: 'ghp_test_token_loopback',
          PATH: process.env.PATH ?? '',
        },
      }),
    );
  });

  afterAll(async () => {
    await client?.close();
    mockServer?.close();
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  it('lists all four CI Guardian MCP tools with read-only annotations on query tools', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'ci_guardian_claim',
      'ci_guardian_landing_tax',
      'ci_guardian_release',
      'ci_guardian_status',
    ]);
    expect(
      tools.find((t) => t.name === 'ci_guardian_status')?.annotations
        ?.readOnlyHint,
    ).toBe(true);
    expect(
      tools.find((t) => t.name === 'ci_guardian_landing_tax')?.annotations
        ?.readOnlyHint,
    ).toBe(true);
  });

  it('runs the full status -> claim -> conflict refusal -> release -> verified-green lifecycle', async () => {
    const initial = await callToolJson<{
      source: string;
      trunkHealth: string;
      episodes: Array<{
        episodeKey: string;
        state: string;
        issueNumber: number;
        isMine: boolean;
        incident: { workflowName: string; failedJobs: Array<{ name: string }> };
      }>;
    }>(client, 'ci_guardian_status', { repository: REPO });

    expect(initial.source).toBe('github');
    expect(initial.trunkHealth).toBe('broken');
    expect(initial.episodes).toHaveLength(1);
    expect(initial.episodes[0]).toMatchObject({
      episodeKey: incident.episodeKey,
      state: 'unclaimed',
      issueNumber: 77,
      isMine: false,
    });
    expect(initial.episodes[0].incident.failedJobs[0].name).toBe('unit-tests');

    const claimed = await callToolJson<{
      acquired: boolean;
      lease: {
        workerId: string;
        workerKind: string;
        leaseToken: string;
      };
    }>(client, 'ci_guardian_claim', {
      repository: REPO,
      episodeKey: incident.episodeKey,
    });
    expect(claimed.acquired).toBe(true);
    expect(claimed.lease.workerId).toBe('station-dev-box');
    expect(claimed.lease.workerKind).toBe('local-station');
    expect(claimed.lease.leaseToken).toBeTruthy();

    const conflict = await callToolJson<{
      refused: boolean;
      acquired: boolean;
      reason: string;
      holder?: { workerId: string };
    }>(client, 'ci_guardian_claim', {
      repository: REPO,
      episodeKey: incident.episodeKey,
      workerId: 'gha-runner-99',
      workerKind: 'github-actions',
    });
    expect(conflict).toMatchObject({
      refused: true,
      acquired: false,
      reason: 'already-claimed',
      holder: { workerId: 'station-dev-box' },
    });

    const whileClaimed = await callToolJson<{
      episodes: Array<{ state: string; isMine: boolean }>;
    }>(client, 'ci_guardian_status', { repository: REPO });
    expect(whileClaimed.episodes[0]).toMatchObject({
      state: 'claimed',
      isMine: true,
    });

    const released = await callToolJson<{
      released: boolean;
      outcomeRecorded: boolean;
      outcome: { kind: string; summary: string; prUrl?: string };
    }>(client, 'ci_guardian_release', {
      repository: REPO,
      episodeKey: incident.episodeKey,
      outcome: 'reverted',
      summary: 'Reverted #412 to restore unit-tests on main.',
      prUrl: `https://github.com/${REPO}/pull/413`,
    });
    expect(released.released).toBe(true);
    expect(released.outcomeRecorded).toBe(true);
    expect(released.outcome).toMatchObject({
      kind: 'fix-proposed',
      prUrl: `https://github.com/${REPO}/pull/413`,
    });
    expect(released.outcome.summary).toContain('[reverted]');

    const afterMitigation = await callToolJson<{
      trunkHealth: string;
      episodes: Array<{ state: string; outcome: { kind: string } }>;
    }>(client, 'ci_guardian_status', { repository: REPO });
    expect(afterMitigation.trunkHealth).toBe('degraded');
    expect(afterMitigation.episodes[0].state).toBe('unclaimed');
    expect(afterMitigation.episodes[0].outcome.kind).toBe('fix-proposed');

    const resolved = await callToolJson<{
      outcomeRecorded: boolean;
      outcome: { kind: string };
    }>(client, 'ci_guardian_release', {
      repository: REPO,
      episodeKey: incident.episodeKey,
      outcome: 'verified-green',
      summary: 'Main workflow green after revert #413.',
    });
    expect(resolved.outcomeRecorded).toBe(true);
    expect(resolved.outcome.kind).toBe('verified-green');
    expect(issues[0].state).toBe('closed');

    const finalStatus = await callToolJson<{
      trunkHealth: string;
      episodes: unknown[];
    }>(client, 'ci_guardian_status', { repository: REPO });
    expect(finalStatus.trunkHealth).toBe('green');
    expect(finalStatus.episodes).toEqual([]);
  });

  it('computes Landing Tax % with merge-main churn, before/after trend, and usage receipt join', async () => {
    const report = await callToolJson<{
      source: string;
      repository: string;
      prCount: number;
      totalCommits: number;
      buildCommits: number;
      postOpenCommits: number;
      mergeMainCommits: number;
      averageLandingTaxPct: number;
      medianLandingTaxPct: number;
      usageReceiptsJoined: number;
      averageTurnLandingTaxPct: number;
      beforeAfter: {
        earlierAvgPct: number;
        recentAvgPct: number;
        deltaPct: number;
      };
      pullRequests: Array<{
        number: number;
        buildCommits: number;
        postOpenCommits: number;
        mergeMainCommits: number;
        landingTaxPct: number;
        turnLandingTaxPct?: number;
      }>;
    }>(client, 'ci_guardian_landing_tax', { repository: REPO, limit: 10 });

    expect(report.source).toBe('github');
    expect(report.prCount).toBe(2);
    expect(report.totalCommits).toBe(8);
    expect(report.buildCommits).toBe(4);
    expect(report.postOpenCommits).toBe(4);
    expect(report.mergeMainCommits).toBe(1);
    expect(report.averageLandingTaxPct).toBe(50);
    expect(report.medianLandingTaxPct).toBe(50);
    expect(report.beforeAfter).toMatchObject({
      earlierAvgPct: 75,
      recentAvgPct: 25,
      deltaPct: -50,
    });
    expect(report.usageReceiptsJoined).toBe(2);
    expect(report.averageTurnLandingTaxPct).toBe(40);
    expect(report.pullRequests.find((p) => p.number === 401)).toMatchObject({
      buildCommits: 1,
      postOpenCommits: 3,
      mergeMainCommits: 1,
      landingTaxPct: 75,
      turnLandingTaxPct: 60,
    });
    expect(report.pullRequests.find((p) => p.number === 410)).toMatchObject({
      buildCommits: 3,
      postOpenCommits: 1,
      mergeMainCommits: 0,
      landingTaxPct: 25,
      turnLandingTaxPct: 20,
    });
  });

  it('returns structured refusal for invalid repository format without setting isError', async () => {
    const bad = await callToolJson<{
      refused: boolean;
      reason: string;
    }>(client, 'ci_guardian_status', { repository: '../etc/passwd' });
    expect(bad).toMatchObject({
      refused: true,
      reason: 'invalid-input',
    });
  });
});

describe('plugins/ci-guardian bundled MCP server (offline local state fallback)', () => {
  const REPO = 'kontourai/offline-demo';
  const localIncident = createCiIncident({
    repository: REPO,
    branch: 'main',
    headSha: 'def4567890abcdef1234567890abcdef12345678',
    lastGreenSha: '000111222333444555666777888999aaabbbcccd',
    workflowName: 'Main: Offline Check',
    workflowPath: '.github/workflows/main.yml',
    runId: 12,
    runAttempt: 1,
    runUrl: `https://github.com/${REPO}/actions/runs/12`,
    failedJobs: [
      {
        id: 1,
        name: 'typecheck',
        conclusion: 'failure',
        failedSteps: ['tsc'],
        logTail: 'error TS2322: Type string is not assignable to type number',
      },
    ],
    suspectCommits: [],
    createdAt: '2026-12-25T18:30:00.000Z',
  });

  let dataDir: string;
  let client: Client;

  beforeAll(async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'ci-guardian-offline-test-'));
    writeFileSync(
      join(dataDir, 'local-state.json'),
      JSON.stringify({
        repositories: [REPO],
        incidents: [localIncident],
      }),
      'utf8',
    );
    client = new Client({ name: 'ci-guardian-offline', version: '1.0.0' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [SERVER_BUNDLE],
        env: {
          PLUGIN_DATA: dataDir,
          CI_GUARDIAN_DATA_DIR: dataDir,
          CI_GUARDIAN_WORKER_ID: 'station-offline-box',
          CI_GUARDIAN_TEST_NOW: '2026-12-25T19:00:00.000Z',
          PATH: process.env.PATH ?? '',
        },
      }),
    );
  });

  afterAll(async () => {
    await client?.close();
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  it('serves local FileIncidentLeaseStore claims and releases when GITHUB_TOKEN is unset', async () => {
    const status = await callToolJson<{
      source: string;
      trunkHealth: string;
      notice?: string;
      episodes: Array<{ episodeKey: string; state: string }>;
    }>(client, 'ci_guardian_status');
    expect(status.source).toBe('local');
    expect(status.trunkHealth).toBe('broken');
    expect(status.notice).toContain('local state mode');
    expect(status.episodes).toHaveLength(1);

    const claim = await callToolJson<{ acquired: boolean }>(
      client,
      'ci_guardian_claim',
      {
        repository: REPO,
        episodeKey: localIncident.episodeKey,
      },
    );
    expect(claim.acquired).toBe(true);

    const release = await callToolJson<{
      released: boolean;
      outcomeRecorded: boolean;
    }>(client, 'ci_guardian_release', {
      repository: REPO,
      episodeKey: localIncident.episodeKey,
      outcome: 'flake',
      summary: 'Transient runner glitch.',
    });
    expect(release.released).toBe(true);
    expect(release.outcomeRecorded).toBe(true);
  });
});

describe('plugins/ci-guardian bundled MCP server (live GitHub regression cases)', () => {
  const REPO = 'kontourai/busy-repo';

  let mockServer: Server;
  let mockOrigin: string;
  let dataDir: string;
  let client: Client;
  let workflowRunsPayload: Array<{
    status: string;
    conclusion: string | null;
    path?: string;
    event?: string;
  }> = [];
  const recordedRunsQueries: URLSearchParams[] = [];
  const recordedPullsQueries: URLSearchParams[] = [];

  // 45 closed-without-merging PRs ahead of 7 merged PRs so page 1 (per_page=40)
  // has zero merged PRs and page 2 has 5 unmerged + 7 merged PRs.
  const closedPulls: MockPullRequest[] = [
    ...Array.from({ length: 45 }, (_, idx) => ({
      number: 900 - idx,
      title: `chore: abandoned draft #${900 - idx}`,
      html_url: `https://github.com/${REPO}/pull/${900 - idx}`,
      state: 'closed',
      created_at: '2026-12-25T10:00:00.000Z',
      merged_at: null,
      user: { login: 'bot' },
      head: { ref: `abandoned-${900 - idx}` },
      commits: [],
    })),
    ...Array.from({ length: 7 }, (_, idx) => {
      const prNumber = 800 - idx;
      return {
        number: prNumber,
        title: `fix: real merged change #${prNumber}`,
        html_url: `https://github.com/${REPO}/pull/${prNumber}`,
        state: 'closed',
        created_at: '2026-12-24T10:00:00.000Z',
        merged_at: '2026-12-24T12:00:00.000Z',
        user: { login: 'dev' },
        head: { ref: `fix/merged-${prNumber}` },
        commits: [
          {
            sha: `build-${prNumber}`,
            parents: [{ sha: 'base' }],
            commit: {
              message: `fix: initial commit for #${prNumber}`,
              author: { date: '2026-12-24T09:30:00.000Z' },
              committer: { date: '2026-12-24T09:30:00.000Z' },
            },
          },
          {
            sha: `post-${prNumber}`,
            parents: [{ sha: `build-${prNumber}` }],
            commit: {
              message: `fix: follow-up after CI on #${prNumber}`,
              author: { date: '2026-12-24T11:00:00.000Z' },
              committer: { date: '2026-12-24T11:00:00.000Z' },
            },
          },
        ],
      };
    }),
  ];

  beforeAll(async () => {
    mockServer = createServer((req, res) => {
      const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
      const { pathname, searchParams } = parsed;

      if (req.method === 'GET' && pathname === `/repos/${REPO}/issues`) {
        sendJson(res, 200, []);
        return;
      }

      if (req.method === 'GET' && pathname === `/repos/${REPO}/actions/runs`) {
        recordedRunsQueries.push(new URLSearchParams(searchParams));
        const eventFilter = searchParams.get('event');
        const statusFilter = searchParams.get('status');
        const perPage = Number(searchParams.get('per_page') ?? '30');
        const filtered = workflowRunsPayload
          .filter((run) => (!eventFilter ? true : run.event === eventFilter))
          .filter((run) => (!statusFilter ? true : run.status === statusFilter))
          .slice(0, perPage);
        sendJson(res, 200, { workflow_runs: filtered });
        return;
      }

      if (req.method === 'GET' && pathname === `/repos/${REPO}/pulls`) {
        recordedPullsQueries.push(new URLSearchParams(searchParams));
        const perPage = Number(searchParams.get('per_page') ?? '30');
        const page = Number(searchParams.get('page') ?? '1');
        const start = (page - 1) * perPage;
        const slice = closedPulls
          .slice(start, start + perPage)
          .map(({ commits: _commits, ...rest }) => rest);
        sendJson(res, 200, slice);
        return;
      }

      const prCommitsMatch = pathname.match(
        new RegExp(`^/repos/${REPO}/pulls/(\\d+)/commits$`),
      );
      if (prCommitsMatch && req.method === 'GET') {
        const prNumber = Number(prCommitsMatch[1]);
        const pr = closedPulls.find((entry) => entry.number === prNumber);
        sendJson(res, 200, pr?.commits ?? []);
        return;
      }

      sendJson(res, 404, { message: `Unhandled mock route: ${pathname}` });
    });

    mockServer.listen(0, '127.0.0.1');
    await once(mockServer, 'listening');
    mockOrigin = `http://127.0.0.1:${(mockServer.address() as { port: number }).port}`;

    dataDir = mkdtempSync(join(tmpdir(), 'ci-guardian-regression-test-'));
    client = new Client({ name: 'ci-guardian-regression', version: '1.0.0' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [SERVER_BUNDLE],
        env: {
          PLUGIN_DATA: dataDir,
          CI_GUARDIAN_DATA_DIR: dataDir,
          CI_GUARDIAN_GITHUB_API_URL: mockOrigin,
          CI_GUARDIAN_REPOS: REPO,
          CI_GUARDIAN_WORKER_ID: 'station-regression-box',
          CI_GUARDIAN_TEST_NOW: '2026-12-25T19:00:00.000Z',
          GITHUB_TOKEN: 'ghp_test_token_regression',
          PATH: process.env.PATH ?? '',
        },
      }),
    );
  });

  afterAll(async () => {
    await client?.close();
    mockServer?.close();
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  it('over-fetches and filters merged PRs before slicing when closed-unmerged PRs sit ahead of merged PRs', async () => {
    recordedPullsQueries.length = 0;

    const report = await callToolJson<{
      source: string;
      prCount: number;
      averageLandingTaxPct: number;
      pullRequests: Array<{ number: number; state: string }>;
    }>(client, 'ci_guardian_landing_tax', {
      repository: REPO,
      limit: 5,
      state: 'closed',
    });

    expect(report.source).toBe('github');
    expect(report.prCount).toBe(5);
    expect(report.averageLandingTaxPct).toBe(50);
    expect(report.pullRequests.map((pr) => pr.number)).toEqual([
      800, 799, 798, 797, 796,
    ]);
    expect(report.pullRequests.every((pr) => pr.state === 'merged')).toBe(true);
    expect(recordedPullsQueries.map((q) => q.get('page'))).toEqual(['1', '2']);
    expect(recordedPullsQueries[0]?.get('per_page')).toBe('40');
  });

  it('infers green trunkHealth from completed ci.yml push run despite in-progress, skipped, or non-CI runs ahead of it', async () => {
    recordedRunsQueries.length = 0;
    workflowRunsPayload = [
      {
        status: 'in_progress',
        conclusion: null,
        path: '.github/workflows/main-health.yml',
        event: 'schedule',
      },
      {
        status: 'in_progress',
        conclusion: null,
        path: '.github/workflows/pages.yml',
        event: 'push',
      },
      {
        status: 'completed',
        conclusion: 'skipped',
        path: '.github/workflows/docs.yml',
        event: 'push',
      },
      {
        status: 'completed',
        conclusion: 'cancelled',
        path: '.github/workflows/pages.yml',
        event: 'push',
      },
      {
        status: 'completed',
        conclusion: 'success',
        path: '.github/workflows/ci.yml',
        event: 'push',
      },
    ];

    const status = await callToolJson<{
      source: string;
      trunkHealth: string;
      episodes: unknown[];
    }>(client, 'ci_guardian_status', { repository: REPO });

    expect(status.source).toBe('github');
    expect(status.episodes).toEqual([]);
    expect(status.trunkHealth).toBe('green');

    expect(recordedRunsQueries).toHaveLength(1);
    expect(recordedRunsQueries[0]?.get('branch')).toBe('main');
    expect(recordedRunsQueries[0]?.get('event')).toBe('push');
    expect(recordedRunsQueries[0]?.get('status')).toBe('completed');
    expect(recordedRunsQueries[0]?.get('per_page')).toBe('20');
  });

  it('falls back to latest non-skipped completed push run when ci.yml is absent from the window', async () => {
    workflowRunsPayload = [
      {
        status: 'completed',
        conclusion: 'skipped',
        path: '.github/workflows/docs.yml',
        event: 'push',
      },
      {
        status: 'completed',
        conclusion: 'failure',
        path: '.github/workflows/main-check.yml',
        event: 'push',
      },
    ];

    const brokenStatus = await callToolJson<{ trunkHealth: string }>(
      client,
      'ci_guardian_status',
      { repository: REPO },
    );
    expect(brokenStatus.trunkHealth).toBe('broken');
  });
});
