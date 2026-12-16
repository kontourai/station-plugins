import {
  deriveBoard,
  type BoardCard,
  type BoardStage,
} from '@kontourai/console-ui';
import { useNavigation, useOperatingStateQuery } from '@kontourai/station-sdk';
import { useMemo, useRef, useState } from 'react';
import './board.css';

const marks: Record<BoardStage, string> = {
  backlog: 'M4 6h16M4 12h12M4 18h8',
  planning: 'M4 20l5-1L21 7l-4-4L5 15zM14 6l4 4',
  'in-flight': 'M5 18l6-6-6-6M13 18l6-6-6-6',
  verify: 'M9 12l2 2 4-4M12 3l8 3v6q0 5-8 9-8-4-8-9V6z',
  done: 'M5 12l5 5L20 6',
};

function Mark({ stage }: { stage: BoardStage }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={marks[stage]} />
    </svg>
  );
}

function needsAttention(card: BoardCard) {
  return Boolean(card.blockedReason || card.gatesBlocked);
}

function TaskCard({ card, project }: { card: BoardCard; project: string }) {
  const navigation = useNavigation();
  const prefix = 'station:repo:' + project + ':';
  const task = card.id.startsWith(prefix) ? card.id.slice(prefix.length) : '';
  const linked = /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(task);
  const title =
    linked && card.title === task ? task.replace(/[-_]+/g, ' ') : card.title;
  const updated = card.updatedAt ? new Date(card.updatedAt) : null;
  const progress = card.percentComplete;
  const hasProgress =
    progress !== undefined && progress >= 0 && progress <= 100;
  return (
    <button
      type="button"
      className="pb-card"
      aria-label={[
        title,
        card.stepLabel,
        card.blockedReason,
        hasProgress ? progress + '% complete' : '',
        card.gatesPassed ? card.gatesPassed + ' passed' : '',
        card.gatesBlocked ? card.gatesBlocked + ' blocked' : '',
        'Open project',
      ]
        .filter(Boolean)
        .join(' · ')}
      onClick={() => {
        if (linked)
          navigation.navigate('/projects/' + encodeURIComponent(project), {
            task,
          });
        else navigation.setProject(project);
      }}
    >
      <strong>{title}</strong>{' '}
      <span className="pb-meta">
        {card.stepLabel && <span className="pb-step">{card.stepLabel}</span>}
        {updated && Number.isFinite(updated.getTime()) && (
          <time dateTime={card.updatedAt} title={updated.toLocaleString()}>
            {updated.toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
            })}
          </time>
        )}
      </span>
      {hasProgress && (
        <span className="pb-progress">
          <progress aria-label="Task progress" max={100} value={progress} />
          {progress}%
        </span>
      )}
      {needsAttention(card) && (
        <span className="pb-alert">
          {card.blockedReason || 'Check required'}
        </span>
      )}
      {(card.gatesPassed > 0 || card.gatesBlocked > 0) && (
        <span className="pb-checks">
          {card.gatesPassed > 0 && <span>{card.gatesPassed} passed</span>}
          {card.gatesBlocked > 0 && <span>{card.gatesBlocked} blocked</span>}
        </span>
      )}
      <span className="pb-link">
        Open project <span aria-hidden="true">→</span>
      </span>
    </button>
  );
}

function ProjectBoard({ project }: { project: string }) {
  const { data, isLoading, isFetching, error, refetch } =
    useOperatingStateQuery(project);
  // Station emits "verification" for this phase. Console UI 0.3 recognizes "verify".
  const board = useMemo(
    () =>
      deriveBoard(
        data && {
          ...data,
          processes: data.processes?.map((process) =>
            process.currentStep === 'verification'
              ? { ...process, currentStep: 'Verify' }
              : process,
          ),
        },
      ),
    [data],
  );
  const [query, setQuery] = useState('');
  const [attention, setAttention] = useState(false);
  const [focus, setFocus] = useState<BoardStage | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const term = query.trim().toLocaleLowerCase();
  const columns = board.columns.map((column) => ({
    ...column,
    cards: column.cards.filter(
      (card) =>
        (!attention || needsAttention(card)) &&
        [
          card.title,
          card.title.replace(/[-_]+/g, ' '),
          card.stepLabel,
          card.blockedReason,
        ].some((value) => value?.toLocaleLowerCase().includes(term)),
    ),
  }));
  const blocked = board.columns.reduce(
    (sum, col) => sum + col.cards.filter(needsAttention).length,
    0,
  );
  const shown = columns.filter((col) =>
    focus ? focus === col.stage : col.cards.length > 0,
  );
  const count = shown.reduce((sum, col) => sum + col.cards.length, 0);
  function reset() {
    setFocus(null);
    setAttention(false);
    setQuery('');
    input.current?.focus();
  }
  if (isLoading) return <p role="status">Loading project tasks…</p>;
  if (error || !data)
    return (
      <div className="pb-message" role="alert">
        <strong>Couldn’t load this project’s tasks</strong>
        <button
          type="button"
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          Retry
        </button>
      </div>
    );
  return (
    <>
      <header className="pb-header">
        <div>
          <h2>Task overview</h2>
          <p role="status">
            {(focus || attention || term) && count + ' of '}
            {board.totalCards} {board.totalCards === 1 ? 'task' : 'tasks'}
          </p>
        </div>
        {board.totalCards > 0 && (
          <div className="pb-tools">
            <input
              ref={input}
              type="search"
              aria-label="Search tasks"
              placeholder="Search tasks…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              type="button"
              aria-pressed={attention}
              onClick={() => {
                setAttention(!attention);
                setFocus(null);
              }}
            >
              Needs attention <b>{blocked}</b>
            </button>
          </div>
        )}
      </header>
      {board.totalCards > 0 && (
        <div className="pb-flow" role="group" aria-label="Filter by stage">
          {columns.map((col) => (
            <button
              type="button"
              data-stage={col.stage}
              key={col.stage}
              aria-pressed={focus === col.stage}
              onClick={() => setFocus(focus === col.stage ? null : col.stage)}
            >
              <Mark stage={col.stage} />
              <span>{col.label}</span> <b>{col.cards.length}</b>
            </button>
          ))}
        </div>
      )}
      {(focus || attention || query) && (
        <button type="button" className="pb-reset" onClick={reset}>
          Clear filters
        </button>
      )}
      {board.totalCards === 0 ? (
        <div className="pb-message">
          <strong>No Builder tasks yet</strong>
          <p>
            Start a Builder run in this project. Its tasks will appear here as
            work begins.
          </p>
        </div>
      ) : count === 0 ? (
        <div className="pb-message">
          <strong>No matching tasks</strong>
          <p>Choose another stage or clear your filters.</p>
        </div>
      ) : (
        <div className="pb-columns" data-overview={!focus}>
          {(focus ? shown : columns).map((col) => (
            <section
              data-stage={col.stage}
              key={col.stage}
              aria-label={col.label}
            >
              <h3>
                <Mark stage={col.stage} />
                {col.label} <b>{col.cards.length}</b>
              </h3>
              {!col.cards.length && <p className="pb-empty">No tasks</p>}
              {col.cards.map((card) => (
                <TaskCard key={card.id} card={card} project={project} />
              ))}
            </section>
          ))}
        </div>
      )}
    </>
  );
}

export default function Board() {
  const { selectedProject } = useNavigation();
  return (
    <div className="pb-board">
      {selectedProject ? (
        <ProjectBoard key={selectedProject} project={selectedProject} />
      ) : (
        <p>Open Project Board in a project to see its tasks.</p>
      )}
    </div>
  );
}

export const components = { 'kontour-project-board': Board };
