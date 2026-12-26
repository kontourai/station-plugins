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
  readonly recoveryJobNames?: readonly string[];
  readonly recoveryEvidenceIncomplete?: boolean;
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
  | 'flake';

export type TrunkHealth =
  | 'green'
  | 'degraded'
  | 'broken'
  | 'unknown'
  | 'unavailable';

export type GuardianDataSource = 'github' | 'local';

export interface StatusDataQuality {
  readonly issuesTruncated: boolean;
  readonly runsTruncated: boolean;
  readonly healthVerifiedByCiYml: boolean;
  readonly warnings: readonly string[];
}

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

export interface MainRun {
  readonly repository: string;
  readonly sha: string;
  readonly id: number;
  readonly attempt: number;
  readonly state: string;
  readonly jobs: readonly {
    readonly id: number;
    readonly name: string;
    readonly state: string;
    readonly steps: readonly string[];
  }[];
  readonly incomplete: boolean;
}

export interface GuardianStatusReport {
  readonly mainRun?: MainRun;
  readonly source: GuardianDataSource;
  readonly repositories: readonly string[];
  readonly trunkHealth: TrunkHealth;
  readonly checkedAt: string;
  readonly workerId: string;
  readonly episodes: readonly EpisodeStatusView[];
  readonly dataQuality?: StatusDataQuality;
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
  readonly unclassifiedCommits: number;
  readonly mergeMainCommits: number;
  readonly commitChurnPct: number | null;
  readonly landingTaxPct: number | null;
  readonly commitsTruncated: boolean;
  readonly commitsMissing: boolean;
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

export interface CommitChurnDataQuality {
  readonly requestedPrLimit: number;
  readonly pullsScanTruncated: boolean;
  readonly prsWithTruncatedCommits: number;
  readonly prsWithMissingCommits: number;
  readonly commitsWithMissingTimestamps: number;
  readonly usageReceiptsStatus: 'none' | 'partial' | 'complete';
  readonly warnings: readonly string[];
}

export interface LandingTaxReport {
  readonly metric: 'commit-churn';
  readonly source: GuardianDataSource;
  readonly repository: string;
  readonly checkedAt: string;
  readonly prCount: number;
  readonly measuredPrCount: number;
  readonly totalCommits: number;
  readonly buildCommits: number;
  readonly postOpenCommits: number;
  readonly mergeMainCommits: number;
  readonly averageCommitChurnPct: number | null;
  readonly medianCommitChurnPct: number | null;
  readonly averageLandingTaxPct: number | null;
  readonly medianLandingTaxPct: number | null;
  readonly usageReceiptsJoined: number;
  readonly averageTurnLandingTaxPct: number | null;
  readonly beforeAfter: LandingTaxComparison | null;
  readonly pullRequests: readonly LandingTaxPrEntry[];
  readonly dataQuality: CommitChurnDataQuality;
  readonly notice?: string;
}
