import { useId, useState, type ReactNode } from 'react';
import type { EpisodeStatusView, MainRun } from './types.js';

interface Gate {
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
    case 'verified':
      return 'positive';
    case 'in_progress':
    case 'claimed':
    case 'linked':
      return 'active';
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
            state: run.sha.slice(0, 7),
            details: [run.sha],
          },
        ],
        gates,
        [
          {
            id: 'run',
            name: 'ci.yml',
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
        {run.jobs.length} jobs · {skipped} skipped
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
    details: [...job.failedSteps, ...(job.logTail ? [job.logTail] : [])],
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
            state: incident?.headSha.slice(0, 7) ?? 'unknown',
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
            state: episode.state,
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

// Columns show evidence flowing into a verdict, not an inferred Actions "needs" DAG.
function GateGraph({
  title,
  columns: allColumns,
  children,
}: {
  title: string;
  columns: Gate[][];
  children?: ReactNode;
}) {
  const arrow = useId();
  const [page, setPage] = useState(0);
  const jobs = allColumns[1];
  const pages = Math.ceil(jobs.length / 4);
  const start = Math.min(page, pages - 1) * 4;
  const columns = [
    allColumns[0],
    jobs.slice(start, start + 4),
    ...allColumns.slice(2),
  ];
  const [picked, pick] = useState('');
  const [scale, setScale] = useState(1);
  const selected =
    columns.flat().find((g) => g.id === picked) ??
    columns[1].find((g) => tone(g.state) === 'negative') ??
    columns[1][0];
  const width = columns.length > 3 ? 112 : 154,
    height = 68,
    dx = width + 28,
    dy = height + 12;
  const rows = Math.max(...columns.map((c) => c.length));
  const w = columns.length * dx - 28 + 24,
    h = rows * dy + 12;
  const x = (i: number) => 12 + i * dx;
  const y = (i: number, j: number) =>
    12 + ((rows - columns[i].length) / 2 + j) * dy;
  return (
    <section className="cig-flow" aria-label={title}>
      <header className="cig__row">
        <h3>{title}</h3>
        <div className="cig__row">
          {children}
          {pages > 1 && (
            <div className="cig-flow__zoom">
              <button
                type="button"
                aria-label="Previous jobs"
                disabled={start === 0}
                onClick={() => setPage(start / 4 - 1)}
              >
                ‹
              </button>
              <span>
                {' '}
                Jobs {start + 1}–{start + columns[1].length} of {
                  jobs.length
                }{' '}
              </span>
              <button
                type="button"
                aria-label="Next jobs"
                disabled={start + 4 >= jobs.length}
                onClick={() => setPage(start / 4 + 1)}
              >
                ›
              </button>
            </div>
          )}
          <div className="cig-flow__zoom">
            <button
              type="button"
              aria-label="Zoom out"
              disabled={scale <= 0.75}
              onClick={() => setScale(scale - 0.25)}
            >
              −
            </button>
            <button
              type="button"
              aria-label="Reset zoom"
              onClick={() => setScale(1)}
            >
              {scale * 100}%
            </button>
            <button
              type="button"
              aria-label="Zoom in"
              disabled={scale >= 1.5}
              onClick={() => setScale(scale + 0.25)}
            >
              +
            </button>
          </div>
        </div>
      </header>
      <div
        className="cig-flow__viewport"
        tabIndex={0}
        role="group"
        aria-label="Gate map"
      >
        <div style={{ width: w * scale, height: h * scale, margin: 'auto' }}>
          <div
            style={{
              position: 'relative',
              width: w,
              height: h,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
          >
            <svg width={w} height={h} aria-hidden="true">
              <defs>
                <marker
                  id={arrow}
                  markerWidth="5"
                  markerHeight="6"
                  refX="4"
                  refY="3"
                  orient="auto"
                >
                  <path d="M0 0L5 3L0 6Z" fill="currentColor" />
                </marker>
              </defs>
              {columns.slice(1).map((next, i) =>
                columns[i].map((from, j) =>
                  next.map((to, k) => {
                    const a = x(i) + width,
                      b = x(i + 1) - 3;
                    const start = y(i, j) + height / 2,
                      end = y(i + 1, k) + height / 2;
                    return (
                      <path
                        key={from.id + ':' + to.id}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        opacity={
                          from === selected || to === selected ? 1 : 0.48
                        }
                        d={`M${a} ${start} C${a + 20} ${start},${b - 20} ${end},${b} ${end}`}
                        markerEnd={`url(#${arrow})`}
                      />
                    );
                  }),
                ),
              )}
            </svg>
            {columns.map((column, i) =>
              column.map((gate, j) => (
                <button
                  key={gate.id}
                  type="button"
                  className="cig-flow__gate"
                  style={{ left: x(i), top: y(i, j), width, height }}
                  aria-pressed={gate === selected}
                  title={gate.name}
                  onClick={() => pick(gate.id)}
                >
                  <strong>{gate.name}</strong>
                  <span
                    style={{
                      color: `var(--k-${tone(gate.state)}, var(--k-text-muted))`,
                    }}
                  >
                    ● {gate.state.replaceAll('_', ' ')}
                  </span>
                </button>
              )),
            )}
          </div>
        </div>
      </div>
      <div className="cig-flow__detail" aria-live="polite">
        <div className="cig__row">
          <strong>
            {selected.name} · {selected.state.replaceAll('_', ' ')}
          </strong>
          {selected.url && (
            <a
              className="cig__link"
              href={selected.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              View on GitHub ↗
            </a>
          )}
        </div>
        {selected.details.length ? (
          selected.details.map((line, i) => <p key={i}>{line}</p>)
        ) : (
          <p>No steps recorded.</p>
        )}
      </div>
    </section>
  );
}
