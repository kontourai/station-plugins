import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

const trustedActor = { user: { login: 'maintainer' }, author_association: 'MEMBER' };

interface MockIssue {
  number: number;
  title: string;
  state: 'open' | 'closed';
  html_url: string;
  body: string;
  labels: Array<{ name: string }>;
}

interface MockComment {
  created_at: string;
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
    recoveryEvidenceIncomplete: true,
    recoveryJobNames: ['unit-tests', 'browser'],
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
  let issueCreationAttempts = 0;
  let jobResponse = 'ok';

  const issues: MockIssue[] = [
    {
      ...trustedActor,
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
      labels: [
        { name: DEFAULT_GITHUB_INCIDENT_LABEL },
        { name: 'ci:red' },
      ],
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

      if (req.method === 'POST' && pathname === `/repos/${REPO}/issues`) {
        issueCreationAttempts++;
        sendJson(res, 403, { message: 'Worker tried to replace an existing tracker' });
        return;
      }
      if (req.method === 'GET' && pathname === `/repos/${REPO}/issues`) {
        const state = searchParams.get('state') ?? 'open';
        const label = searchParams.get('labels');
        const filtered = issues.filter(
          (issue) =>
            (state === 'all' ? true : issue.state === state) &&
            (!label || issue.labels.some((entry) => entry.name === label)),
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
            ...trustedActor,
            created_at: new Date().toISOString(),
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
      if (singleIssueMatch && (req.method === 'GET' || req.method === 'PATCH')) {
        const issueNumber = Number(singleIssueMatch[1]);
        const target = issues.find((i) => i.number === issueNumber);
        if (!target) {
          sendJson(res, 404, { message: 'Not Found' });
          return;
        }
        if (req.method === 'GET') {
          sendJson(res, 200, target);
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

      if (pathname === `/repos/${REPO}/actions/runs/812/attempts/2/jobs`) {
        if (jobResponse === 'unavailable') return sendJson(res, 503, {});
        const job = { id: 991, run_id: 812, run_attempt: 2, head_sha: 'a'.repeat(40),
          name: 'statics', status: 'completed', conclusion: 'skipped' };
        return sendJson(res, 200, { total_count: 3, jobs: [
          job, { ...job, id: 992, run_attempt: 1, conclusion: 'success' },
          { ...job, id: 993, head_sha: 'b'.repeat(40), conclusion: 'success' },
        ] });
      }
      if (pathname === `/repos/${REPO}/commits/main`) {
        sendJson(res, 200, { sha: 'a'.repeat(40) });
        return;
      }
      if (
        req.method === 'GET' &&
        pathname === `/repos/${REPO}/actions/workflows/ci.yml/runs`
      ) {
        sendJson(res, 200, {
          workflow_runs: [
            {
              status: 'completed',
              id: 812, run_attempt: 2,
              head_sha: jobResponse === 'stale' && searchParams.has('head_sha') ? 'b'.repeat(40) : 'a'.repeat(40),
              conclusion: 'success',
              event: 'push',
              head_branch: 'main',
              path: '.github/workflows/ci.yml',
            },
          ],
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
        { repository: 'another/repo', prNumber: 401, buildTurns: 100, postOpenTurns: 0 },
        { repository: REPO, prNumber: 401, buildTurns: 4, postOpenTurns: 6 },
        { repository: REPO, prNumber: 410, branch: 'fix/normalize-headers', buildTurns: 4, postOpenTurns: 1 },
      ]),
      'utf8',
    );

    client = new Client({ name: 'ci-guardian-test', version: '1.0.0' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [SERVER_BUNDLE],
        env: {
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

  it('bounds graph evidence to the current main push and attempt and preserves incidents on jobs API failure', async () => {
    const load = () => callToolJson(client, 'ci_guardian_status', { repository: REPO, includeMainRun: true });
    const report = await load();
    expect(report.mainRun).toEqual({
      repository: REPO, id: 812, attempt: 2, sha: 'a'.repeat(40), state: 'success', incomplete: true,
      jobs: [{ id: 991, name: 'statics', state: 'skipped', steps: [] }],
    });
    try {
      jobResponse = 'stale';
      const saved = issues.splice(0);
      try {
        const stale = await load();
        expect(stale.mainRun).toBeUndefined();
        expect(stale.trunkHealth).toBe('unknown');
        expect(stale.dataQuality).toMatchObject({ healthVerifiedByCiYml: false });
      } finally {
        issues.push(...saved);
      }
      jobResponse = 'unavailable';
      const unavailable = await load();
      expect(unavailable.mainRun).toBeUndefined();
      expect(unavailable.notice).toMatch(/job graph/);
      expect(unavailable.episodes).toHaveLength(1);
    } finally {
      jobResponse = 'ok';
    }
  });

  it('checks open trackers before closed history and withholds green on incomplete scans', async () => {
    const rows = Array.from({ length: 31 }, (_, index) => ({
      ...issues[0],
      number: index + 100,
      state: 'closed' as const,
      body: `<!-- plumb:episode/v1 {"episodeKey":"history-${index}"} -->`,
    }));
    // Untrusted rows count against the replay budget, but cannot prove recovery.
    const saved = issues.splice(0);
    issues.push(...rows.map(row => ({ ...row, author_association: 'NONE' })));
    try {
      const report = () => callToolJson<{
        trunkHealth: string;
        episodes: Array<{ issueNumber: number }>;
        dataQuality: { issuesTruncated: boolean; healthVerifiedByCiYml: boolean };
      }>(client, 'ci_guardian_status', { repository: REPO });
      const partial = await report();
      expect(partial.trunkHealth).toBe('unknown');
      expect(partial.dataQuality.issuesTruncated).toBe(true);
      expect(partial.dataQuality.healthVerifiedByCiYml).toBe(false);
      issues.push(...saved);
      const active = await report();
      expect(active.trunkHealth).toBe('broken');
      expect(active.episodes.map(ep => ep.issueNumber)).toEqual([77]);
    } finally {
      issues.splice(0, issues.length, ...saved);
    }
  });

  it('runs the full status -> claim -> conflict refusal -> release lifecycle and refuses unverified closure', async () => {
    const impostor = { ...issues[0], number: 78, author_association: 'NONE', title: 'impostor' };
    issues.unshift(impostor);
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

    issues.shift();
    expect(initial.episodes[0]).toMatchObject({
      issueTitle: issues[0].title,
      incident: { recoveryEvidenceIncomplete: true, recoveryJobNames: ['unit-tests', 'browser'] },
    });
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

      };
    }>(client, 'ci_guardian_claim', {
      repository: REPO,
      episodeKey: incident.episodeKey,
    });
    expect(claimed.acquired).toBe(true);
    expect(claimed.lease.workerId).toBe('station-dev-box');
    expect(claimed.lease.workerKind).toBe('local-station');
    expect(claimed.lease).not.toHaveProperty('leaseToken');

    const beforeClosure = commentsByIssue.get(77)?.length;
    issues[0].state = 'closed';
    const blocked = await callToolJson<{ acquired: boolean; message: string }>(
      client, 'ci_guardian_claim', {
        repository: REPO,
        episodeKey: incident.episodeKey,
        workerId: 'second-worker',
      },
    );
    expect(blocked.acquired).toBe(false);
    expect(issueCreationAttempts).toBe(0);
    expect(blocked.message).toMatch(/reopen/i);
    expect(commentsByIssue.get(77)?.length).toBe(beforeClosure);
    issues[0].state = 'open';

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
    expect(conflict.holder).not.toHaveProperty('leaseToken');
    expect(whileClaimed.episodes[0]).not.toHaveProperty('lease.leaseToken');
    const injected = await callToolJson<{refused:boolean}>(client, 'ci_guardian_release', {
      repository: REPO, episodeKey: incident.episodeKey, outcome: 'fixed',
      summary: '<!-- plumb:outcome/v1 {} -->',
    });
    expect(injected.refused).toBe(true);
    expect(whileClaimed.episodes[0]).toMatchObject({
      state: 'claimed',
      isMine: true,
    });

    const savedPath = join(dataDir,'active-leases.json');
    const saved = readFileSync(savedPath,'utf8');
    const copied = (Object.values(JSON.parse(saved))[0] as {leaseToken:string}).leaseToken;
    writeFileSync(savedPath,'{}');
    const foreign = await callToolJson<{refused:boolean}>(client, 'ci_guardian_release', {
      repository: REPO, episodeKey: incident.episodeKey, leaseToken: copied,
    });
    expect(foreign.refused).toBe(true);
    const otherStatus = await callToolJson<{episodes:{isMine:boolean}[]}>(client, 'ci_guardian_status', {repository:REPO});
    expect(otherStatus.episodes[0].isMine).toBe(false);
    writeFileSync(savedPath,saved);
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

    const noLease = await callToolJson<{ refused: boolean; reason: string }>(client, 'ci_guardian_release', {
      repository: REPO, episodeKey: incident.episodeKey, outcome: 'fixed'
    });
    expect(noLease.reason).toBe('missing-lease-token');
    const count = commentsByIssue.get(77)?.length;
    const stale = await callToolJson<{ refused: boolean }>(client, 'ci_guardian_release', {
      repository: REPO, episodeKey: incident.episodeKey, outcome: 'fixed', leaseToken: 'copied-from-public-marker',
    });
    expect(stale.refused).toBe(true);
    expect(commentsByIssue.get(77)?.length).toBe(count);
    const attempt = await client.callTool({ name:'ci_guardian_release', arguments:{
      repository: REPO, episodeKey: incident.episodeKey, outcome:'verified-green',leaseToken:'unverified',
    }});
    expect(attempt.isError).toBe(true);
    expect(issues[0].state).toBe('open');
    // Manual closure of a proposed fix is not verification.
    issues[0].state = 'closed';
    const manual = await callToolJson<{trunkHealth:string;episodes:unknown[]}>(client,'ci_guardian_status',{repository:REPO});
    expect(manual.trunkHealth).not.toBe('green');
    expect(manual.episodes).toHaveLength(1);
    const actor = {user:{login:'github-actions[bot]', type:'Bot'}, author_association:'NONE'};
    commentsByIssue.get(77)?.push({
      ...actor, id: nextCommentId++, created_at: new Date().toISOString(),
      body: `<!-- plumb:outcome/v1 ${JSON.stringify({episodeKey:incident.episodeKey,kind:'verified-green',summary:'Verified by workflow',recordedAt:new Date().toISOString()})} -->`,
    });
    const finalStatus = await callToolJson<{trunkHealth:string;episodes:unknown[]}>(client,'ci_guardian_status',{repository:REPO});
    expect(finalStatus.trunkHealth).toBe('green');
    expect(finalStatus.episodes).toEqual([]);
  });

  it('computes PR commit churn with merge-main churn, before/after trend, and usage receipt join', async () => {
    const report = await callToolJson<{
      metric: string;
      source: string;
      repository: string;
      prCount: number;
      measuredPrCount: number;
      totalCommits: number;
      buildCommits: number;
      postOpenCommits: number;
      mergeMainCommits: number;
      averageCommitChurnPct: number;
      medianCommitChurnPct: number;
      averageLandingTaxPct: number;
      medianLandingTaxPct: number;
      usageReceiptsJoined: number;
      averageTurnLandingTaxPct: number;
      dataQuality: {
        pullsScanTruncated: boolean;
        prsWithTruncatedCommits: number;
        prsWithMissingCommits: number;
        commitsWithMissingTimestamps: number;
        usageReceiptsStatus: string;
        warnings: string[];
      };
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
        commitChurnPct: number;
        landingTaxPct: number;
        turnLandingTaxPct?: number;
      }>;
    }>(client, 'ci_guardian_landing_tax', { repository: REPO, limit: 10 });

    expect(report.metric).toBe('commit-churn');
    expect(report.source).toBe('github');
    expect(report.prCount).toBe(2);
    expect(report.measuredPrCount).toBe(2);
    expect(report.totalCommits).toBe(8);
    expect(report.buildCommits).toBe(4);
    expect(report.postOpenCommits).toBe(4);
    expect(report.mergeMainCommits).toBe(1);
    expect(report.averageCommitChurnPct).toBe(50);
    expect(report.medianCommitChurnPct).toBe(50);
    expect(report.averageLandingTaxPct).toBe(50);
    expect(report.medianLandingTaxPct).toBe(50);
    expect(report.beforeAfter).toMatchObject({
      earlierAvgPct: 75,
      recentAvgPct: 25,
      deltaPct: -50,
    });
    expect(report.usageReceiptsJoined).toBe(2);
    expect(report.averageTurnLandingTaxPct).toBe(40);
    expect(report.dataQuality).toMatchObject({
      pullsScanTruncated: false,
      prsWithTruncatedCommits: 0,
      prsWithMissingCommits: 0,
      commitsWithMissingTimestamps: 0,
      usageReceiptsStatus: 'complete',
      warnings: [],
    });
    expect(report.pullRequests.find((p) => p.number === 401)).toMatchObject({
      buildCommits: 1,
      postOpenCommits: 3,
      mergeMainCommits: 1,
      commitChurnPct: 75,
      landingTaxPct: 75,
      turnLandingTaxPct: 60,
    });
    expect(report.pullRequests.find((p) => p.number === 410)).toMatchObject({
      buildCommits: 3,
      postOpenCommits: 1,
      mergeMainCommits: 0,
      commitChurnPct: 25,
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

    const mitigated = await callToolJson<{ trunkHealth: string }>(
      client,
      'ci_guardian_status',
    );
    expect(mitigated.trunkHealth).toBe('degraded');

    const attempt = await client.callTool({ name:'ci_guardian_release', arguments:{
      repository:REPO,episodeKey:localIncident.episodeKey,outcome:'verified-green',
    }});
    expect(attempt.isError).toBe(true);
    const after = await callToolJson<{trunkHealth:string;episodes:unknown[]}>(client,'ci_guardian_status');
    expect(after.trunkHealth).toBe('degraded');
    expect(after.episodes).toHaveLength(1);
  });
});

describe('plugins/ci-guardian bundled MCP server (fail-closed health, pagination, and data quality)', () => {
  const REPO = 'kontourai/busy-repo';
  const SECOND_REPO = 'kontourai/second-repo';

  let mockServer: Server;
  let mockOrigin: string;
  let dataDir: string;
  let client: Client;
  let issuesStatus = 200;
  let runsStatusByRepo: Record<string, number> = {};
  let workflowRunsByRepo: Record<
    string,
    Array<{
      status?: string;
      conclusion?: string | null;
      path?: string;
      event?: string;
      head_branch?: string;
      head_sha?: string;
    }>
  > = {};
  const recordedRunsQueries: URLSearchParams[] = [];
  const recordedPullsQueries: URLSearchParams[] = [];
  const recordedCommitQueries: Map<number, URLSearchParams[]> = new Map();

  // 45 closed-without-merging PRs ahead of 7 merged PRs so page 1 (per_page=40)
  // has zero merged PRs and page 2 has 5 unmerged + 7 merged PRs.
  let closedPulls: MockPullRequest[] = [];
  const defaultClosedPulls: MockPullRequest[] = [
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
    closedPulls = defaultClosedPulls;

    mockServer = createServer((req, res) => {
      const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
      const { pathname, searchParams } = parsed;

      const issuesMatch = pathname.match(/^\/repos\/([^/]+\/[^/]+)\/issues$/);
      if (req.method === 'GET' && issuesMatch) {
        if (issuesStatus !== 200) {
          sendJson(res, issuesStatus, { message: 'Service Unavailable' });
          return;
        }
        sendJson(res, 200, []);
        return;
      }

      if (pathname.endsWith('/commits/main')) {
        sendJson(res, 200, { sha: 'a'.repeat(40) });
        return;
      }
      const runsMatch = pathname.match(
        /^\/repos\/([^/]+\/[^/]+)\/actions\/workflows\/ci\.yml\/runs$/,
      );
      if (req.method === 'GET' && runsMatch) {
        const targetRepo = runsMatch[1];
        recordedRunsQueries.push(new URLSearchParams(searchParams));
        const status = runsStatusByRepo[targetRepo] ?? 200;
        if (status !== 200) {
          sendJson(res, status, { message: `HTTP ${status}` });
          return;
        }
        const perPage = Number(searchParams.get('per_page') ?? '20');
        const page = Number(searchParams.get('page') ?? '1');
        const allRuns = workflowRunsByRepo[targetRepo] ?? [];
        const start = (page - 1) * perPage;
        const slice = allRuns.slice(start, start + perPage);
        sendJson(res, 200, { total_count: allRuns.length, workflow_runs: slice });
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
        const hasNext = start + perPage < closedPulls.length;
        if (hasNext) {
          res.setHeader(
            'link',
            `<${mockOrigin}/repos/${REPO}/pulls?page=${page + 1}>; rel="next"`,
          );
        }
        sendJson(res, 200, slice);
        return;
      }

      const prCommitsMatch = pathname.match(
        new RegExp(`^/repos/${REPO}/pulls/(\\d+)/commits$`),
      );
      if (prCommitsMatch && req.method === 'GET') {
        const prNumber = Number(prCommitsMatch[1]);
        const list = recordedCommitQueries.get(prNumber) ?? [];
        list.push(new URLSearchParams(searchParams));
        recordedCommitQueries.set(prNumber, list);

        const perPage = Number(searchParams.get('per_page') ?? '100');
        const page = Number(searchParams.get('page') ?? '1');
        const pr = closedPulls.find((entry) => entry.number === prNumber);
        const allCommits = pr?.commits ?? [];
        const start = (page - 1) * perPage;
        const slice = allCommits.slice(start, start + perPage);
        if (start + perPage < allCommits.length) {
          res.setHeader(
            'link',
            `<${mockOrigin}/repos/${REPO}/pulls/${prNumber}/commits?page=${page + 1}>; rel="next"`,
          );
        }
        sendJson(res, 200, slice);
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
    closedPulls = defaultClosedPulls;
    recordedPullsQueries.length = 0;

    const report = await callToolJson<{
      metric: string;
      source: string;
      prCount: number;
      measuredPrCount: number;
      averageCommitChurnPct: number;
      dataQuality: { pullsScanTruncated: boolean; usageReceiptsStatus: string };
      pullRequests: Array<{ number: number; state: string }>;
    }>(client, 'ci_guardian_landing_tax', {
      repository: REPO,
      limit: 5,
      state: 'closed',
    });

    expect(report.metric).toBe('commit-churn');
    expect(report.source).toBe('github');
    expect(report.prCount).toBe(5);
    expect(report.measuredPrCount).toBe(5);
    expect(report.averageCommitChurnPct).toBe(50);
    expect(report.dataQuality.pullsScanTruncated).toBe(false);
    expect(report.dataQuality.usageReceiptsStatus).toBe('none');
    expect(report.pullRequests.map((pr) => pr.number)).toEqual([
      800, 799, 798, 797, 796,
    ]);
    expect(report.pullRequests.every((pr) => pr.state === 'merged')).toBe(true);
    expect(recordedPullsQueries.map((q) => q.get('page'))).toEqual(['1', '2']);
    expect(recordedPullsQueries[0]?.get('per_page')).toBe('40');
  });

  it('paginates PR commits beyond 100 and surfaces truncated commits, missing commits, and missing timestamps', async () => {
    recordedCommitQueries.clear();
    closedPulls = [
      {
        // 125 commits (100 build + 25 post-open) across 2 pages -> 20% churn
        number: 950,
        title: 'feat: multi-page PR commits',
        html_url: `https://github.com/${REPO}/pull/950`,
        state: 'closed',
        created_at: '2026-12-24T10:00:00.000Z',
        merged_at: '2026-12-24T12:00:00.000Z',
        user: { login: 'alice' },
        head: { ref: 'feat/big-pr' },
        commits: [
          ...Array.from({ length: 100 }, (_, i) => ({
            sha: `b-${i}`,
            parents: [{ sha: 'base' }],
            commit: {
              message: `build ${i}`,
              author: { date: '2026-12-24T09:00:00.000Z' },
              committer: { date: '2026-12-24T09:00:00.000Z' },
            },
          })),
          ...Array.from({ length: 25 }, (_, i) => ({
            sha: `p-${i}`,
            parents: [{ sha: 'b-99' }],
            commit: {
              message: `post ${i}`,
              author: { date: '2026-12-24T11:00:00.000Z' },
              committer: { date: '2026-12-24T11:00:00.000Z' },
            },
          })),
        ],
      },
      {
        // 250 commits hits GitHub's REST cap -> commitsTruncated: true
        number: 951,
        title: 'feat: capped PR commits',
        html_url: `https://github.com/${REPO}/pull/951`,
        state: 'closed',
        created_at: '2026-12-24T10:00:00.000Z',
        merged_at: '2026-12-24T12:00:00.000Z',
        user: { login: 'bob' },
        head: { ref: 'feat/capped-pr' },
        commits: Array.from({ length: 250 }, (_, i) => ({
          sha: `cap-${i}`,
          parents: [{ sha: 'base' }],
          commit: {
            message: `commit ${i}`,
            author: { date: i < 200 ? '2026-12-24T09:00:00.000Z' : '2026-12-24T11:00:00.000Z' },
            committer: { date: i < 200 ? '2026-12-24T09:00:00.000Z' : '2026-12-24T11:00:00.000Z' },
          },
        })),
      },
      {
        // 0 commits -> excluded from averages, commitsMissing: true
        number: 952,
        title: 'chore: missing commit history',
        html_url: `https://github.com/${REPO}/pull/952`,
        state: 'closed',
        created_at: '2026-12-24T10:00:00.000Z',
        merged_at: '2026-12-24T12:00:00.000Z',
        user: { login: 'carol' },
        head: { ref: 'chore/empty' },
        commits: [],
      },
      {
        // 1 build, 1 post-open, 1 missing timestamp -> 50% of classified, 1 unclassified
        number: 953,
        title: 'fix: missing commit timestamp',
        html_url: `https://github.com/${REPO}/pull/953`,
        state: 'closed',
        created_at: '2026-12-24T10:00:00.000Z',
        merged_at: '2026-12-24T12:00:00.000Z',
        user: { login: 'dave' },
        head: { ref: 'fix/no-date' },
        commits: [
          {
            sha: 'nd-1',
            parents: [{ sha: 'base' }],
            commit: {
              message: 'build',
              author: { date: '2026-12-24T09:00:00.000Z' },
              committer: { date: '2026-12-24T09:00:00.000Z' },
            },
          },
          {
            sha: 'nd-2',
            parents: [{ sha: 'nd-1' }],
            commit: {
              message: 'post',
              author: { date: '2026-12-24T11:00:00.000Z' },
              committer: { date: '2026-12-24T11:00:00.000Z' },
            },
          },
          {
            sha: 'nd-3',
            parents: [{ sha: 'nd-2' }],
            commit: {
              message: 'missing timestamp',
              author: { date: '' },
              committer: { date: '' },
            },
          },
        ],
      },
    ];

    const report = await callToolJson<{
      prCount: number;
      measuredPrCount: number;
      averageCommitChurnPct: number;
      dataQuality: {
        prsWithTruncatedCommits: number;
        prsWithMissingCommits: number;
        commitsWithMissingTimestamps: number;
        warnings: string[];
      };
      notice?: string;
      pullRequests: Array<{
        number: number;
        totalCommits: number;
        buildCommits: number;
        postOpenCommits: number;
        unclassifiedCommits: number;
        commitChurnPct: number | null;
        commitsTruncated: boolean;
        commitsMissing: boolean;
      }>;
    }>(client, 'ci_guardian_landing_tax', {
      repository: REPO,
      limit: 10,
      state: 'closed',
    });

    expect(recordedCommitQueries.get(950)?.map((q) => q.get('page'))).toEqual([
      '1',
      '2',
    ]);
    expect(recordedCommitQueries.get(951)?.map((q) => q.get('page'))).toEqual([
      '1',
      '2',
      '3',
    ]);
    expect(report.prCount).toBe(4);
    expect(report.measuredPrCount).toBe(3);
    // Average of [20, 20, 50] = 30 (PR #952 with 0 commits excluded!)
    expect(report.averageCommitChurnPct).toBe(30);
    expect(report.dataQuality).toMatchObject({
      prsWithTruncatedCommits: 1,
      prsWithMissingCommits: 1,
      commitsWithMissingTimestamps: 1,
    });
    expect(report.dataQuality.warnings.length).toBeGreaterThanOrEqual(3);
    expect(report.notice).toContain('pagination cap');
    expect(report.pullRequests.find((p) => p.number === 950)).toMatchObject({
      totalCommits: 125,
      buildCommits: 100,
      postOpenCommits: 25,
      commitChurnPct: 20,
      commitsTruncated: false,
    });
    expect(report.pullRequests.find((p) => p.number === 951)).toMatchObject({
      totalCommits: 250,
      commitsTruncated: true,
    });
    expect(report.pullRequests.find((p) => p.number === 952)).toMatchObject({
      totalCommits: 0,
      commitChurnPct: null,
      commitsMissing: true,
    });
    expect(report.pullRequests.find((p) => p.number === 953)).toMatchObject({
      buildCommits: 1,
      postOpenCommits: 1,
      unclassifiedCommits: 1,
      commitChurnPct: 50,
    });
  });

  it('exposes pullsScanTruncated when closed PR pagination hits the page cap before fulfilling limit', async () => {
    // 250 closed-unmerged PRs (5 pages * 40 = 200 scanned, still more left!)
    closedPulls = Array.from({ length: 250 }, (_, idx) => ({
      number: 2000 - idx,
      title: `chore: unmerged #${2000 - idx}`,
      html_url: `https://github.com/${REPO}/pull/${2000 - idx}`,
      state: 'closed',
      created_at: '2026-12-25T10:00:00.000Z',
      merged_at: null,
      user: { login: 'bot' },
      head: { ref: `unmerged-${idx}` },
      commits: [],
    }));

    const report = await callToolJson<{
      prCount: number;
      averageCommitChurnPct: number | null;
      dataQuality: { pullsScanTruncated: boolean; warnings: string[] };
    }>(client, 'ci_guardian_landing_tax', {
      repository: REPO,
      limit: 5,
      state: 'closed',
    });

    expect(report.prCount).toBe(0);
    expect(report.averageCommitChurnPct).toBeNull();
    expect(report.dataQuality.pullsScanTruncated).toBe(true);
    expect(report.dataQuality.warnings[0]).toContain('pagination cap');
  });

  it('proves green only from canonical main push .github/workflows/ci.yml and never fails open on API errors, no evidence, or unrelated checks', async () => {
    issuesStatus = 200;
    runsStatusByRepo = {};
    recordedRunsQueries.length = 0;

    // 1. Canonical main push ci.yml success -> green
    workflowRunsByRepo = {
      [REPO]: [
        {
          status: 'completed',
          conclusion: 'skipped',
          path: '.github/workflows/ci.yml',
          event: 'push',
          head_branch: 'main',
        },
        {
          status: 'completed',
          conclusion: 'success',
          head_sha: 'a'.repeat(40),
          path: '.github/workflows/ci.yml',
          event: 'push',
          head_branch: 'main',
        },
      ],
    };
    const greenStatus = await callToolJson<{
      trunkHealth: string;
      dataQuality: { healthVerifiedByCiYml: boolean };
    }>(client, 'ci_guardian_status', { repository: REPO });
    expect(greenStatus.trunkHealth).toBe('green');
    expect(greenStatus.dataQuality.healthVerifiedByCiYml).toBe(true);
    expect(recordedRunsQueries[0]?.get('branch')).toBe('main');
    expect(recordedRunsQueries[0]?.get('event')).toBe('push');
    expect(recordedRunsQueries[0]?.get('status')).toBe('completed');

    workflowRunsByRepo[REPO][1].head_sha = 'b'.repeat(40);
    const stale = await callToolJson<{ trunkHealth: string }>(client, 'ci_guardian_status', { repository: REPO });
    expect(stale.trunkHealth).toBe('unknown');

    // 2. Actions API HTTP 500 -> unavailable (never green)
    runsStatusByRepo = { [REPO]: 500 };
    const api500 = await callToolJson<{
      trunkHealth: string;
      notice?: string;
      dataQuality: { healthVerifiedByCiYml: boolean };
    }>(client, 'ci_guardian_status', { repository: REPO });
    expect(api500.trunkHealth).toBe('unavailable');
    expect(api500.dataQuality.healthVerifiedByCiYml).toBe(false);
    expect(api500.notice).toContain('HTTP 500');

    // 3. Actions API HTTP 403 -> unavailable (never green)
    runsStatusByRepo = { [REPO]: 403 };
    const api403 = await callToolJson<{ trunkHealth: string }>(
      client,
      'ci_guardian_status',
      { repository: REPO },
    );
    expect(api403.trunkHealth).toBe('unavailable');

    // 4. Actions API HTTP 404 (missing ci.yml workflow) -> unknown (never green)
    runsStatusByRepo = { [REPO]: 404 };
    const api404 = await callToolJson<{ trunkHealth: string; notice?: string }>(
      client,
      'ci_guardian_status',
      { repository: REPO },
    );
    expect(api404.trunkHealth).toBe('unknown');
    expect(api404.notice).toContain('.github/workflows/ci.yml');

    // 5. Empty workflow_runs (no evidence) -> unknown (never green)
    runsStatusByRepo = { [REPO]: 200 };
    workflowRunsByRepo = { [REPO]: [] };
    const noRuns = await callToolJson<{ trunkHealth: string }>(
      client,
      'ci_guardian_status',
      { repository: REPO },
    );
    expect(noRuns.trunkHealth).toBe('unknown');

    // 6. Only unrelated checks / wrong path / wrong event / wrong branch -> unknown (never green)
    workflowRunsByRepo = {
      [REPO]: [
        {
          status: 'completed',
          conclusion: 'success',
          path: '.github/workflows/pages.yml',
          event: 'push',
          head_branch: 'main',
        },
        {
          status: 'completed',
          conclusion: 'success',
          head_sha: 'a'.repeat(40),
          path: '.github/workflows/ci.yml',
          event: 'pull_request',
          head_branch: 'main',
        },
        {
          status: 'completed',
          conclusion: 'success',
          head_sha: 'a'.repeat(40),
          path: '.github/workflows/ci.yml',
          event: 'push',
          head_branch: 'release',
        },
        {
          status: 'completed',
          conclusion: 'success',
        },
      ],
    };
    const unrelated = await callToolJson<{ trunkHealth: string }>(
      client,
      'ci_guardian_status',
      { repository: REPO },
    );
    expect(unrelated.trunkHealth).toBe('unknown');

    // 7. Canonical ci.yml failure -> broken; cancelled -> degraded
    workflowRunsByRepo = {
      [REPO]: [
        {
          status: 'completed',
          conclusion: 'failure',
          path: '.github/workflows/ci.yml',
          event: 'push',
          head_branch: 'main',
        },
      ],
    };
    const broken = await callToolJson<{ trunkHealth: string }>(
      client,
      'ci_guardian_status',
      { repository: REPO },
    );
    expect(broken.trunkHealth).toBe('broken');

    workflowRunsByRepo = {
      [REPO]: [
        {
          status: 'completed',
          conclusion: 'cancelled',
          path: '.github/workflows/ci.yml',
          event: 'push',
          head_branch: 'main',
        },
      ],
    };
    const degraded = await callToolJson<{ trunkHealth: string }>(
      client,
      'ci_guardian_status',
      { repository: REPO },
    );
    expect(degraded.trunkHealth).toBe('degraded');

    // 8. Multi-repo combine never fails open to green when any repo is unknown or unavailable
    workflowRunsByRepo = {
      [REPO]: [
        {
          status: 'completed',
          conclusion: 'success',
          head_sha: 'a'.repeat(40),
          path: '.github/workflows/ci.yml',
          event: 'push',
          head_branch: 'main',
        },
      ],
      [SECOND_REPO]: [],
    };
    runsStatusByRepo = { [REPO]: 200, [SECOND_REPO]: 200 };
    const mixedUnknown = await callToolJson<{ trunkHealth: string }>(
      client,
      'ci_guardian_status',
      { repositories: [REPO, SECOND_REPO] },
    );
    expect(mixedUnknown.trunkHealth).toBe('unknown');

    runsStatusByRepo = { [REPO]: 200, [SECOND_REPO]: 503 };
    const mixedUnavailable = await callToolJson<{ trunkHealth: string }>(
      client,
      'ci_guardian_status',
      { repositories: [REPO, SECOND_REPO] },
    );
    expect(mixedUnavailable.trunkHealth).toBe('unavailable');

    // 9. Complete GitHub Issues outage -> structured refusal without isError
    issuesStatus = 503;
    const outage = await callToolJson<{
      refused: boolean;
      reason: string;
      message: string;
    }>(client, 'ci_guardian_status', { repository: REPO });
    expect(outage).toMatchObject({
      refused: true,
      reason: 'github-unavailable',
    });
    expect(outage.message).toContain('HTTP 503');
    issuesStatus = 200;
  });
});
