import type {
  GuardianDataSource,
  LandingTaxComparison,
  LandingTaxPrEntry,
  LandingTaxReport,
  UsageReceiptRecord,
} from './types.js';

export interface PrCommitSample {
  readonly sha: string;
  readonly message: string;
  readonly committedAt: string;
  readonly parentCount: number;
}

export interface PullRequestSample {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly author: string;
  readonly state: string;
  readonly branch: string;
  readonly createdAt: string;
  readonly mergedAt: string | null;
  readonly commits: readonly PrCommitSample[];
}

const MERGE_MAIN_PATTERN =
  /^Merge (?:branch|remote-tracking branch) ['"]?(?:origin\/)?(?:main|master)['"]?/i;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function isMergeMainCommit(
  message: string,
  parentCount: number,
): boolean {
  const firstLine = message.split(/\r?\n/, 1)[0]?.trim() ?? '';
  return parentCount > 1 || MERGE_MAIN_PATTERN.test(firstLine);
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return round1(sorted[mid] ?? 0);
  return round1(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
}

function findReceipt(
  pr: PullRequestSample,
  receipts: readonly UsageReceiptRecord[],
): UsageReceiptRecord | undefined {
  return (
    receipts.find((r) => r.prNumber === pr.number) ??
    receipts.find((r) => r.branch && r.branch === pr.branch)
  );
}

function computeBeforeAfter(
  entries: readonly LandingTaxPrEntry[],
): LandingTaxComparison | null {
  if (entries.length < 2) return null;
  const chronological = [...entries].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
  );
  const split = Math.floor(chronological.length / 2);
  const earlier = chronological.slice(0, split);
  const recent = chronological.slice(split);
  const earlierAvgPct = round1(
    earlier.reduce((sum, item) => sum + item.landingTaxPct, 0) / earlier.length,
  );
  const recentAvgPct = round1(
    recent.reduce((sum, item) => sum + item.landingTaxPct, 0) / recent.length,
  );
  return {
    earlierAvgPct,
    recentAvgPct,
    deltaPct: round1(recentAvgPct - earlierAvgPct),
    earlierCount: earlier.length,
    recentCount: recent.length,
  };
}

export function computeLandingTaxReport(options: {
  readonly source: GuardianDataSource;
  readonly repository: string;
  readonly pullRequests: readonly PullRequestSample[];
  readonly usageReceipts: readonly UsageReceiptRecord[];
  readonly checkedAt: string;
  readonly notice?: string;
}): LandingTaxReport {
  const entries: LandingTaxPrEntry[] = [];
  let totalCommits = 0;
  let totalBuildCommits = 0;
  let totalPostOpenCommits = 0;
  let totalMergeMainCommits = 0;
  let usageReceiptsJoined = 0;
  const turnTaxValues: number[] = [];

  for (const pr of options.pullRequests) {
    const createdAtMs = Date.parse(pr.createdAt);
    let postOpenCommits = 0;
    let mergeMainCommits = 0;
    for (const commit of pr.commits) {
      const committedMs = Date.parse(commit.committedAt);
      const mergeMain = isMergeMainCommit(commit.message, commit.parentCount);
      if (mergeMain) mergeMainCommits += 1;
      if (
        Number.isFinite(createdAtMs) &&
        Number.isFinite(committedMs) &&
        committedMs > createdAtMs
      ) {
        postOpenCommits += 1;
      }
    }
    const commitCount = pr.commits.length;
    const buildCommits = Math.max(0, commitCount - postOpenCommits);
    const landingTaxPct =
      commitCount > 0 ? round1((postOpenCommits / commitCount) * 100) : 0;

    const receipt = findReceipt(pr, options.usageReceipts);
    let turnFields:
      | {
          buildTurns: number;
          postOpenTurns: number;
          turnLandingTaxPct: number;
        }
      | undefined;
    if (receipt) {
      usageReceiptsJoined += 1;
      const totalTurns = receipt.buildTurns + receipt.postOpenTurns;
      const turnLandingTaxPct =
        totalTurns > 0 ? round1((receipt.postOpenTurns / totalTurns) * 100) : 0;
      turnTaxValues.push(turnLandingTaxPct);
      turnFields = {
        buildTurns: receipt.buildTurns,
        postOpenTurns: receipt.postOpenTurns,
        turnLandingTaxPct,
      };
    }

    totalCommits += commitCount;
    totalBuildCommits += buildCommits;
    totalPostOpenCommits += postOpenCommits;
    totalMergeMainCommits += mergeMainCommits;

    entries.push({
      number: pr.number,
      title: pr.title,
      url: pr.url,
      author: pr.author,
      state: pr.state,
      branch: pr.branch,
      createdAt: pr.createdAt,
      mergedAt: pr.mergedAt,
      totalCommits: commitCount,
      buildCommits,
      postOpenCommits,
      mergeMainCommits,
      landingTaxPct,
      ...(turnFields ?? {}),
    });
  }

  const prTaxes = entries.map((entry) => entry.landingTaxPct);
  const averageLandingTaxPct =
    entries.length > 0
      ? round1(prTaxes.reduce((sum, pct) => sum + pct, 0) / entries.length)
      : 0;
  const averageTurnLandingTaxPct =
    turnTaxValues.length > 0
      ? round1(
          turnTaxValues.reduce((sum, pct) => sum + pct, 0) /
            turnTaxValues.length,
        )
      : null;

  return {
    source: options.source,
    repository: options.repository,
    checkedAt: options.checkedAt,
    prCount: entries.length,
    totalCommits,
    buildCommits: totalBuildCommits,
    postOpenCommits: totalPostOpenCommits,
    mergeMainCommits: totalMergeMainCommits,
    averageLandingTaxPct,
    medianLandingTaxPct: median(prTaxes),
    usageReceiptsJoined,
    averageTurnLandingTaxPct,
    beforeAfter: computeBeforeAfter(entries),
    pullRequests: entries,
    ...(options.notice ? { notice: options.notice } : {}),
  };
}
