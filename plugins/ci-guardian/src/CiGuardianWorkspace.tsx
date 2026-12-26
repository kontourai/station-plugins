import { useToast } from '@kontourai/station-sdk';
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useRef,
} from 'react';
import type {
  EpisodeStatusView,
  GuardianOutcomeInput,
  GuardianStatusReport,
  LandingTaxReport,
  TrunkHealth,
} from './types.js';
import { IncidentGraph, MainGraph } from './GateGraph.js';
import { useGuardianSession } from './useGuardianSession.js';
import { type CiGuardianApi, stationApi } from './api.js';

const HEALTH_LABEL: Record<TrunkHealth, string> = {
  green: 'Green',
  degraded: 'Degraded',
  broken: 'Broken',
  unknown: 'Unknown',
  unavailable: 'Unavailable',
};

const HEALTH_TONE: Record<TrunkHealth, string> = {
  green: 'positive',
  degraded: 'caution',
  broken: 'negative',
  unknown: 'neutral',
  unavailable: 'caution',
};

function episodeId(episode: EpisodeStatusView) {
  return JSON.stringify([episode.repository, episode.episodeKey]);
}

function leaseBadge(episode: EpisodeStatusView): {
  readonly label: string;
  readonly tone: string;
} {
  if (episode.state === 'resolved') {
    return { label: 'Resolved', tone: 'positive' };
  }
  if (episode.state === 'claimed') {
    if (episode.isMine) return { label: 'Claimed locally', tone: 'active' };
    return {
      label: `Claimed (${episode.lease?.workerKind ?? 'worker'})`,
      tone: 'caution',
    };
  }
  if (episode.state === 'expired') {
    return { label: 'Lease expired', tone: 'caution' };
  }
  return { label: 'Unclaimed', tone: 'negative' };
}

function shortSha(sha: string | null | undefined): string {
  return sha ? sha.slice(0, 7) : 'none';
}

function formatExpiry(iso: string | undefined): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(ms);
}

function buildTriagePrompt(episode: EpisodeStatusView): string {
  const inc = episode.incident;
  const jobs = inc?.failedJobs.map((j) => j.name).join(', ') || 'unknown jobs';
  const suspects =
    inc?.suspectCommits
      .slice(0, 5)
      .map((c) => `${c.sha.slice(0, 7)} ${c.subject}`)
      .join('; ') || 'none listed';
  return [
    `Triage CI Guardian episode ${episode.episodeKey} in ${episode.repository} using the triage-main-failure skill.`,
    inc
      ? `Workflow: ${inc.workflowName} on ${inc.branch} (${shortSha(inc.headSha)}, last green ${shortSha(inc.lastGreenSha)}). Run: ${inc.runUrl}.`
      : 'Inspect ci_guardian_status for the full incident payload.',
    `Failed jobs: ${jobs}. Suspect commits: ${suspects}.`,
    ...(inc?.recoveryJobNames?.length ? [`Recovery requires ${inc.recoveryJobNames.join(', ')}.`] : []),
    ...(inc?.recoveryEvidenceIncomplete ? ['Recovery evidence is incomplete. Request operator review.'] : []),
    'Classify flake vs deterministic regression and recommend express fix-forward or clean revert.',
  ].join(' ');
}

function buildRevertPrompt(episode: EpisodeStatusView): string {
  const inc = episode.incident;
  const topSuspect = inc?.suspectCommits[0];
  const target = topSuspect
    ? `${topSuspect.sha.slice(0, 7)} ("${topSuspect.subject}")`
    : `head ${shortSha(inc?.headSha)}`;
  return [
    `Remediate CI Guardian episode ${episode.episodeKey} in ${episode.repository} using the remediate-trunk skill.`,
    `Claim a local-station lease first, verify ${target} caused the failure, and open a clean git revert PR targeting main.`,
    'Never push directly to main or bypass hooks, and call ci_guardian_release with outcome "reverted" once the PR is open.',
  ].join(' ');
}

