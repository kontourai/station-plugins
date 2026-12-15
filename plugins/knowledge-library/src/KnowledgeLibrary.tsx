import type { KnowledgeStoreRoot } from '@kontourai/station-contracts/knowledge-store';
import {
  KnowledgeGraphRecordList,
  KnowledgeRecallBrowser,
  knowledgeRootIncarnationKey,
  useKnowledgeGraphQuery,
  useKnowledgeRecallGraph,
  useKnowledgeRecordQuery,
  useKnowledgeRootsQuery,
  useNavigation,
} from '@kontourai/station-sdk';
import type { KnowledgeGraph } from '@kontourai/station-sdk/client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { isRelevantRoot, RootPicker } from './RootPicker';
import { Empty, ErrorState, Skeleton } from './state';

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function KnowledgeWorkspace({
  root,
  graph,
  authorityKey,
}: {
  root: KnowledgeStoreRoot;
  graph: KnowledgeGraph;
  authorityKey: string;
}) {
  const workspace = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const nodes = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return graph.nodes;
    return graph.nodes.filter((node) =>
      [node.title, node.category, node.type].some((value) =>
        value?.toLowerCase().includes(term),
      ),
    );
  }, [graph.nodes, query]);
  const neighbors = useMemo(() => {
    if (!selected) return [];
    const ids = new Set<string>();
    for (const edge of graph.edges) {
      if (edge.target === selected) ids.add(edge.source);
    }
    ids.delete(selected);
    return graph.nodes.filter((node) => ids.has(node.id));
  }, [graph, selected]);
  const focusDetail = (id: string) => {
    if (!nodes.some((node) => node.id === id)) setQuery('');
    setSelected(id);
    requestAnimationFrame(() => {
      const panel =
        workspace.current?.querySelector<HTMLElement>('.kl-detail-panel');
      if (!panel) return;
      panel.tabIndex = -1;
      panel.scrollTop = 0;
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'nearest' });
    });
  };
  const returnToRecords = () => {
    const selected = workspace.current?.querySelector<HTMLElement>(
      '.kl-node[aria-pressed="true"]',
    );
    (selected ?? search.current)?.focus();
  };
  return (
    <div className="kl-workspace" ref={workspace}>
      <KnowledgeRecallBrowser
        rootId={root.id}
        authorityKey={authorityKey}
        graph={graph}
        className="kl-grid"
        detailClassName="kl-panel kl-detail-panel"
        selectedId={selected}
        onSelect={focusDetail}
        useRecordQuery={useKnowledgeRecordQuery}
        renderRecordActions={() => (
          <>
            {neighbors.length > 0 && (
              <section className="kl-neighbors" aria-label="Connected records">
                <h3>Referenced by</h3>
                {neighbors.map((node) => (
                  <button
                    type="button"
                    key={node.id}
                    className="kl-button"
                    onClick={() => focusDetail(node.id)}
                  >
                    <span aria-hidden="true">↗</span> {node.title}
                  </button>
                ))}
              </section>
            )}
            <button
              type="button"
              className="kl-button kl-back-to-records"
              onClick={returnToRecords}
            >
              Back to records
            </button>
          </>
        )}
        renderGraph={({ graph: renderedGraph, selectedId, onSelect }) => (
          <section
            className="kl-panel kl-graph-panel"
            aria-labelledby="kl-graph-title"
          >
            <div className="kl-panel__header">
              <h2 id="kl-graph-title">Records</h2>
              <span aria-live="polite">
                {nodes.length} of {renderedGraph.nodes.length}
              </span>
            </div>
            <input
              ref={search}
              aria-label="Filter records"
              type="search"
              className="kl-select"
              placeholder="Filter by title, category or type"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {nodes.length === 0 ? (
              <Empty
                variant="compact"
                label="No matching records"
                action={
                  <button
                    type="button"
                    className="kl-button"
                    onClick={() => {
                      setQuery('');
                      search.current?.focus();
                    }}
                  >
                    Clear filter
                  </button>
                }
              />
            ) : (
              <KnowledgeGraphRecordList
                graph={{ ...renderedGraph, nodes }}
                selectedId={selectedId}
                onSelect={onSelect}
                className="kl-node-list"
                nodeClassName="kl-node"
                selectedNodeClassName="kl-node--selected"
                titleClassName="kl-node__title"
                metaClassName="kl-node__meta"
                testIdForNode={(recordId) => `kl-node-${recordId}`}
              />
            )}
          </section>
        )}
        emptyDetail={
          <Empty
            variant="compact"
            label="Select a record"
            description="Open a record to see its sources and connected notes."
          />
        }
        renderRecordLoading={() => <Skeleton variant="block" height="20rem" />}
        renderRecordError={(error, retry) => (
          <ErrorState
            title="Could not load the canonical record"
            description={errorText(error)}
            action={
              <button type="button" className="kl-button" onClick={retry}>
                Retry
              </button>
            }
          />
        )}
        renderRecordMissing={() => (
          <ErrorState
            title="Canonical record unavailable"
            description="The graph still references this record, but the root adapter did not return it."
          />
        )}
        testIds={{
          recordDetail: 'kl-record-detail',
          recordTitle: 'kl-record-title',
          recordBody: 'kl-record-body',
          recordFreshness: 'kl-record-freshness',
          recordProvenance: 'kl-record-provenance',
          recordLink: (recordId) => `kl-record-link-${recordId}`,
          sourceLink: (recordId) => `kl-source-link-${recordId}`,
        }}
      />
    </div>
  );
}

