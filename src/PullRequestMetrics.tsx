import { useEffect, useState } from 'react';
import type { LandingTaxReport } from './types.js';
import type { CiGuardianApi } from './api.js';

export function PullRequestMetrics({
  api,
  repository,
}: {
  api: CiGuardianApi;
  repository: string;
}) {
  const [landingTax, setLandingTax] = useState<LandingTaxReport | null>(null);
  const [landingTaxError, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void api.landingTax({ repository, limit: 10 }).then(
      (report) => {
        if (current) setLandingTax(report);
      },
      (error) => {
        if (current) setError(String(error?.message || error));
      },
    );
    return () => {
      current = false;
    };
  }, [api, repository]);
  const avgCommitChurnPct =
    landingTax?.averageCommitChurnPct ??
    landingTax?.averageLandingTaxPct ??
    null;
  const medianCommitChurnPct =
    landingTax?.medianCommitChurnPct ?? landingTax?.medianLandingTaxPct ?? null;

  return (
    <>
      {!landingTax && !landingTaxError && (
        <p role="status">Loading pull requests…</p>
      )}
      {landingTaxError && (
        <section className="cig__panel" aria-labelledby="cig-tax-heading">
          <div className="cig__panel-head">
            <h2 id="cig-tax-heading">PR commit churn</h2>
            <span className="cig__badge cig__badge--caution">Unavailable</span>
          </div>
          <p className="cig__notice">
            Couldn&apos;t load PR commit churn metrics: {landingTaxError}
          </p>
        </section>
      )}

      {landingTax && (
        <section className="cig__panel" aria-labelledby="cig-tax-heading">
          <div className="cig__panel-head">
            <div>
              <h2 id="cig-tax-heading">PR commit churn</h2>
              <p>
                Avg commit churn{' '}
                <strong>
                  {avgCommitChurnPct === null ? '—' : avgCommitChurnPct + '%'}
                </strong>{' '}
                · Median{' '}
                {medianCommitChurnPct === null
                  ? '—'
                  : medianCommitChurnPct + '%'}{' '}
                · {landingTax.measuredPrCount}/{landingTax.prCount} PRs measured
              </p>

              <p className="cig__muted">
                Commit churn (post-PR-open commits as % of PR commits, not token
                usage): build commits ({landingTax.buildCommits}) vs
                post-PR-open commits ({landingTax.postOpenCommits},{' '}
                {landingTax.mergeMainCommits} merge-main).
                {landingTax.usageReceiptsJoined > 0 &&
                landingTax.averageTurnLandingTaxPct !== null
                  ? ` Turn churn from Station usage receipts: ${landingTax.averageTurnLandingTaxPct}% (${landingTax.usageReceiptsJoined}/${landingTax.prCount} PRs; agent turns, not tokens).`
                  : ' No Station usage receipts joined (turn metrics unavailable).'}
              </p>
            </div>
            {landingTax.beforeAfter && (
              <span
                className={`cig__badge cig__badge--${landingTax.beforeAfter.deltaPct <= 0 ? 'positive' : 'caution'}`}
              >
                {landingTax.beforeAfter.deltaPct <= 0
                  ? `Improved ${Math.abs(landingTax.beforeAfter.deltaPct)} pts`
                  : `Up ${landingTax.beforeAfter.deltaPct} pts`}
              </span>
            )}
          </div>

          {landingTax.notice && (
            <p className="cig__notice">{landingTax.notice}</p>
          )}

          {landingTax.pullRequests.length === 0 ? (
            <p className="cig__muted">
              No recent pull requests found for {landingTax.repository}.
            </p>
          ) : (
            <div className="cig__table-wrap">
              <table className="cig__table">
                <thead>
                  <tr>
                    <th>PR</th>
                    <th>Author</th>
                    <th>Build</th>
                    <th>Post-open</th>
                    <th>Merge-main</th>
                    <th>Commit churn %</th>
                    {landingTax.usageReceiptsJoined > 0 && <th>Turn churn</th>}
                  </tr>
                </thead>
                <tbody>
                  {landingTax.pullRequests.map((pr) => {
                    const churnPct = pr.commitChurnPct ?? pr.landingTaxPct;
                    return (
                      <tr key={pr.number}>
                        <td>
                          <a
                            className="cig__link"
                            href={pr.url}
                            target="_blank"
                            rel="noreferrer noopener"
                          >
                            #{pr.number}
                          </a>{' '}
                          {pr.title}
                          {pr.commitsTruncated && (
                            <>
                              {' '}
                              <span className="cig__badge cig__badge--caution">
                                Truncated
                              </span>
                            </>
                          )}
                        </td>
                        <td className="cig__mono">{pr.author}</td>
                        <td className="cig__mono">{pr.buildCommits}</td>
                        <td className="cig__mono">{pr.postOpenCommits}</td>
                        <td className="cig__mono">{pr.mergeMainCommits}</td>
                        <td className="cig__mono">
                          {churnPct !== null ? (
                            <>
                              <span className="cig__bar" aria-hidden="true">
                                <span
                                  className="cig__bar-tax"
                                  style={{
                                    width: `${Math.min(100, Math.max(0, churnPct))}%`,
                                  }}
                                />
                              </span>
                              {churnPct}%
                            </>
                          ) : (
                            <span className="cig__muted">
                              — (
                              {pr.commitsMissing
                                ? 'no commits'
                                : 'unclassified'}
                              )
                            </span>
                          )}
                        </td>
                        {landingTax.usageReceiptsJoined > 0 && (
                          <td className="cig__mono">
                            {pr.turnLandingTaxPct !== undefined
                              ? `${pr.turnLandingTaxPct}% (${pr.buildTurns}/${pr.postOpenTurns})`
                              : '—'}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </>
  );
}
