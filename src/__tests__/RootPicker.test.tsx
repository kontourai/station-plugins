/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { RootPicker } from '../RootPicker';

const create = vi.fn();
const useKnowledgeRootsQueryMock = vi.fn();

// Only the hooks are doubled; the real SDK root-relevance filter decides
// which roots RootPicker offers.
vi.mock('@kontourai/station-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@kontourai/station-sdk')>()),
  useCreateKnowledgeRootMutation: () => ({ mutate: create }),
  useNavigation: () => ({ selectedProject: 'proj-a' }),
  useKnowledgeRootsQuery: () => useKnowledgeRootsQueryMock(),
}));

describe('RootPicker', () => {
  test('filters to personal roots plus the active project roots only', () => {
    useKnowledgeRootsQueryMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: [
        {
          id: 'root:personal',
          scope: { kind: 'personal' },
          displayName: 'Personal',
          adapterId: 'x',
          storeRoot: '/p',
          createdAt: '',
        },
        {
          id: 'root:proj-a',
          scope: { kind: 'project', projectSlug: 'proj-a' },
          displayName: 'Project A',
          adapterId: 'x',
          storeRoot: '/a',
          createdAt: '',
        },
        {
          id: 'root:proj-b',
          scope: { kind: 'project', projectSlug: 'proj-b' },
          displayName: 'Project B',
          adapterId: 'x',
          storeRoot: '/b',
          createdAt: '',
        },
      ],
    });

    render(<RootPicker value={null} onChange={() => {}} />);

    expect(screen.getByText(/Personal \(personal\)/)).toBeTruthy();
    expect(screen.getByText(/Project A \(project\)/)).toBeTruthy();
    expect(screen.queryByText(/Project B/)).toBeNull();
  });

  test('offers to create storage for a draft when the only folder is read only', () => {
    useKnowledgeRootsQueryMock.mockReturnValue({
      data: [
        {
          adapterId: 'markdown-folder',
          scope: { kind: 'personal' },
          id: 'readonly',
        },
        {
          adapterId: 'conversation-store',
          scope: { kind: 'personal' },
          id: 'conversations',
        },
      ],
    });
    const select = vi.fn();
    render(<RootPicker writable value={null} onChange={select} />);
    expect(create).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole('button', { name: 'Create and use personal store' }),
    );
    expect(create.mock.calls[0][0]).toEqual({
      scope: { kind: 'personal' },
      adapterId: 'kit-default-store',
    });
    const root = { id: 'personal', registrationId: 'new' };
    create.mock.calls[0][1].onSuccess(root);
    expect(select).toHaveBeenCalledWith('personal', root);
  });

  test('renders an error state honestly on query failure', () => {
    const refetch = vi.fn();
    useKnowledgeRootsQueryMock.mockReturnValue({
      refetch,
      isLoading: false,
      isError: true,
      error: new Error('network down'),
      data: undefined,
    });

    render(<RootPicker value={null} onChange={() => {}} />);

    expect(screen.getByRole('alert').textContent).toContain('network down');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refetch).toHaveBeenCalledOnce();
  });
});
