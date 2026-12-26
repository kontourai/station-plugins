/** @vitest-environment jsdom */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AGENT_ID,
  type CiGuardianApi,
  stationApi,
  TOOL_PREFIX,
} from '../src/api.js';
import CiGuardianPane from '../src/index.js';
import { CiGuardianWorkspace } from '../src/CiGuardianWorkspace.js';
import type { GuardianStatusReport, LandingTaxReport } from '../src/types.js';

const sdk = vi.hoisted(() => ({
  launch: vi.fn(),
  send: vi.fn(),
  active: vi.fn(),
  reopen: vi.fn(),
  activate: vi.fn(),
  dock: vi.fn(),
  agents: vi.fn(),
  showToast: vi.fn(),
  callTool: vi.fn(),
}));

vi.mock('@kontourai/station-sdk', () => ({
  usePluginSettingsQuery: () => ({ data: { values: { defaultRepository: 'kontourai/demo-app' } } }),
  useAgents: sdk.agents,
  useAuth: () => ({ user: { alias: 'operator' } }),
  useSDK: () => ({ apiBase: 'isolated' }),
  useLaunchChat: () => sdk.launch,
  useSendMessage: () => sdk.send,
  useOpenConversation: () => sdk.reopen,
  useActiveChatState: sdk.active,
  useNavigation: () => ({ setActiveChat: sdk.activate, setDockState: sdk.dock }),
  useToast: () => ({ showToast: sdk.showToast }),
  callTool: sdk.callTool,
}));

const SAMPLE_STATUS: GuardianStatusReport = {
  source: 'github',
  repositories: ['kontourai/demo-app'],
  trunkHealth: 'broken',
  checkedAt: '2026-12-25T19:00:00.000Z',
  workerId: 'station-dev-box',
  episodes: [
    {
      repository: 'kontourai/demo-app',
      episodeKey: 'ep-main-90421',
      state: 'unclaimed',
      issueNumber: 77,
      issueUrl: 'https://github.com/kontourai/demo-app/issues/77',
      issueTitle: 'CI Incident: Main: Guardian (main)',
      incident: {
        workflowName: 'Main: Guardian',
        branch: 'main',
        headSha: 'abc1234567890abcdef1234567890abcdef12345',
        lastGreenSha: '111222333444555666777888999000aaabbbcccd',
        runId: 90421,
        runUrl: 'https://github.com/kontourai/demo-app/actions/runs/90421',
        recoveryJobNames: ['unit-tests', 'browser'],
        recoveryEvidenceIncomplete: true,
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
      },
      lease: null,
      outcome: null,
      isMine: false,
    },
  ],
};

const SAMPLE_TAX: LandingTaxReport = {
  metric: 'commit-churn',
  source: 'github',
  repository: 'kontourai/demo-app',
  checkedAt: '2026-12-25T19:00:00.000Z',
  prCount: 2,
  measuredPrCount: 2,
  totalCommits: 8,
  buildCommits: 4,
  postOpenCommits: 4,
  mergeMainCommits: 1,
  averageCommitChurnPct: 50,
  medianCommitChurnPct: 50,
  averageLandingTaxPct: 50,
  medianLandingTaxPct: 50,
  usageReceiptsJoined: 2,
  averageTurnLandingTaxPct: 40,
  beforeAfter: {
    earlierAvgPct: 75,
    recentAvgPct: 25,
    deltaPct: -50,
    earlierCount: 1,
    recentCount: 1,
  },
  dataQuality: {
    requestedPrLimit: 10,
    pullsScanTruncated: false,
    prsWithTruncatedCommits: 0,
    prsWithMissingCommits: 0,
    commitsWithMissingTimestamps: 0,
    usageReceiptsStatus: 'complete',
    warnings: [],
  },
  pullRequests: [
    {
      number: 401,
      title: 'feat: add cache layer',
      url: 'https://github.com/kontourai/demo-app/pull/401',
      author: 'alice',
      state: 'merged',
      branch: 'feat/cache-layer',
      createdAt: '2026-12-20T12:00:00.000Z',
      mergedAt: '2026-12-20T16:00:00.000Z',
      totalCommits: 4,
      buildCommits: 1,
      postOpenCommits: 3,
      unclassifiedCommits: 0,
      mergeMainCommits: 1,
      commitChurnPct: 75,
      landingTaxPct: 75,
      commitsTruncated: false,
      commitsMissing: false,
      buildTurns: 4,
      postOpenTurns: 6,
      turnLandingTaxPct: 60,
    },
  ],
};

