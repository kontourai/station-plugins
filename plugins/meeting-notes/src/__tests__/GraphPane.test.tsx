/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GraphPane } from '../GraphPane';

const useKnowledgeGraphQueryMock = vi.fn();
const useKnowledgeRecordQueryMock = vi.fn();
const useKnowledgeGraphNeo4jQueryMock = vi.fn();
const useSyncKnowledgeGraphNeo4jMutationMock = vi.fn();
const graphRefetchMock = vi.fn(async () => undefined);
const neo4jRefetchMock = vi.fn(async () => undefined);
const recordRefetchMock = vi.fn(async () => undefined);

const PERSONAL_ROOT = {
  id: 'root:personal',
  scope: { kind: 'personal' },
  adapterId: 'kit-default-store',
  storeRoot: '/tmp/personal',
  displayName: 'Personal (default store)',
  createdAt: '2026-01-01T00:00:00.000Z',
};

vi.mock('@kontourai/station-sdk', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@kontourai/station-sdk')>();
  return {
    ...actual,
    useNavigation: () => ({ selectedProject: null }),
    useKnowledgeRootsQuery: () => ({
      isLoading: false,
      isError: false,
      data: [
        PERSONAL_ROOT,
        { ...PERSONAL_ROOT, id: 'second', displayName: 'Second store' },
      ],
    }),
    useKnowledgeGraphQuery: (...args: unknown[]) => ({
      ...useKnowledgeGraphQueryMock(...args),
      refetch: graphRefetchMock,
    }),
    useKnowledgeRecordQuery: (...args: unknown[]) => ({
      ...useKnowledgeRecordQueryMock(...args),
      refetch: recordRefetchMock,
    }),
    useKnowledgeGraphNeo4jQuery: (...args: unknown[]) => ({
      ...useKnowledgeGraphNeo4jQueryMock(...args),
      refetch: neo4jRefetchMock,
    }),
    useSyncKnowledgeGraphNeo4jMutation: () =>
      useSyncKnowledgeGraphNeo4jMutationMock(),
  };
});

function renderGraphPane() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <GraphPane />
    </QueryClientProvider>,
  );
}

function selectPersonalRoot() {
  fireEvent.change(screen.getByTestId('mn-root-select'), {
    target: { value: 'root:personal' },
  });
}

async function switchToNeo4j() {
  fireEvent.change(screen.getByRole('combobox', { name: 'Graph source' }), {
    target: { value: 'neo4j' },
  });
  await waitFor(() => expect(neo4jRefetchMock).toHaveBeenCalled());
}

