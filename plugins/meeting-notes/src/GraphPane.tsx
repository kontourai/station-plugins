/**
 * Recall UI: the wikilink graph pane. Renders the wikilink graph a root's Kit
 * records form (`useKnowledgeGraphQuery(rootId)`, `GET
 * /api/knowledge/roots/:rootId/graph`) and, on node click, a side detail panel
 * (`useKnowledgeRecordQuery`) showing the selected record's
 * title/type/category/body excerpt and its forward links. Clicking a linked
 * node re-selects it, so provenance chains are navigable without leaving this
 * pane.
 *
 * Rendering: the repository has no graph-visualization library and this
 * example does not add one, so this is a minimal, dependency-free SVG renderer
 * with a deterministic radial layout. Nodes are grouped into concentric rings
 * by `KitRecordType` (`RING_ORDER` below) and spaced evenly by angle within
 * their ring. It is not force-directed and does not minimize edge crossings;
 * it favours boring and readable over a graph-viz dependency.
 *
 * Station derives the default graph from the store. Only an explicit source
 * change reads the optional Neo4j projection. Sync is a separate write.
 */
import type {
  KitRecordType,
  KnowledgeStoreRoot,
} from '@kontourai/station-contracts/knowledge-store';
import type { LayoutComponentProps } from '@kontourai/station-sdk';
import {
  KnowledgeRecallBrowser,
  knowledgeRootIncarnationKey,
  useKnowledgeGraphNeo4jQuery,
  useKnowledgeGraphQuery,
  useKnowledgeRecallGraph,
  useKnowledgeRecordQuery,
  useSyncKnowledgeGraphNeo4jMutation,
} from '@kontourai/station-sdk';
import type {
  KnowledgeGraphEdge,
  KnowledgeGraphNode,
} from '@kontourai/station-sdk/client';
import { useCallback, useMemo, useState } from 'react';
import { MeetingQuestions } from './MeetingQuestions';
import { Icon } from './MeetingVisuals';
import { RootPicker } from './RootPicker';
import { Empty, ErrorState, Skeleton } from './state';

/** Deterministic ring order (outermost last) — every `KitRecordType`
 * (`packages/contracts/src/knowledge-store.ts`) gets a fixed ring, so the
 * same root always lays out the same way across renders. */
const RING_ORDER: KitRecordType[] = [
  'raw',
  'compiled',
  'concept',
  'snapshot',
  'person',
];

const VIEWBOX_SIZE = 600;
const CENTER = VIEWBOX_SIZE / 2;
const RING_BASE_RADIUS = 85;
const RING_GAP = 40;
const NODE_RADIUS = 10;

/** Matches `neo4j-graph-routes.ts`'s `NOT_CONFIGURED_ERROR` text verbatim —
 * the honest "no connection registered" reason, distinct from a transient
 * network/server failure. */
const NEO4J_NOT_CONFIGURED_SUBSTRING =
  'Neo4j graph-view connection is not configured';

function isNeo4jNotConfiguredError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.includes(NEO4J_NOT_CONFIGURED_SUBSTRING)
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type GraphView = 'files' | 'neo4j';

interface NodePosition {
  x: number;
  y: number;
}

/** Places every node on a ring keyed by its type, evenly spaced by angle
 * within that ring. Nodes of a type absent from the graph simply skip that
 * ring's radius (rings are not padded out for missing types). */
function layoutNodes(nodes: KnowledgeGraphNode[]): Map<string, NodePosition> {
  const byType = new Map<KitRecordType, KnowledgeGraphNode[]>();
  for (const node of nodes) {
    const bucket = byType.get(node.type) ?? [];
    bucket.push(node);
    byType.set(node.type, bucket);
  }

  const positions = new Map<string, NodePosition>();
  let ringIndex = 0;
  for (const type of RING_ORDER) {
    const ringNodes = byType.get(type);
    if (!ringNodes || ringNodes.length === 0) continue;
    const radius = RING_BASE_RADIUS + ringIndex * RING_GAP;
    ringNodes.forEach((node, i) => {
      const angle = (2 * Math.PI * i) / ringNodes.length - Math.PI / 2;
      positions.set(node.id, {
        x: CENTER + radius * Math.cos(angle),
        y: CENTER + radius * Math.sin(angle),
      });
    });
    ringIndex += 1;
  }
  return positions;
}