function createMockApi(overrides: Partial<CiGuardianApi> = {}): CiGuardianApi {
  return {
    status: vi.fn().mockResolvedValue(SAMPLE_STATUS),
    claim: vi.fn().mockResolvedValue({
      acquired: true,
      repository: 'kontourai/demo-app',
      episodeKey: 'ep-main-90421',
      lease: {
        workerId: 'station-dev-box',
        workerKind: 'local-station',
        expiresAt: '2026-12-25T19:30:00.000Z',
      },
    }),
    release: vi.fn().mockResolvedValue({
      released: true,
      outcomeRecorded: true,
      repository: 'kontourai/demo-app',
      episodeKey: 'ep-main-90421',
      message: 'Recorded reverted outcome and released lease for ep-main-90421.',
    }),
    landingTax: vi.fn().mockResolvedValue(SAMPLE_TAX),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  sdk.agents.mockReturnValue([{ slug: AGENT_ID, plugin: AGENT_ID, name: 'CI Guardian' }]);
  sdk.launch.mockResolvedValue('chat-tab');
  sdk.active.mockImplementation(id => id === 'chat-tab' ? { agentSlug: AGENT_ID, conversationId: 'history' } : null);
});

afterEach(() => {
  cleanup();
});

describe('CiGuardianWorkspace pane', () => {
  it('the packaged pane loads the repository selected in Station settings', async () => {
    sdk.callTool.mockResolvedValueOnce(SAMPLE_STATUS);
    render(<CiGuardianPane />);
    expect(await screen.findByText('One incident needs attention')).toBeTruthy();
    expect(sdk.callTool).toHaveBeenCalledWith(AGENT_ID, TOOL_PREFIX + 'ci_guardian_status', { repository: 'kontourai/demo-app', includeResolved: true, includeMainRun: true });
  });

  it('renders broken trunk status, episode details, failed jobs, suspect commits, and PR commit churn table', async () => {
    const api = createMockApi();
    render(<CiGuardianWorkspace api={api} />);

    expect(await screen.findByText('One incident needs attention')).toBeTruthy();
    expect(screen.getByText(/Recovery requires unit-tests, browser/)).toBeTruthy();
    expect(screen.getByText(/Recovery evidence is incomplete/)).toBeTruthy();
    expect(api.landingTax).not.toHaveBeenCalled();
    expect(screen.queryByText(/FAIL src/)).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:/unit-tests.*Failed/}));
    fireEvent.click(screen.getByText('View failure log'));
    expect(screen.getByText(/FAIL src/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Close details'));
    fireEvent.click(screen.getByText('Incident details & repair tools'));
    fireEvent.click(screen.getByText('Pull request metrics'));
    expect(await screen.findByText('PR commit churn')).toBeTruthy();
    expect(screen.getByText('Run vitest')).toBeTruthy();
    expect(
      screen.getByText('feat: tighten route guard (#412)'),
    ).toBeTruthy();
    expect(screen.getByText(/Avg commit churn/)).toBeTruthy();
    expect(screen.getByText('PR commit churn')).toBeTruthy();
    expect(screen.getByText('Commit churn %')).toBeTruthy();
    expect(screen.getByText(/not token usage/)).toBeTruthy();
    expect(screen.getByText('50%')).toBeTruthy();
    expect(screen.getByText('Improved 50 pts')).toBeTruthy();
    expect(screen.getByText('60% (4/6)')).toBeTruthy();
  });

  it('claims a local lease, sends triage and revert prompts to Guardian chat, and releases with outcome', async () => {
    const api = createMockApi();
    render(<CiGuardianWorkspace api={api} />);

    vi.mocked(api.status).mockResolvedValue({
      ...SAMPLE_STATUS, episodes: [{...SAMPLE_STATUS.episodes[0], state: 'claimed', isMine: true }],
    });
    fireEvent.click(await screen.findByText('Incident details & repair tools'));
    const claimBtn = await screen.findByRole('button', {
      name: 'Claim locally',
    });
    fireEvent.click(claimBtn);

    await waitFor(() => {
      expect(api.claim).toHaveBeenCalledWith({
        repository: 'kontourai/demo-app',
        episodeKey: 'ep-main-90421',
        workerKind: 'local-station',
      });
    });
    expect(sdk.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success' }),
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Ask Guardian' }),
    );
    await waitFor(() => expect(sdk.send).toHaveBeenCalledWith(
      'chat-tab', AGENT_ID, undefined, expect.stringContaining('triage-main-failure'),
    ));

    fireEvent.click(screen.getByRole('button', { name: 'Open revert PR' }));
    await waitFor(() => expect(sdk.send).toHaveBeenCalledWith(
      'chat-tab', AGENT_ID, undefined, expect.stringContaining('remediate-trunk'),
    ));

    fireEvent.change(screen.getByLabelText('Release outcome'), {
      target: { value: 'reverted' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Release lease' }));

    await waitFor(() => {
      expect(api.release).toHaveBeenCalledWith({
        repository: 'kontourai/demo-app',
        episodeKey: 'ep-main-90421',
        outcome: 'reverted',
      });
    });
  });

  it('jumps to the exact Guardian chat, then rehydrates its durable conversation without resending', async () => {
    const api = createMockApi();
    const pane = render(<CiGuardianWorkspace api={api} />);
    expect(await screen.findByText('No chat', { exact: false })).toBeTruthy();
    expect(screen.queryByText('Open agent session')).toBeNull();
    fireEvent.click(screen.getByText('Ask Guardian'));
    const jump = await screen.findByText('Open agent session');
    await waitFor(() => expect(jump.hasAttribute('disabled')).toBe(false));
    fireEvent.click(jump);
    expect(sdk.activate).toHaveBeenCalledWith('chat-tab');
    expect(sdk.dock).toHaveBeenCalledWith(true);
    expect(sdk.reopen).not.toHaveBeenCalled();
    pane.unmount();
    sdk.active.mockReturnValue(null);
    sdk.reopen.mockResolvedValueOnce(null).mockResolvedValueOnce('resumed');
    render(<CiGuardianWorkspace api={api} />);
    fireEvent.click(await screen.findByText('Open agent session'));
    await waitFor(() => expect(sdk.showToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
    expect(sdk.activate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Open agent session'));
    await waitFor(() => expect(sdk.activate).toHaveBeenCalledWith('resumed'));
    expect(sdk.reopen).toHaveBeenCalledWith('history', AGENT_ID, 'CI Guardian');
    expect(sdk.launch).toHaveBeenCalledTimes(1);
    expect(sdk.send).toHaveBeenCalledTimes(1);
  });

  it('can focus a running chat but never offers that session for another repository with the same key', async () => {
    let complete!: () => void;
    sdk.send.mockReturnValueOnce(new Promise<void>(resolve => { complete = resolve; }));
    const api = createMockApi();
    render(<CiGuardianWorkspace api={api} />);
    fireEvent.click(await screen.findByText('Ask Guardian'));
    fireEvent.click(await screen.findByText('Open agent session'));
    expect(sdk.activate).toHaveBeenCalledWith('chat-tab');
    expect(sdk.send).toHaveBeenCalledTimes(1);
    complete();
    const repository = 'kontourai/another';
    vi.mocked(api.status).mockResolvedValue({
      ...SAMPLE_STATUS, repositories: [repository],
      episodes: [{ ...SAMPLE_STATUS.episodes[0], repository }],
    });
    fireEvent.change(screen.getByLabelText('GitHub repository'), {target: {value: repository}});
    fireEvent.click(screen.getByLabelText('Refresh'));
    await waitFor(() => expect(screen.queryByText('Open agent session')).toBeNull());
  });

  it('refuses an agent from another plugin and never opens a chat from a worker id', async () => {
    sdk.agents.mockReturnValue([{ slug: AGENT_ID, plugin: 'wrong', name: 'CI Guardian' }]);
    const episode = { ...SAMPLE_STATUS.episodes[0], state: 'claimed', lease: {
      workerId: 'chat-tab', workerKind: 'local-station', expiresAt: '2026-12-25T20:00:00.000Z',
    } };
    render(<CiGuardianWorkspace api={createMockApi({ status: vi.fn().mockResolvedValue({
      ...SAMPLE_STATUS, episodes: [episode],
    }) })} />);
    fireEvent.click(await screen.findByText('Ask Guardian'));
    expect(screen.queryByText('Open agent session')).toBeNull();
    expect(sdk.showToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    expect(sdk.launch).not.toHaveBeenCalled();
    expect(sdk.activate).not.toHaveBeenCalled();
  });

  it('displays the current push separately from resolved history and never labels skipped or missing gates successful', async () => {
    const api = createMockApi({ status: vi.fn().mockResolvedValue({
      ...SAMPLE_STATUS, trunkHealth: 'green',
      mainRun: { id: 900, attempt: 2, repository: 'kontourai/demo-app', sha: 'a'.repeat(40),
        state: 'success', incomplete: true, jobs: [
          { id: 91, name: 'Lint', state: 'success', steps: ['Lint sources · success'] },
          { id: 92, name: 'Build', state: 'skipped', steps: [] },
        ] },
      episodes: [{ ...SAMPLE_STATUS.episodes[0], state: 'resolved',
        incident: { ...SAMPLE_STATUS.episodes[0].incident, recoveryEvidenceIncomplete: false } }],
    }) });
    render(<CiGuardianWorkspace api={api} />);
    expect(await screen.findByText('Main is clear.')).toBeTruthy();
    expect(screen.queryByText('Run vitest')).toBeNull();
    expect(screen.queryByText('Lint sources · success')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:/Lint.*Passed/}));
    expect(screen.getByText('Lint sources · success')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Build.*Skipped/ }));
    expect(screen.getByText('Build · Skipped')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Job inventory/ }));
    expect(screen.getByText(/Some jobs may be missing/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:/unit-tests.*#77/}));
    expect(screen.queryByText('Lint')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /browser.*Required/ }));
    expect(screen.getByText(/Carried forward/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Recovery.*Verified/ }));
    expect(screen.getByText(/Repository confirmed recovery/)).toBeTruthy();
    expect(screen.queryByText('Open revert PR')).toBeNull();
    fireEvent.click(screen.getByText('Latest run'));
    expect(screen.getByText('Lint')).toBeTruthy();
  });

  it('keeps an unresolved failure visible when a passing workflow skipped the required check', async () => {
    const report: GuardianStatusReport = {...SAMPLE_STATUS,
      mainRun:{repository:'kontourai/demo-app',id:1000,attempt:1,sha:'a'.repeat(40),state:'success',incomplete:false,
      jobs:[{id:1,name:'unit-tests',state:'skipped',steps:[]}]},
    };
    render(<CiGuardianWorkspace api={createMockApi({status:vi.fn().mockResolvedValue(report)})}/>);
    expect(await screen.findByText('Recovery still pending')).toBeTruthy();
    expect(screen.getByText(/passed but skipped unit-tests/)).toBeTruthy();
    expect(screen.queryByText('Recovery verified')).toBeNull();
    expect(screen.queryByText('View failure log')).toBeNull();
    fireEvent.click(screen.getByText('Latest run'));
    expect(screen.getByRole('button',{name:/unit-tests.*Skipped/})).toBeTruthy();
    expect(screen.getByText('Recovery still pending')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search incidents'),{target:{value:'nonexistent'}});
    expect(screen.getByText('No incidents match your search.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search incidents'),{target:{value:'abc1234'}});
    fireEvent.click(screen.getByRole('button',{name:/unit-tests.*#77/}));
    expect(screen.getByText('Ask Guardian')).toBeTruthy();
  });

  it('replaces the graph and closes the previous log when switching between incidents', async () => {
    const other = {...SAMPLE_STATUS.episodes[0], episodeKey:'older',issueNumber:76};
    render(<CiGuardianWorkspace api={createMockApi({status:vi.fn().mockResolvedValue({
      ...SAMPLE_STATUS, episodes:[...SAMPLE_STATUS.episodes,other],
    })})}/>);
    fireEvent.click(await screen.findByRole('button',{name:/unit-tests.*Failed/}));
    fireEvent.click(screen.getByText('View failure log'));
    for(const issue of [76,77]) {
      fireEvent.click(screen.getByRole('button',{name:new RegExp('unit-tests.*#'+issue)}));
      expect(screen.getAllByRole('region',{name:'Incident flow'})).toHaveLength(1);
      expect(screen.getByText('Incident #'+issue)).toBeTruthy();
      expect(screen.queryByText(/FAIL src/)).toBeNull();
    }
  });

  it('pages through large job sets, brings failures forward and zooms the gate map', async () => {
    const jobs = Array.from({length: 7}, (_, i) => ({
      id: i + 1, name: 'Shard ' + (i + 1), state: i === 6 ? 'failure' : 'skipped', steps: [],
    }));
    const api = createMockApi({ status: vi.fn().mockResolvedValue({
      ...SAMPLE_STATUS, episodes: [], mainRun: { id: 987, attempt: 1,
        repository: 'kontourai/demo-app', sha: 'f'.repeat(40), state: 'failure', incomplete: false, jobs },
    }) });
    render(<CiGuardianWorkspace api={api} />);
    fireEvent.click(await screen.findByRole('button',{name:/Shard 7.*Failed/}));
    expect(screen.getByText('Shard 7 · Failed')).toBeTruthy();
    expect(screen.getByText('7 checks · 6 skipped')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Next jobs'));
    fireEvent.click(screen.getByRole('button', { name: /Shard 6/ }));
    expect(screen.getByText('Shard 6 · Skipped')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Zoom out'));
    expect(screen.getByLabelText('Reset zoom').textContent).toBe('75%');
  });

  it('shows a warning toast when a competing worker already holds the lease', async () => {
    const api = createMockApi({
      claim: vi.fn().mockResolvedValue({
        refused: true,
        acquired: false,
        reason: 'already-claimed',
        message: 'Episode ep-main-90421 already claimed by gha-runner-99.',
        repository: 'kontourai/demo-app',
        episodeKey: 'ep-main-90421',
      }),
    });
    render(<CiGuardianWorkspace api={api} />);

    fireEvent.click(await screen.findByText('Incident details & repair tools'));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Claim locally' }),
    );

    await waitFor(() => {
      expect(sdk.showToast).toHaveBeenCalledWith({
        message: 'Episode ep-main-90421 already claimed by gha-runner-99.',
        type: 'warning',
      });
    });
  });

  it('renders clear green state, switches to Unavailable on outage without keeping stale green, and recovers on retry', async () => {
    const statusMock = vi
      .fn()
      .mockResolvedValueOnce({
        source: 'github',
        repositories: ['kontourai/demo-app'],
        trunkHealth: 'green',
        checkedAt: '2026-12-25T19:00:00.000Z',
        workerId: 'station-dev-box',
        episodes: [],
      } satisfies GuardianStatusReport)
      .mockRejectedValueOnce(new Error('GitHub API unreachable'))
      .mockResolvedValue({
        source: 'github',
        repositories: ['kontourai/demo-app'],
        trunkHealth: 'green',
        checkedAt: '2026-12-25T19:05:00.000Z',
        workerId: 'station-dev-box',
        episodes: [],
      } satisfies GuardianStatusReport);

    const api = createMockApi({ status: statusMock });
    render(<CiGuardianWorkspace api={api} />);

    expect(await screen.findByText('Main is clear.')).toBeTruthy();
    expect(screen.getByText(/No open incidents/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(
      await screen.findByText(/Couldn't load CI Guardian status/),
    ).toBeTruthy();
    expect(screen.getByText('Main CI status is unavailable.')).toBeTruthy();
    expect(screen.queryByText('Main is clear.')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Main is clear.')).toBeTruthy();
    expect(screen.getByText(/No open incidents/)).toBeTruthy();
  });

  it('never shows Main is clear for unknown/unavailable states and surfaces truncated/missing churn data and errors', async () => {
    const api = createMockApi({
      status: vi.fn().mockResolvedValue({
        source: 'github',
        repositories: ['kontourai/demo-app'],
        trunkHealth: 'unknown',
        checkedAt: '2026-12-25T19:00:00.000Z',
        workerId: 'station-dev-box',
        episodes: [],
        notice: 'Canonical .github/workflows/ci.yml workflow was not found.',
      } satisfies GuardianStatusReport),
      landingTax: vi.fn().mockResolvedValue({
        ...SAMPLE_TAX,
        prCount: 2,
        measuredPrCount: 1,
        averageCommitChurnPct: 75,
        medianCommitChurnPct: 75,
        averageLandingTaxPct: 75,
        medianLandingTaxPct: 75,
        usageReceiptsJoined: 0,
        averageTurnLandingTaxPct: null,
        beforeAfter: null,
        notice: '1 PR(s) hit the GitHub commit pagination cap.',
        dataQuality: {
          requestedPrLimit: 10,
          pullsScanTruncated: false,
          prsWithTruncatedCommits: 1,
          prsWithMissingCommits: 1,
          commitsWithMissingTimestamps: 0,
          usageReceiptsStatus: 'none',
          warnings: ['1 PR(s) hit the GitHub commit pagination cap.'],
        },
        pullRequests: [
          {
            ...SAMPLE_TAX.pullRequests[0],
            commitsTruncated: true,
          },
          {
            number: 402,
            title: 'chore: empty commits',
            url: 'https://github.com/kontourai/demo-app/pull/402',
            author: 'bob',
            state: 'merged',
            branch: 'chore/empty',
            createdAt: '2026-12-21T12:00:00.000Z',
            mergedAt: '2026-12-21T13:00:00.000Z',
            totalCommits: 0,
            buildCommits: 0,
            postOpenCommits: 0,
            unclassifiedCommits: 0,
            mergeMainCommits: 0,
            commitChurnPct: null,
            landingTaxPct: null,
            commitsTruncated: false,
            commitsMissing: true,
          },
        ],
      }),
    });

    render(<CiGuardianWorkspace api={api} />);

    expect(await screen.findByText('Main CI status is unknown.')).toBeTruthy();
    expect(screen.getByText('Main CI status is unknown.')).toBeTruthy();
    expect(screen.queryByText('Main is clear.')).toBeNull();
    fireEvent.click(screen.getByText('Pull request metrics'));
    expect(await screen.findByText('Truncated')).toBeTruthy();
    expect(screen.getByText('— (no commits)')).toBeTruthy();
    expect(
      screen.getByText(/1 PR\(s\) hit the GitHub commit pagination cap/),
    ).toBeTruthy();
    expect(
      screen.getByText(/No Station usage receipts joined/),
    ).toBeTruthy();
  });

  it('surfaces commit churn load errors instead of hiding the section', async () => {
    const api = createMockApi({
      status: vi.fn().mockResolvedValue({
        source: 'github',
        repositories: ['kontourai/demo-app'],
        trunkHealth: 'unavailable',
        checkedAt: '2026-12-25T19:00:00.000Z',
        workerId: 'station-dev-box',
        episodes: [],
        notice: 'GitHub Actions API unavailable (HTTP 503).',
      } satisfies GuardianStatusReport),
      landingTax: vi
        .fn()
        .mockRejectedValue(new Error('GitHub rate limit exceeded')),
    });

    render(<CiGuardianWorkspace api={api} />);

    expect(await screen.findByText('Main CI status is unavailable.')).toBeTruthy();
    fireEvent.click(screen.getByText('Pull request metrics'));
    expect(
      await screen.findByText(
        /Couldn't load PR commit churn metrics: GitHub rate limit exceeded/,
      ),
    ).toBeTruthy();
  });
});

describe('stationApi tool bridge', () => {
  it('prefixes MCP tool names with the hashed server id and rejects strict refusals', async () => {
    sdk.callTool
      .mockResolvedValueOnce(SAMPLE_STATUS)
      .mockResolvedValueOnce({ refused: true, message: 'Bad repo' });

    const api = stationApi();
    const res = await api.status({ repository: 'kontourai/demo-app' });
    expect(res.trunkHealth).toBe('broken');
    expect(sdk.callTool).toHaveBeenCalledWith(
      AGENT_ID,
      `${TOOL_PREFIX}ci_guardian_status`,
      { repository: 'kontourai/demo-app' },
    );

    await expect(api.landingTax({ repository: 'bad' })).rejects.toThrow(
      'Bad repo',
    );
  });
});
