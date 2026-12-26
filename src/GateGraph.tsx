import { useState, type ReactNode } from 'react';
import type { EpisodeStatusView, MainRun } from './types.js';

import { Icon } from './Icon.js';

interface Gate {
  log?: string;
  id: string;
  name: string;
  state: string;
  details: readonly string[];
  url?: string;
}

function tone(state: string) {
  switch (state) {
    case 'failure':
    case 'timed_out':
    case 'expired':
    case 'startup_failure':
      return 'negative';
    case 'success':
    case 'resolved':
    case 'verified':
      return 'positive';
    case 'in_progress':
    case 'claimed':
    case 'push':
    case 'linked':
      return 'active';
    case 'open':
    case 'pending':
    case 'required':
    case 'unclaimed':
    case 'incomplete':
    case 'cancelled':
      return 'caution';
    default:
      return 'neutral';
  }
}

export function MainGraph({ run }: { run: MainRun }) {
  const base = `https://github.com/${run.repository}/actions/runs/${run.id}`;
  const gates: Gate[] = run.jobs.map((job) => ({
    id: String(job.id),
    name: job.name,
    state: job.state,
    details: job.steps,
    url: `${base}/job/${job.id}`,
  }));
  gates.sort(
    (a, b) =>
      Number(tone(b.state) === 'negative') -
      Number(tone(a.state) === 'negative'),
  );
  if (run.incomplete || !gates.length)
    gates.push({
      id: 'missing',
      name: 'Job inventory',
      state: 'incomplete',
      details: ['Some jobs may be missing. Check the workflow attempt.'],
    });
  const skipped = run.jobs.filter((job) => job.state === 'skipped').length;
  return (
    <GateGraph
      title="Main push"
      columns={[
        [
          {
            id: 'source',
            name: 'main',
            state: 'push',
            details: [run.sha],
          },
        ],
        gates,
        [
          {
            id: 'run',
            name: 'Workflow',
            state: run.state,
            details: [
              `Run #${run.id} · attempt ${run.attempt}`,
              'The workflow result can include skipped jobs.',
            ],
            url: `${base}/attempts/${run.attempt}`,
          },
        ],
      ]}
    >
      <span className="cig__muted">
        {run.jobs.length} {run.jobs.length === 1 ? 'check' : 'checks'}
        {skipped ? ' · ' + skipped + ' skipped' : ''}
        {run.incomplete ? ' · partial' : ''}
      </span>
    </GateGraph>
  );
}

export function IncidentGraph({
  episode,
  linked,
  children,
}: {
  episode: EpisodeStatusView;
  linked: boolean;
  children: ReactNode;
}) {
  const { incident, lease, outcome } = episode;
  const jobs: Gate[] = (incident?.failedJobs ?? []).map((job) => ({
    id: 'job-' + job.id,
    name: job.name,
    state: job.conclusion,
    details: job.failedSteps,
    log: job.logTail,
    url: `https://github.com/${episode.repository}/actions/runs/${incident?.runId}/job/${job.id}`,
  }));
  for (const name of new Set(incident?.recoveryJobNames)) {
    if (!jobs.some((job) => job.name === name))
      jobs.push({
        id: 'prior-' + name,
        name,
        state: 'required',
        details: [
          'Carried forward for recovery. No result for this job in the failure packet.',
        ],
      });
  }
  if (!jobs.length)
    jobs.push({
      id: 'missing',
      name: 'Failure data',
      state: 'unknown',
      details: ['No job evidence recorded.'],
    });
  const verified = episode.state === 'resolved';
  const recovery = incident?.recoveryEvidenceIncomplete
    ? 'incomplete'
    : verified
      ? 'verified'
      : 'pending';
  return (
    <GateGraph
      title="Incident flow"
      columns={[
        [
          {
            id: 'source',
            name: incident?.branch ?? 'Source',
            state: 'push',
            details: incident
              ? [
                  `Run #${incident.runId} · ${incident.headSha}`,
                  `Last green: ${incident.lastGreenSha ?? 'unknown'}`,
                ]
              : [],
          },
        ],
        jobs,
        [
          {
            id: 'tracker',
            name: episode.issueNumber
              ? 'Issue #' + episode.issueNumber
              : 'Tracker',
            state: verified ? 'resolved' : 'open',
            details: [
              episode.episodeKey,
              ...(lease
                ? [
                    `${lease.workerKind} · ${lease.workerId} · expires ${lease.expiresAt}`,
                  ]
                : []),
            ],
          },
        ],
        [
          {
            id: 'agent',
            name: 'Guardian',
            state: linked ? 'linked' : 'no session',
            details: [
              linked
                ? 'Linked to a Station chat in this tab.'
                : 'No local chat linked to this incident.',
              ...(outcome
                ? [outcome.kind, outcome.summary]
                : ['No worker outcome recorded.']),
            ],
          },
        ],
        [
          {
            id: 'recovery',
            name: 'Recovery',
            state: recovery,
            details: [
              recovery === 'verified'
                ? 'Repository confirmed recovery for this incident.'
                : 'A worker outcome alone cannot verify recovery.',
              ...(incident?.recoveryJobNames ?? []),
            ],
          },
        ],
      ]}
    >
      {children}
    </GateGraph>
  );
}

function stateLabel(state: string) {
  const labels: Record<string, string> = {
    success: 'Passed',
    failure: 'Failed',
    push: 'Commit',
    in_progress: 'Running',
    required: 'Required',
    'no session': 'No chat',
    linked: 'Chat linked',
    pending: 'Waiting',
  };
  return (
    labels[state] ??
    state[0]?.toUpperCase() + state.slice(1).replaceAll('_', ' ')
  );
}