export function CiGuardianWorkspace({
  api: injected,
  initialRepository = '',
}: {
  readonly api?: CiGuardianApi;
  readonly initialRepository?: string;
}) {
  const api = useMemo(() => injected ?? stationApi(), [injected]);
  const { showToast } = useToast();

  const [repoInput, setRepoInput] = useState(initialRepository);
  const [activeRepo, setActiveRepo] = useState(initialRepository);
  const [status, setStatus] = useState<GuardianStatusReport | null>(null);
  const [landingTax, setLandingTax] = useState<LandingTaxReport | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [releaseOutcome, setReleaseOutcome] = useState<
    '' | GuardianOutcomeInput
  >('');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [landingTaxError, setLandingTaxError] = useState<string | null>(null);

  const latestLoad = useRef(0);
  const loadAll = useCallback(
    async (repository: string) => {
      const id = ++latestLoad.current;
      const targetRepo = repository.trim();
      setLoading(true);
      setError(null);
      setLandingTaxError(null);
      try {
        const nextStatus = await api.status(
          { ...(targetRepo ? { repository: targetRepo } : {}), includeResolved: true, includeMainRun: true },
        );
        if (latestLoad.current !== id) return;
        setStatus(nextStatus);
        const resolvedRepo = targetRepo || nextStatus.repositories[0] || '';
        if (resolvedRepo && !targetRepo) {
          setActiveRepo(resolvedRepo);
          setRepoInput(resolvedRepo);
        }
        setSelectedKey((prev) => {
          if (
            prev &&
            nextStatus.episodes.some((ep) => episodeId(ep) === prev)
          ) {
            return prev;
          }
          const first = nextStatus.episodes.find(ep => ep.state !== 'resolved') ?? nextStatus.episodes[0];
          return first ? episodeId(first) : null;
        });

        if (resolvedRepo) {
          try {
            const tax = await api.landingTax({
              repository: resolvedRepo,
              limit: 10,
            });
            if (latestLoad.current === id) setLandingTax(tax);
          } catch (taxErr) {
            if (latestLoad.current !== id) return;
            setLandingTax(null);
            setLandingTaxError((taxErr as Error).message);
          }
        } else {
          setLandingTax(null);
        }
      } catch (err) {
        if (latestLoad.current !== id) return;
        setStatus(null);
        setLandingTax(null);
        setError((err as Error).message);
      } finally {
        if (latestLoad.current === id) setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    void loadAll(initialRepository);
    return () => { latestLoad.current++; };
  }, [loadAll, initialRepository]);

  const selected = useMemo(
    () =>
      status?.episodes.find((ep) => episodeId(ep) === selectedKey) ??
      status?.episodes[0] ??
      null,
    [selectedKey, status],
  );

  const session = useGuardianSession(selected);

  function onSubmitRepo(event: FormEvent) {
    event.preventDefault();
    const trimmed = repoInput.trim();
    if (trimmed !== activeRepo) {
      setStatus(null);
      setLandingTax(null);
    }
    setActiveRepo(trimmed);
    void loadAll(trimmed);
  }

  async function handleClaim(episode: EpisodeStatusView) {
    setBusyAction('claim');
    try {
      const result = await api.claim({
        repository: episode.repository,
        episodeKey: episode.episodeKey,
        workerKind: 'local-station',
      });
      if (!result.acquired) {
        showToast({ message: result.message, type: 'warning' });
      } else {
        showToast({
          message: `Claimed lease until ${formatExpiry(result.lease.expiresAt)}.`,
          type: 'success',
        });
      }
      await loadAll(episode.repository);
    } catch (err) {
      showToast({ message: (err as Error).message, type: 'error' });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRelease(episode: EpisodeStatusView) {
    setBusyAction('release');
    try {
      const result = await api.release({
        repository: episode.repository,
        episodeKey: episode.episodeKey,
        ...(releaseOutcome ? { outcome: releaseOutcome } : {}),
      });
      if ('refused' in result && result.refused) {
        showToast({ message: result.message, type: 'warning' });
      } else {
        showToast({ message: result.message, type: 'success' });
        setReleaseOutcome('');
      }
      await loadAll(episode.repository);
    } catch (err) {
      showToast({ message: (err as Error).message, type: 'error' });
    } finally {
      setBusyAction(null);
    }
  }

  useEffect(() => { setReleaseOutcome(''); }, [selectedKey]);

  const health: TrunkHealth = error
    ? 'unavailable'
    : (status?.trunkHealth ?? 'unknown');
  const openCount = status?.episodes.filter(ep => ep.state !== 'resolved').length ?? 0;
  const myLeaseCount = status?.episodes.filter((ep) => ep.state === 'claimed' && ep.isMine).length ?? 0;
  const avgCommitChurnPct =
    landingTax?.averageCommitChurnPct ?? landingTax?.averageLandingTaxPct ?? null;
  const medianCommitChurnPct =
    landingTax?.medianCommitChurnPct ?? landingTax?.medianLandingTaxPct ?? null;

  return (
    <main className="cig" data-testid="ci-guardian-workspace">
      <header className="cig__header">
        <div className="cig__title-group">
          <div className="cig__row">
            <h1>CI Guardian</h1>
            <span className={`cig__badge cig__badge--${HEALTH_TONE[health]}`}>
              Main: {HEALTH_LABEL[health]}
            </span>
          </div>
          <p className="cig__subtitle">
            Trace main checks, investigate failures and verify recovery.
          </p>
        </div>
        <form className="cig__toolbar" onSubmit={onSubmitRepo}>
          <label className="cig__sr-only" htmlFor="cig-repo">
            GitHub repository
          </label>
          <input
            id="cig-repo"
            className="cig__input"
            placeholder="owner/repo"
            value={repoInput}
            onChange={(event) => setRepoInput(event.target.value)}
          />
          <button type="submit" className="cig__btn" disabled={loading}>
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </form>
      </header>

      {error && (
        <div className="cig__error" role="alert">
          <span>Couldn&apos;t load CI Guardian status: {error}</span>
          <button
            type="button"
            className="cig__btn"
            onClick={() => void loadAll(activeRepo)}
          >
            Retry
          </button>
        </div>
      )}

      {status?.notice && <p className="cig__notice">{status.notice}</p>}

      <section className="cig__summary" aria-label="Trunk health summary">
        <div className="cig__stat">
          <span className="cig__stat-label">Trunk status</span>
          <span className="cig__stat-value">{HEALTH_LABEL[health]}</span>
          <span className="cig__stat-note">
            Source:{' '}
            {error
              ? 'Unavailable'
              : status?.source === 'github'
                ? 'GitHub (ci.yml + issues)'
                : 'Local state (offline)'}
          </span>
        </div>
        <div className="cig__stat">
          <span className="cig__stat-label">Open episodes</span>
          <span className="cig__stat-value">{openCount}</span>
          <span className="cig__stat-note">{myLeaseCount} claimed locally</span>
        </div>
        <div className="cig__stat">
          <span className="cig__stat-label">Avg commit churn</span>
          <span className="cig__stat-value">
            {avgCommitChurnPct !== null ? `${avgCommitChurnPct}%` : '—'}
          </span>
          <span className="cig__stat-note">
            {landingTax
              ? avgCommitChurnPct !== null
                ? `Median ${medianCommitChurnPct}% across ${landingTax.measuredPrCount}/${landingTax.prCount} PRs (commits, not tokens)`
                : 'No measurable PR commit data'
              : landingTaxError
                ? 'Commit churn unavailable'
                : 'Load a repository to measure'}
          </span>
        </div>
        <div className="cig__stat">
          <span className="cig__stat-label">Merge-main churn</span>
          <span className="cig__stat-value">
            {landingTax ? landingTax.mergeMainCommits : '—'}
          </span>
          <span className="cig__stat-note">
            {landingTax?.beforeAfter
              ? `Trend: ${landingTax.beforeAfter.deltaPct > 0 ? '+' : ''}${landingTax.beforeAfter.deltaPct} pts (${landingTax.beforeAfter.earlierAvgPct}% -> ${landingTax.beforeAfter.recentAvgPct}%)`
              : 'Merge-main commits across sampled PRs'}
          </span>
        </div>
      </section>

      {status?.mainRun && (
        <section className="cig__panel">
          <MainGraph key={status.mainRun.id + '-' + status.mainRun.attempt} run={status.mainRun} />
          <p className="cig__muted">Job results at {new Date(status.checkedAt).toLocaleString()} · Select a gate for steps. Arrows show evidence flow, not execution order.</p>
        </section>
      )}
      {loading && !status ? (
        <section className="cig__empty" aria-busy="true">
          <strong>Loading main-branch incidents…</strong>
          <span>
            Checking active ci-incident/v1 tracking issues and canonical main
            push ci.yml runs.
          </span>
        </section>
      ) : openCount === 0 && !status?.mainRun ? (
        <section className="cig__empty">
          {health === 'green' ? (
            <>
              <strong>Main is clear.</strong>
              <span>
                Latest canonical main push .github/workflows/ci.yml run passed
                and no open ci-incident/v1 episodes were found
                {activeRepo ? ` for ${activeRepo}` : ''}.
              </span>
            </>
          ) : health === 'broken' ? (
            <>
              <strong>Main CI is failing.</strong>
              <span>
                No open ci-incident/v1 tracking issue was found yet
                {activeRepo ? ` for ${activeRepo}` : ''}, but the latest
                canonical main push .github/workflows/ci.yml run failed.
              </span>
            </>
          ) : health === 'degraded' ? (
            <>
              <strong>Main CI is degraded.</strong>
              <span>
                No open ci-incident/v1 tracking issue was found
                {activeRepo ? ` for ${activeRepo}` : ''}, and the latest
                canonical main push .github/workflows/ci.yml run did not
                succeed.
              </span>
            </>
          ) : health === 'unavailable' ? (
            <>
              <strong>Main CI status is unavailable.</strong>
              <span>
                Canonical main push .github/workflows/ci.yml status could not be
                verified
                {activeRepo ? ` for ${activeRepo}` : ''}.
              </span>
            </>
          ) : (
            <>
              <strong>
                {activeRepo
                  ? 'Main CI status is unknown.'
                  : 'No repository selected.'}
              </strong>
              <span>
                {activeRepo
                  ? `No completed non-skipped canonical main push .github/workflows/ci.yml run was found for ${activeRepo}.`
                  : 'Enter a GitHub repository in owner/repo format to inspect trunk health and episodes.'}
              </span>
            </>
          )}
        </section>
      ) : null}
      {!!status?.episodes.length && (
        <div className="cig__layout">
          <section
            className="cig__panel"
            aria-labelledby="cig-episodes-heading"
          >
            <div className="cig__panel-head">
              <h2 id="cig-episodes-heading">Incidents</h2>
              <span className="cig__muted cig__mono">{status.episodes.length}</span>
            </div>
            <ul className="cig__list">
              {status?.episodes.map((episode) => {
                const badge = leaseBadge(episode);
                return (
                  <li key={episodeId(episode)}>
                    <button
                      type="button"
                      className="cig__episode-btn"
                      aria-pressed={selected === episode}
                      onClick={() => setSelectedKey(episodeId(episode))}
                    >
                      <div className="cig__row">
                        <strong>
                          {episode.incident?.workflowName ??
                            episode.issueTitle ??
                            episode.episodeKey}
                        </strong>
                        <span
                          className={`cig__badge cig__badge--${badge.tone}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                      <span className="cig__mono cig__muted">
                        {episode.repository} ·{' '}
                        {shortSha(episode.incident?.headSha)} {episode.issueNumber ? '· #' + episode.issueNumber : ''}
                      </span>
                      <span className="cig__muted">
                        {episode.incident
                          ? `${episode.incident.failedJobs.length} failed job(s), ${episode.incident.suspectCommits.length} suspect commit(s)`
                          : episode.episodeKey}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          {selected && (
            <section
              className="cig__panel"
              aria-labelledby="cig-detail-heading"
            >
              <div className="cig__panel-head">
                <div>
                  <h2 id="cig-detail-heading">
                    {selected.incident?.workflowName ??
                      selected.issueTitle ??
                      selected.episodeKey}
                  </h2>
                  <p className="cig__mono cig__muted">
                    {selected.episodeKey} · head{' '}
                    {shortSha(selected.incident?.headSha)} · last green{' '}
                    {shortSha(selected.incident?.lastGreenSha)}
                  </p>
                </div>
                <span
                  className={`cig__badge cig__badge--${leaseBadge(selected).tone}`}
                >
                  {leaseBadge(selected).label}
                </span>
              </div>

              <IncidentGraph key={episodeId(selected)} episode={selected} linked={session.linked}>
                {session.linked && (
                  <button type="button" className="cig__btn cig__btn--primary"
                    disabled={!session.canJump} onClick={() => void session.open()}>
                    Open agent session
                  </button>
                )}
              </IncidentGraph>

              {selected.lease && (
                <p className="cig__muted">
                  Held by{' '}
                  <span className="cig__mono">{selected.lease.workerId}</span> (
                  {selected.lease.workerKind}) until{' '}
                  {formatExpiry(selected.lease.expiresAt)}.
                </p>
              )}

              {selected.outcome && (
                <p className="cig__notice">
                  Latest outcome: <strong>{selected.outcome.kind}</strong> —{' '}
                  {selected.outcome.summary}
                </p>
              )}

              <div className="cig__row">
                {selected.incident?.runUrl && (
                  <a
                    className="cig__link"
                    href={selected.incident.runUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    Open failing workflow run #{selected.incident.runId}
                  </a>
                )}
                {selected.issueUrl && (
                  <a
                    className="cig__link"
                    href={selected.issueUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    Tracking issue #{selected.issueNumber}
                  </a>
                )}
              </div>

              {selected.incident?.recoveryEvidenceIncomplete && (
                <p role="alert">Recovery evidence is incomplete. Request operator review.</p>
              )}
              {!!selected.incident?.recoveryJobNames?.length && (
                <p>Recovery requires {selected.incident.recoveryJobNames.join(', ')}.</p>
              )}
              {selected.incident &&
                selected.incident.suspectCommits.length > 0 && (
                  <div>
                    <h3>Suspect commits</h3>
                    <ul className="cig__commits">
                      {selected.incident.suspectCommits.map((commit) => (
                        <li key={commit.sha}>
                          <span className="cig__mono">
                            {shortSha(commit.sha)}
                          </span>
                          <span>{commit.subject}</span>
                          {commit.prNumber && (
                            <span className="cig__badge cig__badge--neutral">
                              PR #{commit.prNumber}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

              <div className="cig__actions">
                <button
                  type="button"
                  className="cig__btn cig__btn--primary"
                  disabled={
                    busyAction !== null ||
                    (selected.state === 'claimed' && !selected.isMine) ||
                    selected.state === 'resolved'
                  }
                  onClick={() => void handleClaim(selected)}
                >
                  {busyAction === 'claim' ? 'Claiming…' : 'Claim locally'}
                </button>
                <button
                  type="button"
                  className="cig__btn"
                  disabled={session.pending}
                  onClick={() => void session.open(buildTriagePrompt(selected))}
                >
                  Ask Guardian to triage
                </button>
                <button
                  type="button"
                  className="cig__btn cig__btn--danger"
                  disabled={session.pending || selected.state === 'resolved'}
                  onClick={() => void session.open(buildRevertPrompt(selected))}
                >
                  Open revert PR
                </button>
                <div className="cig__release-group">
                  <label className="cig__sr-only" htmlFor="cig-outcome">
                    Release outcome
                  </label>
                  <select
                    id="cig-outcome"
                    className="cig__select"
                    value={releaseOutcome}
                    onChange={(event) =>
                      setReleaseOutcome(
                        event.target.value as '' | GuardianOutcomeInput,
                      )
                    }
                  >
                    <option value="">Release only</option>
                    <option value="fixed">Fixed</option>
                    <option value="reverted">Reverted</option>
                    <option value="flake">Flake</option>
                  </select>
                  <button
                    type="button"
                    className="cig__btn"
                    disabled={busyAction !== null || !selected.isMine || selected.state !== 'claimed'}
                    onClick={() => void handleRelease(selected)}
                  >
                    {busyAction === 'release' ? 'Releasing…' : 'Release lease'}
                  </button>
                </div>
              </div>
            </section>
          )}
        </div>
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
                              — ({pr.commitsMissing ? 'no commits' : 'unclassified'})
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
    </main>
  );
}
