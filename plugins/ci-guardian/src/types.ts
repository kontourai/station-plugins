/**
 * Wire types shared by the Workspace Pane and the bundled MCP server. The
 * plumb shapes are structural subsets so the pane imports no server packages;
 * `server/src/types.ts` checks them against the real \`@kontourai/plumb\` types.
 */
export type IncidentLeaseState = 'unclaimed' | 'claimed' | 'expired' | 'resolved';

export interface CiIncidentView {
  readonly workflowName: string;
  readonly branch: string;
  readonly headSha: string;
  readonly lastGreenSha: string | null;
  readonly runId: number;
  readonly runUrl: string;
  readonly failedJobs: readonly {
    readonly id: number;
    readonly name: string;
    readonly conclusion: string;
    readonly failedSteps: readonly string[];
    readonly logTail?: string;
  }[];
  readonly suspectCommits: readonly {
    readonly sha: string;
    readonly subject: string;
    readonly prNumber?: number;
  }[];
}

export interface IncidentLeaseView {
  readonly workerId: string;
  readonly workerKind: string;
  readonly expiresAt: string;
}

export interface IncidentOutcomeView {
  readonly kind: string;
  readonly summary: string;
}

export type GuardianOutcomeInput =
  | 'fixed'
  | 'reverted'
  | 'flake'
  | 'verified-green';

export type TrunkHealth = 'green' | 'degraded' | 'broken' | 'unknown';

export type GuardianDataSource = 'github' | 'local';

export interface EpisodeStatusView {
  readonly repository: string;
  readonly episodeKey: string;
  readonly state: IncidentLeaseState;
  readonly issueNumber?: number;
  readonly issueUrl?: string;
  readonly issueTitle?: string;
  readonly incident: CiIncidentView | null;
  readonly lease: IncidentLeaseView | null;
  readonly outcome: IncidentOutcomeView | null;
  readonly isMine: boolean;
}

export interface GuardianStatusReport {
  readonly source: GuardianDataSource;
  readonly repositories: readonly string[];
  readonly trunkHealth: TrunkHealth;
  readonly checkedAt: string;
  readonly workerId: string;
  readonly episodes: readonly EpisodeStatusView[];
  readonly notice?: string;
}

export type GuardianClaimResult =
  | {
      readonly acquired: true;
      readonly repository: string;
      readonly episodeKey: string;
      readonly lease: IncidentLeaseView;
    }
  | {
      readonly refused: true;
      readonly acquired: false;
      readonly reason:
        | 'already-claimed'
        | 'conflict'
        | 'already-resolved'
        | 'invalid-input';
      readonly message: string;
      readonly repository: string;
      readonly episodeKey: string;
      readonly holder?: IncidentLeaseView;
    };

export type GuardianReleaseResult =
  | {
      readonly released: boolean;
      readonly outcomeRecorded: boolean;
      readonly repository: string;
      readonly episodeKey: string;
      readonly outcome?: IncidentOutcomeView;
      readonly message: string;
    }
  | {
      readonly refused: true;
      readonly released: false;
      readonly reason: string;
      readonly message: string;
      readonly repository: string;
      readonly episodeKey: string;
    };

export interface UsageReceiptRecord {
  readonly prNumber?: number;
  readonly branch?: string;
  readonly buildTurns: number;
  readonly postOpenTurns: number;
}

export interface LandingTaxPrEntry {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly author: string;
  readonly state: string;
  readonly branch: string;
  readonly createdAt: string;
  readonly mergedAt: string | null;
  readonly totalCommits: number;
  readonly buildCommits: number;
  readonly postOpenCommits: number;
  readonly mergeMainCommits: number;
  readonly landingTaxPct: number;
  readonly buildTurns?: number;
  readonly postOpenTurns?: number;
  readonly turnLandingTaxPct?: number;
}

export interface LandingTaxComparison {
  readonly earlierAvgPct: number;
  readonly recentAvgPct: number;
  readonly deltaPct: number;
  readonly earlierCount: number;
  readonly recentCount: number;
}

export interface LandingTaxReport {
  readonly source: GuardianDataSource;
  readonly repository: string;
  readonly checkedAt: string;
  readonly prCount: number;
  readonly totalCommits: number;
  readonly buildCommits: number;
  readonly postOpenCommits: number;
  readonly mergeMainCommits: number;
  readonly averageLandingTaxPct: number;
  readonly medianLandingTaxPct: number;
  readonly usageReceiptsJoined: number;
  readonly averageTurnLandingTaxPct: number | null;
  readonly beforeAfter: LandingTaxComparison | null;
  readonly pullRequests: readonly LandingTaxPrEntry[];
  readonly notice?: string;
}