describe('GraphPane', () => {
  beforeEach(() => {
    graphRefetchMock.mockClear();
    neo4jRefetchMock.mockClear();
    recordRefetchMock.mockClear();
    useKnowledgeGraphNeo4jQueryMock.mockReturnValue({
      isLoading: false,
      isError: false,
      isSuccess: false,
      data: undefined,
    });
    useSyncKnowledgeGraphNeo4jMutationMock.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
      isSuccess: false,
      isError: false,
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  test('prompts for a root before querying the graph', () => {
    useKnowledgeGraphQueryMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: undefined,
    });

    renderGraphPane();

    expect(screen.getByText(/Choose a knowledge store/)).toBeTruthy();
    expect(screen.queryByTestId('mn-graph-svg')).toBeNull();
    expect(graphRefetchMock).not.toHaveBeenCalled();
    expect(useKnowledgeGraphQueryMock).toHaveBeenCalled();
    for (const [rootId] of useKnowledgeGraphQueryMock.mock.calls) {
      expect(rootId).toBeUndefined();
    }
  });

  test('renders a loading skeleton while the graph query is pending', async () => {
    useKnowledgeGraphQueryMock.mockReturnValue({
      isLoading: true,
      isError: false,
      data: undefined,
    });

    renderGraphPane();
    selectPersonalRoot();

    await waitFor(() => expect(graphRefetchMock).toHaveBeenCalled());
    expect(screen.getByTestId('mn-graph-loading')).toBeTruthy();
  });

  test('renders an honest error state on query failure', async () => {
    useKnowledgeGraphQueryMock.mockReturnValue({
      isLoading: false,
      isError: true,
      error: new Error('graph route unreachable'),
      data: undefined,
    });

    renderGraphPane();
    selectPersonalRoot();

    expect((await screen.findByRole('alert')).textContent).toContain(
      'graph route unreachable',
    );
  });

  test('shows an illustration and next step only for an empty store', async () => {
    useKnowledgeGraphQueryMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { nodes: [], edges: [] },
    });

    renderGraphPane();
    selectPersonalRoot();

    expect(
      await screen.findByText(/Save a transcript in Capture/),
    ).toBeTruthy();
    expect(screen.getByText('No records in this store yet')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Graph view' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('mn-graph-svg')).toBeNull();
  });

  test('the first record is a full title button without an invented link', async () => {
    useKnowledgeGraphQueryMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        nodes: [
          {
            id: 'first',
            title: 'First meeting',
            type: 'raw',
            category: 'meeting-transcript',
          },
        ],
        edges: [],
      },
    });
    renderGraphPane();
    selectPersonalRoot();
    expect(
      (await screen.findByRole('button', { name: 'First meeting' })).tagName,
    ).toBe('BUTTON');
    expect(screen.queryByTestId('mn-graph-edge')).toBeNull();
  });

  test('a larger graph also lets people open a record by title', async () => {
    useKnowledgeGraphQueryMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        nodes: ['one', 'two', 'three'].map((id) => ({
          id,
          title: id,
          type: 'raw',
          category: 'meeting-transcript',
        })),
        edges: [{ source: 'one', target: 'two', kind: 'source' }],
      },
    });
    useKnowledgeRecordQueryMock.mockReturnValue({ isLoading: true });
    renderGraphPane();
    selectPersonalRoot();
    const picker = await screen.findByRole('combobox', {
      name: 'Open a record',
    });
    expect(screen.getByTestId('mn-graph-svg')).toBeTruthy();
    expect(screen.getByTestId('mn-graph-edge')).toBeTruthy();
    fireEvent.change(picker, { target: { value: 'two' } });
    expect(
      screen.getByTestId('mn-graph-node-two').getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.keyDown(screen.getByTestId('mn-graph-node-three'), {
      key: 'Enter',
    });
    expect((picker as HTMLSelectElement).value).toBe('three');
  });

  test('renders nodes/edges from a fixture graph, then selects a node on click', async () => {
    useKnowledgeGraphQueryMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        nodes: [
          {
            id: 'rec_raw_1',
            type: 'raw',
            title: 'Raw transcript',
            category: 'meeting-transcript',
          },
          {
            id: 'rec_compiled_1',
            type: 'compiled',
            title: 'Compiled note',
            category: 'meeting-note',
          },
        ],
        edges: [
          { source: 'rec_compiled_1', target: 'rec_raw_1', kind: 'source' },
        ],
      },
    });
    useKnowledgeRecordQueryMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        id: 'rec_compiled_1',
        type: 'compiled',
        title: 'Compiled note',
        body: 'Summary of the meeting.',
        category: 'meeting-note',
        links: [{ target_id: 'rec_raw_1', kind: 'source' }],
        provenance: { agent: 'station.meeting-notes.compile' },
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    });

    renderGraphPane();
    selectPersonalRoot();

    expect(await screen.findByTestId('mn-graph-node-rec_raw_1')).toBeTruthy();
    expect(screen.getByTestId('mn-graph-node-rec_compiled_1')).toBeTruthy();
    expect(screen.getAllByTestId('mn-graph-edge')).toHaveLength(1);

    fireEvent.click(await screen.findByTestId('mn-graph-node-rec_compiled_1'));

    await waitFor(() =>
      expect(screen.getByTestId('mn-graph-detail-title').textContent).toBe(
        'Compiled note',
      ),
    );
    expect(screen.getByTestId('mn-graph-detail-body').textContent).toContain(
      'Summary of the meeting.',
    );
    expect(
      screen.getByTestId('mn-graph-detail-provenance').textContent,
    ).toContain('station.meeting-notes.compile');
    expect(screen.getByTestId('mn-graph-detail-freshness').textContent).toBe(
      'No expiry declared',
    );
    expect(screen.getByTestId('mn-graph-detail-link-rec_raw_1')).toBeTruthy();
  });

  test('clicking a linked node in the detail panel re-selects it', async () => {
    useKnowledgeGraphQueryMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        nodes: [
          {
            id: 'rec_raw_1',
            type: 'raw',
            title: 'Raw transcript',
            category: 'meeting-transcript',
          },
          {
            id: 'rec_compiled_1',
            type: 'compiled',
            title: 'Compiled note',
            category: 'meeting-note',
          },
        ],
        edges: [
          { source: 'rec_compiled_1', target: 'rec_raw_1', kind: 'source' },
        ],
      },
    });
    useKnowledgeRecordQueryMock.mockImplementation(
      (_rootId: string, recordId: string) => {
        if (recordId === 'rec_compiled_1') {
          return {
            isLoading: false,
            isError: false,
            data: {
              id: 'rec_compiled_1',
              type: 'compiled',
              title: 'Compiled note',
              body: 'Summary of the meeting.',
              category: 'meeting-note',
              links: [{ target_id: 'rec_raw_1', kind: 'source' }],
              provenance: { agent: 'station.meeting-notes.compile' },
              created_at: '2026-01-01T00:00:00.000Z',
              updated_at: '2026-01-01T00:00:00.000Z',
            },
          };
        }
        if (recordId === 'rec_raw_1') {
          return {
            isLoading: false,
            isError: false,
            data: {
              id: 'rec_raw_1',
              type: 'raw',
              title: 'Raw transcript',
              body: 'Alice: hi\nBob: hi',
              category: 'meeting-transcript',
              links: [],
              provenance: { agent: 'station.meeting-notes.capture' },
              created_at: '2026-01-01T00:00:00.000Z',
              updated_at: '2026-01-01T00:00:00.000Z',
            },
          };
        }
        return { isLoading: false, isError: false, data: undefined };
      },
    );

    renderGraphPane();
    selectPersonalRoot();

    fireEvent.click(await screen.findByTestId('mn-graph-node-rec_compiled_1'));
    await waitFor(() =>
      expect(screen.getByTestId('mn-graph-detail-title').textContent).toBe(
        'Compiled note',
      ),
    );

    fireEvent.click(screen.getByTestId('mn-graph-detail-link-rec_raw_1'));

    await waitFor(() =>
      expect(screen.getByTestId('mn-graph-detail-title').textContent).toBe(
        'Raw transcript',
      ),
    );
    expect(
      screen.getByText(/This record has no outgoing links\./),
    ).toBeTruthy();
  });

  describe('Optional graph source', () => {
    test('does not fetch the Neo4j graph until the toggle is switched', async () => {
      useKnowledgeGraphQueryMock.mockReturnValue({
        isLoading: false,
        isError: false,
        data: { nodes: [], edges: [] },
      });

      renderGraphPane();
      selectPersonalRoot();

      await waitFor(() => expect(graphRefetchMock).toHaveBeenCalled());
      expect(useKnowledgeGraphNeo4jQueryMock).not.toHaveBeenCalled();
      expect(neo4jRefetchMock).not.toHaveBeenCalled();
      expect(
        (
          screen.getByRole('combobox', {
            name: 'Graph source',
          }) as HTMLSelectElement
        ).value,
      ).toBe('files');
    });

    test('switching stores returns to the built-in source before reading the next store', async () => {
      useKnowledgeGraphQueryMock.mockReturnValue({
        isLoading: false,
        isError: false,
        data: { nodes: [], edges: [] },
      });
      useKnowledgeGraphNeo4jQueryMock.mockReturnValue({
        isLoading: false,
        isError: false,
        data: { nodes: [], edges: [] },
      });
      renderGraphPane();
      selectPersonalRoot();
      await switchToNeo4j();
      expect(await screen.findByText('No records in the external graph yet')).toBeTruthy();
      fireEvent.change(screen.getByTestId('mn-root-select'), {
        target: { value: 'second' },
      });
      expect(
        await screen.findByText('No records in this store yet'),
      ).toBeTruthy();
      expect(
        useKnowledgeGraphNeo4jQueryMock.mock.calls.some(
          ([id]) => id === 'second',
        ),
      ).toBe(false);
      expect(screen.queryByTestId('mn-graph-neo4j-sync')).toBeNull();
    });

    test('renders fixture nodes from the Neo4j view and selects a node on click', async () => {
      useKnowledgeGraphQueryMock.mockReturnValue({
        isLoading: false,
        isError: false,
        data: { nodes: [], edges: [] },
      });
      useKnowledgeGraphNeo4jQueryMock.mockReturnValue({
        isLoading: false,
        isError: false,
        isSuccess: true,
        data: {
          nodes: [
            {
              id: 'rec_raw_1',
              type: 'raw',
              title: 'Raw transcript',
              category: 'meeting-transcript',
            },
            {
              id: 'rec_compiled_1',
              type: 'compiled',
              title: 'Compiled note',
              category: 'meeting-note',
            },
          ],
          edges: [
            { source: 'rec_compiled_1', target: 'rec_raw_1', kind: 'source' },
          ],
        },
      });
      useKnowledgeRecordQueryMock.mockReturnValue({
        isLoading: false,
        isError: false,
        data: {
          id: 'rec_compiled_1',
          type: 'compiled',
          title: 'Compiled note',
          body: 'Summary of the meeting.',
          category: 'meeting-note',
          links: [{ target_id: 'rec_raw_1', kind: 'source' }],
          provenance: { agent: 'station.meeting-notes.compile' },
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
      });

      renderGraphPane();
      selectPersonalRoot();
      await switchToNeo4j();

      expect(await screen.findByTestId('mn-graph-node-rec_raw_1')).toBeTruthy();
      expect(screen.getByTestId('mn-graph-node-rec_compiled_1')).toBeTruthy();

      fireEvent.click(screen.getByTestId('mn-graph-node-rec_compiled_1'));

      await waitFor(() =>
        expect(screen.getByTestId('mn-graph-detail-title').textContent).toBe(
          'Compiled note',
        ),
      );
    });

    test('renders an honest "not configured" state on a 503, distinct from a generic error', async () => {
      useKnowledgeGraphQueryMock.mockReturnValue({
        isLoading: false,
        isError: false,
        data: { nodes: [], edges: [] },
      });
      useKnowledgeGraphNeo4jQueryMock.mockReturnValue({
        isLoading: false,
        isError: true,
        isSuccess: false,
        error: new Error(
          'Neo4j graph-view connection is not configured — register one before syncing or reading the graph view',
        ),
        data: undefined,
      });

      renderGraphPane();
      selectPersonalRoot();
      await switchToNeo4j();

      expect(await screen.findByText('No external database connected')).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.queryByTestId('mn-graph-neo4j-sync')).toBeNull();
      expect(screen.queryByText('No records in this store yet')).toBeNull();
      fireEvent.click(
        screen.getByRole('button', { name: 'Use Station graph' }),
      );
      expect(
        await screen.findByText('No records in this store yet'),
      ).toBeTruthy();
    });

    test('renders a generic error state for a non-"not configured" Neo4j failure', async () => {
      useKnowledgeGraphQueryMock.mockReturnValue({
        isLoading: false,
        isError: false,
        data: { nodes: [], edges: [] },
      });
      useKnowledgeGraphNeo4jQueryMock.mockReturnValue({
        isLoading: false,
        isError: true,
        isSuccess: false,
        error: new Error('unexpected server failure'),
        data: undefined,
      });

      renderGraphPane();
      selectPersonalRoot();
      await switchToNeo4j();

      expect(
        await screen.findByText(/Could not load the Neo4j graph/),
      ).toBeTruthy();
      expect(screen.getByText(/unexpected server failure/)).toBeTruthy();
    });

    test('only syncs a connected database on explicit request', async () => {
      useKnowledgeGraphQueryMock.mockReturnValue({
        isLoading: false,
        isError: false,
        data: { nodes: [], edges: [] },
      });
      useKnowledgeGraphNeo4jQueryMock.mockReturnValue({
        isLoading: false,
        isError: false,
        isSuccess: true,
        data: { nodes: [], edges: [] },
      });
      const mutate = vi.fn();
      useSyncKnowledgeGraphNeo4jMutationMock.mockReturnValue({
        mutate,
        isPending: false,
        isSuccess: false,
        isError: false,
      });

      renderGraphPane();
      selectPersonalRoot();
      await switchToNeo4j();
      expect(mutate).not.toHaveBeenCalled();
      expect(await screen.findByText('No records in the external graph yet')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Sync to database' }));

      expect(mutate).toHaveBeenCalledWith('root:personal');
    });

    test('reports sync stats after a successful sync', async () => {
      useKnowledgeGraphQueryMock.mockReturnValue({
        isLoading: false,
        isError: false,
        data: { nodes: [], edges: [] },
      });
      useKnowledgeGraphNeo4jQueryMock.mockReturnValue({
        isLoading: false,
        isError: false,
        isSuccess: true,
        data: { nodes: [], edges: [] },
      });
      useSyncKnowledgeGraphNeo4jMutationMock.mockReturnValue({
        mutate: vi.fn(),
        isPending: false,
        isSuccess: true,
        isError: false,
        data: {
          rootId: 'root:personal',
          recordsScanned: 2,
          linksScanned: 1,
          nodesWritten: 1,
          nodesUnchanged: 1,
          linksWritten: 1,
          linksUnchanged: 0,
          linksSkippedDangling: 0,
        },
      });

      renderGraphPane();
      selectPersonalRoot();
      await switchToNeo4j();

      expect(
        screen.getByTestId('mn-graph-neo4j-sync-stats').textContent,
      ).toContain('Records updated · 1 of 2');
    });
  });
});