function KnowledgeContent({
  root,
  authorityKey,
}: {
  root: KnowledgeStoreRoot;
  authorityKey: string;
}) {
  const graphQuery = useKnowledgeRecallGraph(
    root.id,
    authorityKey,
    useKnowledgeGraphQuery,
  );

  if (graphQuery.isAuthorityLoading) {
    return (
      <div className="kl-grid">
        <Skeleton variant="block" height="30rem" />
        <Skeleton variant="block" height="30rem" />
      </div>
    );
  }
  if (graphQuery.isError) {
    return (
      <ErrorState
        title="Could not load the knowledge graph"
        description={errorText(graphQuery.error)}
        action={
          <button
            type="button"
            className="kl-button"
            onClick={() => graphQuery.refetch()}
          >
            Retry
          </button>
        }
      />
    );
  }
  if (!graphQuery.data || graphQuery.data.nodes.length === 0) {
    return (
      <Empty
        variant="compact"
        label="This root has no graph records"
        description="Choose a different root or add a note in Meeting Notes."
      />
    );
  }
  return (
    <KnowledgeWorkspace
      root={root}
      graph={graphQuery.data}
      authorityKey={authorityKey}
    />
  );
}

export function KnowledgeLibrary() {
  const navigation = useNavigation();
  const rootsQuery = useKnowledgeRootsQuery();
  const selectedProject = navigation.selectedProject ?? null;
  const [selectedRoot, setSelectedRoot] = useState<KnowledgeStoreRoot | null>(
    null,
  );
  const roots = rootsQuery.isError ? [] : (rootsQuery.data ?? []);
  const relevantRoots = roots.filter((root) =>
    isRelevantRoot(root, selectedProject),
  );
  const activeRoot = selectedRoot
    ? (relevantRoots.find((root) => root.id === selectedRoot.id) ?? null)
    : null;
  const authorityKey = activeRoot
    ? knowledgeRootIncarnationKey(activeRoot)
    : null;

  useEffect(() => {
    if (selectedRoot && !activeRoot && !rootsQuery.isLoading) {
      setSelectedRoot(null);
    }
  }, [activeRoot, rootsQuery.isLoading, selectedRoot]);

  return (
    <main className="kl-shell">
      <header className="kl-page-header">
        <div>
          <svg
            className="kl-mark"
            aria-hidden="true"
            viewBox="0 0 48 48"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinejoin="round"
          >
            <path d="M6 11Q16 8 24 14Q32 8 42 11V37Q32 34 24 40Q16 34 6 37Z M24 14V40 M11 18L18 19 M11 24L18 25 M30 19L37 18 M30 25L37 24" />
          </svg>
          <h1>Knowledge Library</h1>
          <p>Trace a decision back to the notes behind it.</p>
        </div>
        <span className="kl-read-only">Read-only</span>
      </header>
      <RootPicker
        roots={relevantRoots}
        isLoading={rootsQuery.isLoading}
        error={rootsQuery.isError ? rootsQuery.error : null}
        value={activeRoot?.id ?? null}
        onChange={setSelectedRoot}
        onRetry={() => rootsQuery.refetch()}
        onOpenSettings={
          navigation.navigate
            ? () => navigation.navigate?.('/settings?section=knowledge')
            : undefined
        }
      />
      {activeRoot && authorityKey && (
        <>
          <p className="kl-authority" data-testid="kl-authority">
            <strong>{activeRoot.displayName}</strong> · {activeRoot.adapterId}
          </p>
          <KnowledgeContent
            key={authorityKey}
            root={activeRoot}
            authorityKey={authorityKey}
          />
        </>
      )}
    </main>
  );
}
