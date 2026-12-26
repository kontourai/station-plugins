import type {
  CommitChurnDataQuality,
  GuardianDataSource,
  LandingTaxComparison,
  LandingTaxPrEntry,
  LandingTaxReport,
  UsageReceiptRecord,
} from './types.js';

export interface PrCommitSample {
  readonly sha: string;
  readonly message: string;
  readonly committedAt: string | null;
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
  readonly commitsTruncated?: boolean;
  readonly commits: readonly PrCommitSample[];
}

const MERGE_MAIN_PATTERN =
  /^Merge (?:branch|remote-tracking branch) ['"]?(?:origin\/)?(?:main|master)['"]?(?:\s|$)/i;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function isMergeMainCommit(
  message: string,
  parentCount: number,
): boolean {
  const firstLine = message.split(/\r?\n/, 1)[0]?.trim() ?? '';
  return parentCount > 1 && MERGE_MAIN_PATTERN.test(firstLine);
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return round1(sorted[mid] ?? 0);
  return round1(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
}

function findReceipt(
  pr: PullRequestSample,
  receipts: readonly UsageReceiptRecord[],
): UsageReceiptRecord | undefined {
  const exact = receipts.filter((r) => r.prNumber === pr.number);
  return exact.length === 1 ? exact[0] : undefined;
}

function computeBeforeAfter(
  entries: readonly LandingTaxPrEntry[],
): LandingTaxComparison | null {
  const measured = entries.filter(
    (entry): entry is LandingTaxPrEntry & { readonly commitChurnPct: number } =>
      entry.commitChurnPct !== null,
  );
  if (measured.length < 2) return null;
  const chronological = [...measured].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
  );
  const split = Math.floor(chronological.length / 2);
  const earlier = chronological.slice(0, split);
  const recent = chronological.slice(split);
  const earlierAvgPct = round1(
    earlier.reduce((sum, item) => sum + item.commitChurnPct, 0) /
      earlier.length,
  );
  const recentAvgPct = round1(
    recent.reduce((sum, item) => sum + item.commitChurnPct, 0) / recent.length,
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
  readonly requestedPrLimit?: number;
  readonly pullsScanTruncated?: boolean;
  readonly notice?: string;
}): LandingTaxReport {
  const entries: LandingTaxPrEntry[] = [];
  let totalCommits = 0;
  let totalBuildCommits = 0;
  let totalPostOpenCommits = 0;
  let totalMergeMainCommits = 0;
  let usageReceiptsJoined = 0;
  let prsWithTruncatedCommits = 0;
  let prsWithMissingCommits = 0;
  let commitsWithMissingTimestamps = 0;
  const turnTaxValues: number[] = [];

  for (const pr of options.pullRequests) {
    const createdAtMs = Date.parse(pr.createdAt);
    let buildCommits = 0;
    let postOpenCommits = 0;
    let unclassifiedCommits = 0;
    let mergeMainCommits = 0;
    for (const commit of pr.commits) {
      const mergeMain = isMergeMainCommit(commit.message, commit.parentCount);
      if (mergeMain) mergeMainCommits += 1;

      const committedMs =
        typeof commit.committedAt === 'string'
          ? Date.parse(commit.committedAt)
          : Number.NaN;
      if (Number.isFinite(createdAtMs) && Number.isFinite(committedMs)) {
        if (committedMs > createdAtMs) {
          postOpenCommits += 1;
        } else {
          buildCommits += 1;
        }
      } else {
        unclassifiedCommits += 1;
        commitsWithMissingTimestamps += 1;
      }
    }

    const commitCount = pr.commits.length;
    const commitsMissing = commitCount === 0;
    const commitsTruncated = Boolean(pr.commitsTruncated);
    if (commitsMissing) prsWithMissingCommits += 1;
    if (commitsTruncated) prsWithTruncatedCommits += 1;

    const classifiedCommits = buildCommits + postOpenCommits;
    const commitChurnPct =
      classifiedCommits > 0
        ? round1((postOpenCommits / classifiedCommits) * 100)
        : null;

    const receipt = findReceipt(pr, options.usageReceipts);
    let turnFields:
      | {
          buildTurns: number;
          postOpenTurns: number;
          turnLandingTaxPct: number;
        }
      | undefined;
    if (receipt && receipt.buildTurns + receipt.postOpenTurns > 0) {
      usageReceiptsJoined += 1;
      const totalTurns = receipt.buildTurns + receipt.postOpenTurns;
      const turnLandingTaxPct =
        round1((receipt.postOpenTurns / totalTurns) * 100);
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
      unclassifiedCommits,
      mergeMainCommits,
      commitChurnPct,
      landingTaxPct: commitChurnPct,
      commitsTruncated,
      commitsMissing,
      ...(turnFields ?? {}),
    });
  }

  const measuredChurns = entries
    .map((entry) => entry.commitChurnPct)
    .filter((pct): pct is number => pct !== null);
  const measuredPrCount = measuredChurns.length;
  const averageCommitChurnPct =
    measuredPrCount > 0
      ? round1(
          measuredChurns.reduce((sum, pct) => sum + pct, 0) / measuredPrCount,
        )
      : null;
  const medianCommitChurnPct = median(measuredChurns);
  const averageTurnLandingTaxPct =
    turnTaxValues.length > 0
      ? round1(
          turnTaxValues.reduce((sum, pct) => sum + pct, 0) /
            turnTaxValues.length,
        )
      : null;

  const requestedPrLimit = options.requestedPrLimit ?? entries.length;
  const pullsScanTruncated = Boolean(options.pullsScanTruncated);
  const usageReceiptsStatus: CommitChurnDataQuality['usageReceiptsStatus'] =
    entries.length === 0 || usageReceiptsJoined === 0
      ? 'none'
      : usageReceiptsJoined < entries.length
        ? 'partial'
        : 'complete';

  const warnings: string[] = [];
  if (pullsScanTruncated) {
    warnings.push(
      `PR scan reached the pagination cap after finding ${entries.length} of ${requestedPrLimit} requested PRs; older matching PRs were not scanned.`,
    );
  }
  if (prsWithTruncatedCommits > 0) {
    warnings.push(
      `${prsWithTruncatedCommits} PR(s) hit the GitHub commit pagination cap (up to 250 commits); commit churn for those PRs is partial.`,
    );
  }
  if (prsWithMissingCommits > 0) {
    warnings.push(
      `${prsWithMissingCommits} PR(s) returned no commit history and were excluded from commit churn averages.`,
    );
  }
  if (commitsWithMissingTimestamps > 0) {
    warnings.push(
      `${commitsWithMissingTimestamps} commit(s) lacked valid timestamps and were left unclassified.`,
    );
  }

  const dataQuality: CommitChurnDataQuality = {
    requestedPrLimit,
    pullsScanTruncated,
    prsWithTruncatedCommits,
    prsWithMissingCommits,
    commitsWithMissingTimestamps,
    usageReceiptsStatus,
    warnings,
  };

  const noticeParts = [
    ...(options.notice ? [options.notice] : []),
    ...warnings,
  ];
  const combinedNotice =
    noticeParts.length > 0 ? noticeParts.join(' ') : undefined;

  return {
    metric: 'commit-churn',
    source: options.source,
    repository: options.repository,
    checkedAt: options.checkedAt,
    prCount: entries.length,
    measuredPrCount,
    totalCommits,
    buildCommits: totalBuildCommits,
    postOpenCommits: totalPostOpenCommits,
    mergeMainCommits: totalMergeMainCommits,
    averageCommitChurnPct,
    medianCommitChurnPct,
    averageLandingTaxPct: averageCommitChurnPct,
    medianLandingTaxPct: medianCommitChurnPct,
    usageReceiptsJoined,
    averageTurnLandingTaxPct,
    beforeAfter: computeBeforeAfter(entries),
    pullRequests: entries,
    dataQuality,
    ...(combinedNotice ? { notice: combinedNotice } : {}),
  };
}
