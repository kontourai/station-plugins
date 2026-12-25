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
  AGENT,
  AGENT_ID,
  type CiGuardianApi,
  stationApi,
  TOOL_PREFIX,
} from '../src/api.js';
import { CiGuardianWorkspace } from '../src/CiGuardianWorkspace.js';
import type { GuardianStatusReport, LandingTaxReport } from '../src/types.js';

const sdk = vi.hoisted(() => ({
  sendToChat: vi.fn(),
  showToast: vi.fn(),
  callTool: vi.fn(),
}));

vi.mock('@kontourai/station-sdk', () => ({
  useSendToChat: (agent: string) => {
    return (prompt: string) => sdk.sendToChat(agent, prompt);
  },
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
  source: 'github',
  repository: 'kontourai/demo-app',
  checkedAt: '2026-12-25T19:00:00.000Z',
  prCount: 2,
  totalCommits: 8,
  buildCommits: 4,
  postOpenCommits: 4,
  mergeMainCommits: 1,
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
      mergeMainCommits: 1,
      landingTaxPct: 75,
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
});

afterEach(() => {
  cleanup();
});

describe('CiGuardianWorkspace pane', () => {
  it('renders broken trunk status, episode details, failed jobs, suspect commits, and Landing Tax table', async () => {
    const api = createMockApi();
    render(<CiGuardianWorkspace api={api} />);

    expect(await screen.findByText('Main: Broken')).toBeTruthy();
    expect(screen.getByText('unit-tests')).toBeTruthy();
    expect(screen.getByText('Run vitest')).toBeTruthy();
    expect(
      screen.getByText('feat: tighten route guard (#412)'),
    ).toBeTruthy();
    expect(screen.getByText('50%')).toBeTruthy();
    expect(screen.getByText('Improved 50 pts')).toBeTruthy();
    expect(screen.getByText('60% (4/6)')).toBeTruthy();
  });

  it('claims a local lease, sends triage and revert prompts to Guardian chat, and releases with outcome', async () => {
    const api = createMockApi();
    render(<CiGuardianWorkspace api={api} />);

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
      screen.getByRole('button', { name: 'Ask Guardian to triage' }),
    );
    expect(sdk.sendToChat).toHaveBeenCalledWith(
      AGENT,
      expect.stringContaining('triage-main-failure'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open revert PR' }));
    expect(sdk.sendToChat).toHaveBeenCalledWith(
      AGENT,
      expect.stringContaining('remediate-trunk'),
    );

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

  it('renders clear green state and actionable error state with retry', async () => {
    const statusMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('GitHub API unreachable'))
      .mockResolvedValue({
        source: 'github',
        repositories: ['kontourai/demo-app'],
        trunkHealth: 'green',
        checkedAt: '2026-12-25T19:00:00.000Z',
        workerId: 'station-dev-box',
        episodes: [],
      } satisfies GuardianStatusReport);

    const api = createMockApi({ status: statusMock });
    render(<CiGuardianWorkspace api={api} />);

    expect(
      await screen.findByText(/Couldn't load CI Guardian status/),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Main is clear.')).toBeTruthy();
    expect(screen.getByText('Main: Green')).toBeTruthy();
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
