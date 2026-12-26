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
  TrunkHealth,
} from './types.js';
import { Icon } from './Icon.js';
import { PullRequestMetrics } from './PullRequestMetrics.js';
import { IncidentGraph, MainGraph } from './GateGraph.js';
import { useGuardianSession } from './useGuardianSession.js';
import { type CiGuardianApi, stationApi } from './api.js';

const HEALTH_LABEL: Record<TrunkHealth, string> = {
  green: 'Main is clear.',
  degraded: 'Main needs attention.',
  broken: 'Main CI is failing.',
  unknown: 'Main CI status is unknown.',
  unavailable: 'Main CI status is unavailable.',
};

function incidentName(ep: EpisodeStatusView) {
  const jobs = ep.incident?.failedJobs;
  return jobs?.length
    ? jobs[0].name + (jobs.length > 1 ? ' +' + (jobs.length - 1) : '')
    : (ep.incident?.workflowName ?? ep.issueTitle ?? ep.episodeKey);
}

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

function leaseLabel(episode: EpisodeStatusView) {
  if (episode.state === 'claimed')
    return episode.isMine
      ? 'Claimed locally'
      : `Claimed (${episode.lease?.workerKind ?? 'worker'})`;
  return episode.state === 'expired' ? 'Lease expired' : 'Unclaimed';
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
    ...(inc?.recoveryJobNames?.length
      ? [`Recovery requires ${inc.recoveryJobNames.join(', ')}.`]
      : []),
    ...(inc?.recoveryEvidenceIncomplete
      ? ['Recovery evidence is incomplete. Request operator review.']
      : []),
    'Read ci_guardian_status with includeResolved true. Only report recovery if this exact episode is resolved by the repository. A successful workflow may have skipped required checks.',
    episode.state === 'resolved'
      ? 'Summarize the original failure and verified recovery. Do not take any action.'
      : 'Classify flake vs deterministic regression and recommend express fix-forward or clean revert.',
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
  const [metrics, setMetrics] = useState(false);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [releaseOutcome, setReleaseOutcome] = useState<
    '' | GuardianOutcomeInput
  >('');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const latestLoad = useRef(0);
  const loadAll = useCallback(
    async (repository: string) => {
      const id = ++latestLoad.current;
      const targetRepo = repository.trim();
      setLoading(true);
      setError(null);

      try {
        const nextStatus = await api.status({
          ...(targetRepo ? { repository: targetRepo } : {}),
          includeResolved: true,
          includeMainRun: true,
        });
        if (latestLoad.current !== id) return;
        setStatus(nextStatus);
        if (!targetRepo && nextStatus.repositories.length === 1) {
          setActiveRepo(nextStatus.repositories[0]);
          setRepoInput(nextStatus.repositories[0]);
        }
        setSelectedKey((prev) =>
          prev && nextStatus.episodes.some((ep) => episodeId(ep) === prev)
            ? prev
            : null,
        );
      } catch (err) {
        if (latestLoad.current !== id) return;
        setStatus(null);

        setError((err as Error).message);
      } finally {
        if (latestLoad.current === id) setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    void loadAll(initialRepository);
    return () => {
      latestLoad.current++;
    };
  }, [loadAll, initialRepository]);

  const episodes = status?.episodes ?? [];
  const open = episodes.filter((ep) => ep.state !== 'resolved');
  const selected =
    episodes.find((ep) => episodeId(ep) === selectedKey) ??
    (selectedKey === 'main' && status?.mainRun ? null : (open[0] ?? null));
  function choose(key: string | null) {
    setSelectedKey(key);
    panel.current?.scrollIntoView?.({ block: 'nearest' });
  }

  const session = useGuardianSession(selected);

  function onSubmitRepo(event: FormEvent) {
    event.preventDefault();
    const trimmed = repoInput.trim();
    if (trimmed !== activeRepo) {
      setStatus(null);
      setSelectedKey(null);
      setQuery('');
      setExpanded(false);
      setMetrics(false);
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

  useEffect(() => {
    setReleaseOutcome('');
  }, [selected?.episodeKey, selected?.repository]);

  const health: TrunkHealth = error
    ? 'unavailable'
    : (status?.trunkHealth ?? 'unknown');
  const run = status?.mainRun;
  const incident = selected?.incident;
  const past = selected?.state === 'resolved';
  const waiting = open.length > 0 && run?.state === 'success';
  const matching = [
    ...open,
    ...episodes.filter((ep) => ep.state === 'resolved'),
  ].filter((ep) =>
    [
      ep.repository,
      ep.issueTitle,
      ep.episodeKey,
      '#' + ep.issueNumber,
      ep.incident?.headSha,
      ...(ep.incident?.failedJobs.map((job) => job.name) ?? []),
      ...(ep.incident?.suspectCommits.map((c) => c.subject + ' ' + c.sha) ??
        []),
    ]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const limited = !expanded && !query && matching.length > 3;
  const title =
    !status?.repositories.length && !error
      ? 'Choose a repository'
      : waiting
        ? 'Recovery still pending'
        : open.length
          ? open.length === 1
            ? 'One incident needs attention'
            : open.length + ' open incidents'
          : HEALTH_LABEL[health];
  const required = new Set(
    open.flatMap((ep) => [
      ...(ep.incident?.recoveryJobNames ?? []),
      ...(ep.incident?.failedJobs.map((job) => job.name) ?? []),
    ]),
  );
  const skipped = run?.jobs.find(
    (job) => job.state === 'skipped' && required.has(job.name),
  );
  const summary = waiting
    ? skipped
      ? `The workflow passed but skipped ${skipped.name}. Run the missing check to verify recovery.`
      : 'The workflow passed. Guardian still needs to verify the failed checks.'
    : open.length
      ? incidentName(open[0]) +
        ' failed. Review the failure or ask Guardian for help.'
      : health === 'green'
        ? 'The latest run passed. No open incidents.'
        : !activeRepo
          ? 'Enter a GitHub repository to see its checks.'
          : health === 'broken'
            ? 'Select a failed check to inspect its steps.'
            : 'Refresh to check the latest result on main.';
  const currentTone = waiting ? 'caution' : HEALTH_TONE[health];
  return (
    <main className="cig" data-testid="ci-guardian-workspace">
      <div className="cig__body">
        <header className="cig__row">
          <h1>
            <Icon name="shield" size={22} /> CI Guardian
          </h1>
          <form className="cig__toolbar" onSubmit={onSubmitRepo}>
            <input
              aria-label="GitHub repository"
              placeholder="owner/repository"
              value={repoInput}
              onChange={(e) => setRepoInput(e.target.value)}
            />
            <button
              type="submit"
              aria-label="Refresh"
              title="Refresh"
              disabled={loading}
            >
              <Icon name="refresh" />
            </button>
          </form>
        </header>
        {error && (
          <div className="cig__error" role="alert">
            <strong>{title}</strong>
            <p>Couldn&apos;t load CI Guardian status: {error}</p>
            <button
              className="cig__btn"
              onClick={() => void loadAll(activeRepo)}
            >
              Retry
            </button>
          </div>
        )}
        {loading && !status && <p role="status">Checking main…</p>}
        {status && (
          <>
            <section
              ref={panel}
              className="cig__hero"
              data-tone={currentTone}
              aria-label="Main status"
              aria-busy={loading}
            >
              <div className="cig__intro">
                <span className="cig__mark">
                  <Icon
                    size={27}
                    name={
                      currentTone === 'positive'
                        ? 'shield'
                        : currentTone === 'negative'
                          ? 'cross'
                          : waiting
                            ? 'clock'
                            : 'warn'
                    }
                  />
                </span>
                <div>
                  <h2>{title}</h2>
                  <p>{summary}</p>
                </div>
                <small title={new Date(status.checkedAt).toLocaleString()}>
                  {loading
                    ? 'Updating…'
                    : status.source === 'local'
                      ? 'Offline'
                      : 'Checked ' + formatExpiry(status.checkedAt)}
                </small>
              </div>
              {status.notice && status.repositories.length > 0 && (
                <details className="cig__notice">
                  <summary>Check status details</summary>
                  <p>{status.notice}</p>
                </details>
              )}
              {selected ? (
                <>
                  <IncidentGraph
                    key={episodeId(selected)}
                    episode={selected}
                    linked={session.linked}
                  >
                    <strong>
                      {past ? 'Past incident' : 'Incident'}{' '}
                      {selected.issueNumber && '#' + selected.issueNumber}
                    </strong>
                    {run && (
                      <button
                        className="cig__back"
                        onClick={() => choose('main')}
                      >
                        Latest run <Icon name="right" size={14} />
                      </button>
                    )}
                  </IncidentGraph>
                  <div
                    key={'info-' + episodeId(selected)}
                    className="cig__info"
                  >
                    <div className="cig__row">
                      <div>
                        <strong>
                          {past ? (
                            incident?.recoveryEvidenceIncomplete ? (
                              'Review recovery'
                            ) : (
                              'Recovery verified'
                            )
                          ) : incident?.failedJobs[0]?.failedSteps[0] ? (
                            <>
                              Failed step ·{' '}
                              <span>
                                {incident.failedJobs[0].failedSteps[0]}
                              </span>
                            </>
                          ) : (
                            incidentName(selected)
                          )}
                        </strong>
                        {incident?.recoveryEvidenceIncomplete && (
                          <p role="alert">
                            Recovery evidence is incomplete. Request operator
                            review.
                          </p>
                        )}
                        {!!incident?.recoveryJobNames?.length && (
                          <p>
                            {past ? 'Required checks ·' : 'Recovery requires'}{' '}
                            {incident.recoveryJobNames.join(', ')}.
                          </p>
                        )}
                      </div>
                      {session.linked ? (
                        <button
                          className="cig__btn cig__primary"
                          disabled={!session.canJump}
                          onClick={() => void session.open()}
                        >
                          <Icon name="chat" />
                          Open agent session
                        </button>
                      ) : (
                        <button
                          className="cig__btn cig__primary"
                          disabled={session.pending}
                          onClick={() =>
                            void session.open(buildTriagePrompt(selected))
                          }
                        >
                          <Icon name="chat" />
                          {past ? 'Explain incident' : 'Ask Guardian'}
                        </button>
                      )}
                    </div>
                    <details>
                      <summary>
                        {past
                          ? 'Incident details'
                          : 'Incident details & repair tools'}
                      </summary>
                      <div className="cig__stack">
                        <div className="cig__row">
                          {incident?.runUrl && (
                            <a
                              href={incident.runUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Failed run #{incident.runId} ↗
                            </a>
                          )}
                          {selected.issueUrl && (
                            <a
                              href={selected.issueUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Tracking issue #{selected.issueNumber} ↗
                            </a>
                          )}
                        </div>
                        <code>{selected.episodeKey}</code>
                        {incident && (
                          <p>
                            Commit {shortSha(incident.headSha)} · Last passing
                            commit {shortSha(incident.lastGreenSha)}
                          </p>
                        )}
                        {!!incident?.suspectCommits.length && (
                          <div>
                            <strong>Suspect commits</strong>
                            {incident.suspectCommits.map((c) => (
                              <p key={c.sha}>
                                <code>{shortSha(c.sha)}</code>{' '}
                                <span>{c.subject}</span>{' '}
                                {c.prNumber && ' · PR #' + c.prNumber}
                              </p>
                            ))}
                          </div>
                        )}
                        {selected.outcome && (
                          <p>
                            Worker report · {selected.outcome.kind} —{' '}
                            {selected.outcome.summary}
                          </p>
                        )}
                        {!past && (
                          <>
                            <p>
                              {leaseLabel(selected)}{' '}
                              {selected.lease &&
                                ' · ' +
                                  selected.lease.workerId +
                                  ' until ' +
                                  formatExpiry(selected.lease.expiresAt)}
                            </p>
                            <div className="cig__row">
                              <button
                                className="cig__btn"
                                disabled={
                                  !!busyAction ||
                                  (selected.state === 'claimed' &&
                                    !selected.isMine)
                                }
                                onClick={() => void handleClaim(selected)}
                              >
                                {busyAction === 'claim'
                                  ? 'Claiming…'
                                  : 'Claim locally'}
                              </button>
                              {selected.isMine &&
                                selected.state === 'claimed' && (
                                  <>
                                    <select
                                      aria-label="Release outcome"
                                      value={releaseOutcome}
                                      onChange={(e) =>
                                        setReleaseOutcome(
                                          e.target.value as
                                            | ''
                                            | GuardianOutcomeInput,
                                        )
                                      }
                                    >
                                      <option value="">Release only</option>
                                      <option value="fixed">Fixed</option>
                                      <option value="reverted">Reverted</option>
                                      <option value="flake">Flake</option>
                                    </select>
                                    <button
                                      className="cig__btn"
                                      disabled={!!busyAction}
                                      onClick={() =>
                                        void handleRelease(selected)
                                      }
                                    >
                                      {busyAction === 'release'
                                        ? 'Releasing…'
                                        : 'Release lease'}
                                    </button>
                                  </>
                                )}
                              <button
                                className="cig__btn cig__danger"
                                disabled={
                                  session.pending ||
                                  (selected.state === 'claimed' &&
                                    !selected.isMine)
                                }
                                onClick={() =>
                                  void session.open(buildRevertPrompt(selected))
                                }
                              >
                                Open revert PR
                              </button>
                            </div>
                          </>
                        )}
                        {session.linked && (
                          <button
                            className="cig__btn"
                            disabled={session.pending}
                            onClick={() =>
                              void session.open(buildTriagePrompt(selected))
                            }
                          >
                            Start a new chat
                          </button>
                        )}
                      </div>
                    </details>
                  </div>
                </>
              ) : (
                run && (
                  <MainGraph
                    key={run.repository + run.id + '-' + run.attempt}
                    run={run}
                  />
                )
              )}
            </section>
            {!!episodes.length && (
              <section className="cig__history" aria-label="Incidents">
                <div className="cig__row">
                  <h2>
                    Incidents <span>{episodes.length}</span>
                  </h2>
                  <label>
                    <Icon name="search" size={16} />
                    <input
                      type="search"
                      aria-label="Search incidents"
                      placeholder="Search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                </div>
                {(limited ? matching.slice(0, 3) : matching).map((ep) => {
                  const resolved = ep.state === 'resolved';
                  return (
                    <button
                      key={episodeId(ep)}
                      className="cig__episode-btn"
                      data-tone={resolved ? 'positive' : 'negative'}
                      aria-pressed={selected === ep}
                      onClick={() => choose(episodeId(ep))}
                    >
                      <Icon name={resolved ? 'check' : 'issue'} />
                      <strong>{incidentName(ep)}</strong>
                      {status.repositories.length > 1 && (
                        <span>{ep.repository}</span>
                      )}
                      <span>
                        {ep.issueNumber
                          ? '#' + ep.issueNumber
                          : shortSha(ep.incident?.headSha)}
                      </span>
                      <span>{resolved ? 'Resolved' : 'Open'}</span>
                      <Icon name="right" size={15} />
                    </button>
                  );
                })}
                {!matching.length && <p>No incidents match your search.</p>}
                {!query && episodes.length > 3 && (
                  <button
                    className="cig__more"
                    onClick={() => setExpanded(!expanded)}
                  >
                    {expanded
                      ? 'Show fewer'
                      : 'Show all ' + episodes.length + ' incidents'}
                  </button>
                )}
              </section>
            )}
            {activeRepo && (
              <section className="cig__metrics">
                <button
                  aria-expanded={metrics}
                  onClick={() => setMetrics(!metrics)}
                >
                  <Icon name="metrics" />
                  Pull request metrics
                  <Icon name="right" size={16} />
                </button>
                {metrics && (
                  <PullRequestMetrics
                    key={activeRepo + status.checkedAt}
                    api={api}
                    repository={activeRepo}
                  />
                )}
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}