interface GraphSvgProps {
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

// Preserve user titles and the stored ISO timestamp. Only format generated titles for display.
function recordLabel(node: KnowledgeGraphNode) {
  const match =
    /^Meeting transcript — (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)$/.exec(
      node.title,
    );
  if (node.category !== 'meeting-transcript' || !match) return node.title;
  const date = new Date(match[1]);
  if (Number.isNaN(date.getTime())) return node.title;
  return `Meeting transcript · ${date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
}

function RecordGraph({ nodes, edges, selectedId, onSelect }: GraphSvgProps) {
  if (nodes.length > 2)
    return (
      <div className="mn-graph-map">
        <label className="mn-field">
          <span className="mn-field__label">Open a record</span>
          <select
            className="mn-select"
            value={selectedId ?? ''}
            onChange={(event) => onSelect(event.target.value)}
          >
            <option disabled value="">
              Choose from {nodes.length} records
            </option>
            {nodes.map((node) => (
              <option key={node.id} value={node.id}>
                {recordLabel(node)}
              </option>
            ))}
          </select>
        </label>
        <GraphSvg
          nodes={nodes}
          edges={edges}
          selectedId={selectedId}
          onSelect={onSelect}
        />
      </div>
    );

  // A transcript and its note fit at full size, including on a phone.
  const linked =
    nodes.length === 2 &&
    edges.some(
      ({ source, target }) =>
        (source === nodes[0].id && target === nodes[1].id) ||
        (source === nodes[1].id && target === nodes[0].id),
    );
  return (
    <div className="mn-graph-map mn-graph-pair">
      {nodes.map((node, index) => (
        <div key={node.id}>
          {index === 1 && linked && (
            <div className="mn-graph-connector" data-testid="mn-graph-edge">
              Linked
            </div>
          )}
          <button
            type="button"
            className="mn-graph-card"
            aria-pressed={node.id === selectedId}
            data-testid={`mn-graph-node-${node.id}`}
            onClick={() => onSelect(node.id)}
          >
            <Icon
              name={
                node.category === 'meeting-transcript' ? 'transcript' : 'notes'
              }
            />
            <span>{recordLabel(node)}</span>
            <Icon name="arrow" />
          </button>
        </div>
      ))}
    </div>
  );
}

function GraphSvg({ nodes, edges, selectedId, onSelect }: GraphSvgProps) {
  const positions = useMemo(() => layoutNodes(nodes), [nodes]);

  return (
    <svg
      className="mn-graph-svg"
      data-testid="mn-graph-svg"
      viewBox={`0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`}
      role="group"
      aria-label="Record connections"
    >
      <g className="mn-graph-edges">
        {edges
          .filter((edge) => edge.source !== edge.target)
          .map((edge) => {
            const from = positions.get(edge.source);
            const to = positions.get(edge.target);
            if (!from || !to) return null;
            return (
              <line
                key={`${edge.source}->${edge.target}:${edge.kind}`}
                className="mn-graph-edge"
                data-testid="mn-graph-edge"
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
              />
            );
          })}
      </g>
      <g className="mn-graph-nodes">
        {nodes.map((node) => {
          const pos = positions.get(node.id);
          if (!pos) return null;
          const isSelected = node.id === selectedId;
          return (
            // biome-ignore lint/a11y/useSemanticElements: an <svg> tree has no native button; role + tabIndex + Enter/Space IS the accessible pattern
            <g
              key={node.id}
              className={`mn-graph-node mn-graph-node--${node.type}${
                isSelected ? ' mn-graph-node--selected' : ''
              }`}
              data-testid={`mn-graph-node-${node.id}`}
              tabIndex={0}
              role="button"
              aria-label={`${recordLabel(node)} (${node.type})`}
              aria-pressed={isSelected}
              transform={`translate(${pos.x}, ${pos.y})`}
              onClick={() => onSelect(node.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelect(node.id);
                }
              }}
            >
              <circle className="mn-graph-node__circle" r={NODE_RADIUS} />
              <text className="mn-graph-node__label" y={NODE_RADIUS + 14}>
                {recordLabel(node)}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

function SharedRecallBrowser({
  rootId,
  authorityKey,
  graph,
  selectedId,
  onSelect,
}: {
  rootId: string;
  authorityKey: string;
  graph: { nodes: KnowledgeGraphNode[]; edges: KnowledgeGraphEdge[] };
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <KnowledgeRecallBrowser
      rootId={rootId}
      authorityKey={authorityKey}
      graph={graph}
      selectedId={selectedId}
      onSelect={onSelect}
      className="mn-graph-body"
      detailClassName="mn-graph-detail"
      useRecordQuery={useKnowledgeRecordQuery}
      renderRecordActions={({ rootId: root, recordId }) => (
        <MeetingQuestions
          key={JSON.stringify([authorityKey, recordId])}
          rootId={root}
          recordId={recordId}
        />
      )}
      renderGraph={({ graph: renderedGraph, selectedId, onSelect }) => (
        <RecordGraph
          nodes={renderedGraph.nodes}
          edges={renderedGraph.edges}
          selectedId={selectedId}
          onSelect={onSelect}
        />
      )}
      emptyDetail={
        <Empty
          variant="compact"
          label="Select a record"
          description="Choose a record to read it and explore its sources and links."
        />
      }
      renderRecordLoading={() => (
        <div data-testid="mn-graph-detail-loading">
          <Skeleton variant="block" />
        </div>
      )}
      renderRecordError={(error) => (
        <ErrorState
          title="Could not load that record"
          description={errorText(error)}
        />
      )}
      renderRecordMissing={() => (
        <ErrorState
          title="Canonical record unavailable"
          description="The derived graph references a record the root adapter did not return."
        />
      )}
      testIds={{
        detail: 'mn-graph-detail',
        recordDetail: 'mn-graph-detail-record',
        recordTitle: 'mn-graph-detail-title',
        recordBody: 'mn-graph-detail-body',
        recordFreshness: 'mn-graph-detail-freshness',
        recordProvenance: 'mn-graph-detail-provenance',
        recordLink: (recordId) => `mn-graph-detail-link-${recordId}`,
        sourceLink: (recordId) => `mn-graph-detail-source-${recordId}`,
      }}
    />
  );
}

function GraphStart({ selected }: { selected: boolean }) {
  return (
    <div className="mn-graph-start">
      <svg viewBox="0 0 228 104" fill="none" aria-hidden="true">
        <path
          d="M18 58 62 21l52 36 48-32 48 36M62 21l-1 64 53-28 53 28-5-60"
          stroke="currentColor"
          strokeDasharray="4 4"
          opacity=".5"
        />
        <g fill="currentColor">
          <circle cx="18" cy="58" r="4" />
          <circle cx="62" cy="21" r="7" />
          <circle cx="61" cy="85" r="5" />
          <circle cx="162" cy="25" r="5" />
          <circle cx="167" cy="85" r="7" />
          <circle cx="210" cy="61" r="4" />
          <circle cx="114" cy="57" r="26" opacity=".12" />
          <circle cx="114" cy="57" r="19" />
        </g>
        <path
          d="M107 47h14v20h-14zM111 52h6m-6 5h6m-6 5h3"
          stroke="var(--mn-surface)"
          strokeWidth="1.6"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
      <Empty
        variant="compact"
        label={
          selected ? 'No records in this store yet' : 'Explore connected notes'
        }
        description={
          selected
            ? 'Save a transcript in Capture and choose this store. Compile the notes to see how they link to the transcript.'
            : 'Choose a knowledge store to see how notes and transcripts link together.'
        }
      />
    </div>
  );
}

interface GraphSourcePickerProps {
  view: GraphView;
  onChange: (view: GraphView) => void;
}

function GraphSourcePicker({ view, onChange }: GraphSourcePickerProps) {
  return (
    <label className="mn-field">
      <span className="mn-field__label">Graph source</span>
      <select
        className="mn-select"
        value={view}
        onChange={(event) =>
          onChange(event.target.value === 'neo4j' ? 'neo4j' : 'files')
        }
      >
        <option value="files">Station (built in)</option>
        <option value="neo4j">Neo4j® database (optional)</option>
      </select>
    </label>
  );
}

interface Neo4jGraphSectionProps {
  onReturn: () => void;
  rootId: string;
  authorityKey: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

/** Mount only on explicit selection so the default graph never probes Neo4j. */
function Neo4jGraphSection({
  onReturn,
  rootId,
  authorityKey,
  selectedId,
  onSelect,
}: Neo4jGraphSectionProps) {
  const graphQuery = useKnowledgeRecallGraph(
    rootId,
    `${authorityKey}\u0000neo4j`,
    useKnowledgeGraphNeo4jQuery,
  );
  const syncMutation = useSyncKnowledgeGraphNeo4jMutation();

  const graph = graphQuery.data;

  if (graphQuery.isAuthorityLoading)
    return (
      <div data-testid="mn-graph-neo4j-loading">
        <Skeleton variant="block" />
      </div>
    );
  if (graphQuery.isError || !graph) {
    const action = (
      <button
        type="button"
        className="button button--secondary"
        onClick={onReturn}
      >
        Use Station graph
      </button>
    );
    return isNeo4jNotConfiguredError(graphQuery.error) ? (
      <Empty
        variant="prominent"
        label="No external database connected"
        description="The built-in Station graph works without setup. Ask your Station administrator to connect a Neo4j database if you need an external copy."
        action={action}
      />
    ) : (
      <ErrorState
        title="Could not load the Neo4j graph"
        description={errorText(graphQuery.error)}
        action={action}
      />
    );
  }

  return (
    <div className="mn-graph-neo4j-section">
      <div className="mn-toolbar">
        <p className="mn-hint">
          Sync copies record IDs, titles, types, categories and links from this
          store to the connected Neo4j database.
        </p>
        <button
          type="button"
          className="button button--secondary"
          data-testid="mn-graph-neo4j-sync"
          disabled={syncMutation.isPending}
          onClick={() => syncMutation.mutate(rootId)}
        >
          {syncMutation.isPending ? 'Syncing…' : 'Sync to database'}
        </button>
        {syncMutation.isSuccess && (
          <span className="mn-hint" data-testid="mn-graph-neo4j-sync-stats">
            Records updated · {syncMutation.data.nodesWritten} of{' '}
            {syncMutation.data.recordsScanned}. Links updated ·{' '}
            {syncMutation.data.linksWritten} of {syncMutation.data.linksScanned}
            .
          </span>
        )}
        {syncMutation.isError && (
          <span className="mn-hint" data-testid="mn-graph-neo4j-sync-error">
            Sync failed. {errorText(syncMutation.error)}
          </span>
        )}
      </div>

      {graph.nodes.length === 0 ? (
        <Empty
          variant="prominent"
          label="No records in the external graph yet"
          description="Sync this store to copy its graph, or switch to Station to see the current records."
        />
      ) : (
        <SharedRecallBrowser
          rootId={rootId}
          authorityKey={`${authorityKey}\u0000neo4j`}
          graph={graph}
          selectedId={selectedId}
          onSelect={onSelect}
        />
      )}
    </div>
  );
}

export function GraphPane(_props: LayoutComponentProps) {
  const [rootId, setRootId] = useState<string | null>(null);
  const [authorityKey, setAuthorityKey] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<GraphView>('files');

  const graphQuery = useKnowledgeRecallGraph(
    view === 'files' ? (rootId ?? undefined) : undefined,
    view === 'files' ? (authorityKey ?? undefined) : undefined,
    useKnowledgeGraphQuery,
  );

  const handleRootChange = useCallback(
    (newRootId: string, root: KnowledgeStoreRoot) => {
      setRootId(newRootId);
      setAuthorityKey(knowledgeRootIncarnationKey(root));
      setSelectedId(null);
      setView('files');
    },
    [],
  );

  const handleViewChange = useCallback((newView: GraphView) => {
    setView(newView);
    setSelectedId(null);
  }, []);

  const graph = graphQuery.data;

  return (
    <div className="mn-shell mn-graph-shell" data-testid="mn-graph-pane">
      <h2>Graph view</h2>
      <div className="mn-toolbar">
        <RootPicker value={rootId} onChange={handleRootChange} />
        {rootId && (
          <GraphSourcePicker view={view} onChange={handleViewChange} />
        )}
      </div>

      {!rootId && <GraphStart selected={false} />}

      {rootId && authorityKey && view === 'neo4j' && (
        <Neo4jGraphSection
          key={authorityKey}
          onReturn={() => handleViewChange('files')}
          rootId={rootId}
          authorityKey={authorityKey}
          selectedId={selectedId}
          onSelect={setSelectedId}
        />
      )}

      {rootId && view === 'files' && graphQuery.isAuthorityLoading && (
        <div data-testid="mn-graph-loading">
          <Skeleton variant="block" />
        </div>
      )}

      {rootId &&
        view === 'files' &&
        !graphQuery.isAuthorityLoading &&
        graphQuery.isError && (
          <ErrorState
            title="Could not load the Station graph"
            description={errorText(graphQuery.error)}
          />
        )}

      {rootId &&
        view === 'files' &&
        !graphQuery.isAuthorityLoading &&
        !graphQuery.isError &&
        graph &&
        graph.nodes.length === 0 && <GraphStart selected />}

      {rootId &&
        authorityKey &&
        view === 'files' &&
        !graphQuery.isAuthorityLoading &&
        !graphQuery.isError &&
        graph &&
        graph.nodes.length > 0 && (
          <SharedRecallBrowser
            rootId={rootId}
            authorityKey={authorityKey}
            graph={graph}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />
        )}
    </div>
  );
}

export default GraphPane;