function symbol(gate: Gate) {
  switch (gate.id) {
    case 'source':
      return 'branch';
    case 'tracker':
      return 'issue';
    case 'agent':
      return 'chat';
    case 'recovery':
      return gate.state === 'verified' ? 'shield' : 'clock';
  }
  switch (tone(gate.state)) {
    case 'negative':
      return 'cross';
    case 'positive':
      return 'check';
    case 'caution':
      return 'warn';
    default:
      return gate.state === 'skipped' ? 'skip' : 'clock';
  }
}

// Only connect the evidence stages. The GitHub response doesn't supply job dependencies.
function GateGraph({
  title,
  columns: all,
  children,
}: {
  title: string;
  columns: Gate[][];
  children?: ReactNode;
}) {
  const [page, setPage] = useState(0);
  const [picked, pick] = useState('');
  const [scale, setScale] = useState(1);
  const jobs = all[1];
  const start = Math.min(page, Math.ceil(jobs.length / 4) - 1) * 4;
  const columns = [all[0], jobs.slice(start, start + 4), ...all.slice(2)];
  const selected = columns.flat().find((g) => g.id === picked);
  const rows = columns[1].length;
  const height = Math.max(rows * 78, 176);
  const x = (i: number) => ((i + 0.5) * 100) / columns.length;
  const y = (i: number, j: number) => ((j + 0.5) * height) / columns[i].length;
  function turnPage(delta: number) {
    pick('');
    setPage(start / 4 + delta);
  }
  return (
    <section className="cig-flow" aria-label={title}>
      <header className="cig__row">
        <div className="cig__row">{children}</div>
        {jobs.length > 4 && (
          <div className="cig-flow__zoom">
            <button
              aria-label="Previous jobs"
              disabled={!start}
              onClick={() => turnPage(-1)}
            >
              <Icon name="left" />
            </button>
            <span>
              {start + 1}–{start + rows} of {jobs.length}
            </span>
            <button
              aria-label="Next jobs"
              disabled={start + rows >= jobs.length}
              onClick={() => turnPage(1)}
            >
              <Icon name="right" />
            </button>
          </div>
        )}
        <div className="cig-flow__zoom">
          <button
            aria-label="Zoom out"
            disabled={scale <= 0.75}
            onClick={() => setScale(scale - 0.25)}
          >
            −
          </button>
          <button aria-label="Reset zoom" onClick={() => setScale(1)}>
            {scale * 100}%
          </button>
          <button
            aria-label="Zoom in"
            disabled={scale >= 1.5}
            onClick={() => setScale(scale + 0.25)}
          >
            +
          </button>
        </div>
      </header>
      <div className="cig-flow__viewport" role="group" aria-label="Gate map">
        <div
          className="cig-flow__map"
          style={{
            height,
            zoom: scale,
            minWidth: scale > 1 ? '100cqi' : undefined,
          }}
        >
          <svg
            className="cig-flow__wires"
            viewBox={'0 0 100 ' + height}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {columns.slice(1).map((next, i) =>
              columns[i].map((from, j) =>
                next.map((to, k) => {
                  const edge = 46 / columns.length;
                  const a = x(i) + (i === 1 ? edge : 0);
                  const b = x(i + 1) - (i === 0 ? edge : 0);
                  const mid = (a + b) / 2;
                  const line = `M${a} ${y(i, j)} C${mid} ${y(i, j)},${mid} ${y(i + 1, k)},${b} ${y(i + 1, k)}`;
                  return (
                    <g
                      key={from.id + ':' + to.id}
                      data-tone={tone(i === 1 ? from.state : to.state)}
                      opacity={
                        !selected || selected === from || selected === to
                          ? 1
                          : 0.32
                      }
                    >
                      <path d={line} vectorEffect="non-scaling-stroke" />
                      <path
                        className="cig-flow__signal"
                        d={line}
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  );
                }),
              ),
            )}
          </svg>
          {columns.map((column, i) => (
            <div key={i} className="cig-flow__stage">
              {column.map((gate) => (
                <button
                  key={gate.id}
                  type="button"
                  className={
                    'cig-flow__gate' + (i === 1 ? ' cig-flow__job' : '')
                  }
                  data-tone={tone(gate.state)}
                  aria-pressed={selected === gate}
                  title={gate.name + ' · ' + stateLabel(gate.state)}
                  onClick={() => pick(selected === gate ? '' : gate.id)}
                >
                  <span className="cig-flow__icon">
                    <Icon name={symbol(gate)} size={i === 1 ? 16 : 22} />
                  </span>
                  <span className="cig-flow__label">
                    <strong>{gate.name}</strong>
                    <span>{stateLabel(gate.state)}</span>
                  </span>
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
      {selected && (
        <div key={selected.id} className="cig-flow__detail" aria-live="polite">
          <div className="cig__row">
            <strong>
              {selected.name} · {stateLabel(selected.state)}
            </strong>
            {selected.url && (
              <a href={selected.url} target="_blank" rel="noopener noreferrer">
                View on GitHub ↗
              </a>
            )}
            <button aria-label="Close details" onClick={() => pick('')}>
              <Icon name="cross" />
            </button>
          </div>
          {selected.details.length ? (
            selected.details.map((line, i) => <p key={i}>{line}</p>)
          ) : (
            <p>No steps recorded.</p>
          )}
          {selected.log && (
            <details>
              <summary>View failure log</summary>
              <pre>{selected.log}</pre>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
