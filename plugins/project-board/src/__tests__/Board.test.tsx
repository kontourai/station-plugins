/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import Board from '../index';

const host = vi.hoisted(() => ({
  selectedProject: 'alpha' as string | null,
  navigate: vi.fn(),
  setProject: vi.fn(),
  query: vi.fn(),
}));
vi.mock('@kontourai/station-sdk', () => ({
  useNavigation: () => host,
  useOperatingStateQuery: host.query,
}));

beforeEach(() => {
  host.selectedProject = 'alpha';
  host.query.mockReturnValue({
    data: {
      processes: [
        {
          id: 'station:repo:alpha:review',
          label: 'Document sign-off',
          currentStep: 'Review',
          blockedReason: 'Needs release notes',
        },
        {
          id: 'station:repo:alpha:ship',
          label: 'Release notes',
          status: 'in_progress',
          percentComplete: 60,
        },
        {
          id: 'station:repo:beta:other',
          label: 'Foreign task',
          status: 'completed',
        },
      ],
      gates: [
        { processRef: { id: 'station:repo:alpha:ship' }, status: 'failed' },
      ],
    },
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const click = (name: RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));

test('filtering combines stage, gate and text, then clears back to every task', () => {
  render(<Board />);
  expect(host.query).toHaveBeenCalledWith('alpha');
  expect(screen.getByText('3 tasks')).toBeTruthy();
  click(/Needs attention 2/);
  expect(screen.queryByText('Foreign task')).toBeNull();
  expect(screen.getByText('1 blocked')).toBeTruthy();
  expect(screen.getByRole('progressbar').getAttribute('value')).toBe('60');
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'release notes' },
  });
  click(/Verify 1/);
  expect(screen.getByText('Needs release notes')).toBeTruthy();
  expect(screen.queryByText('Release notes')).toBeNull();
  click(/Clear filters/);
  expect(document.activeElement).toBe(screen.getByRole('searchbox'));
  expect(screen.getByText('3 tasks')).toBeTruthy();
});
test('opens only tasks bound to the current project', () => {
  render(<Board />);
  click(/Document sign-off/);
  expect(host.navigate).toHaveBeenCalledWith('/projects/alpha', {
    task: 'review',
  });
  click(/Foreign task/);
  expect(host.setProject).toHaveBeenCalledWith('alpha');
  expect(host.navigate).toHaveBeenCalledTimes(1);
});
test('switching projects resets filters and missing context never starts a query', () => {
  host.selectedProject = null;
  const view = render(<Board />);
  expect(host.query).not.toHaveBeenCalled();
  host.selectedProject = 'alpha';
  view.rerender(<Board />);
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'nonexistent' },
  });
  expect(screen.getByText('No matching tasks')).toBeTruthy();
  host.selectedProject = 'beta';
  view.rerender(<Board />);
  expect(host.query).toHaveBeenLastCalledWith('beta');
  expect(screen.getByText('3 tasks')).toBeTruthy();
});
test('shows loading, an actionable error and a genuinely empty project separately', () => {
  const refetch = vi.fn();
  host.query.mockReturnValue({ isLoading: true });
  const view = render(<Board />);
  expect(screen.getByRole('status').textContent).toMatch(/Loading/);
  host.query.mockReturnValue({ error: new Error('Unavailable'), refetch });
  view.rerender(<Board />);
  click(/Retry/);
  expect(refetch).toHaveBeenCalledOnce();
  host.query.mockReturnValue({ data: { processes: [] } });
  view.rerender(<Board />);
  expect(screen.getByText('No Builder tasks yet')).toBeTruthy();
});

test('Station verification work appears under Verify and terminal status wins', () => {
  const processes = [
    {
      id: 'run-check',
      label: 'Check the build',
      currentStep: 'verification',
      status: 'running',
    },
    {
      id: 'run-complete',
      label: 'Finished check',
      currentStep: 'verification',
      status: 'completed',
    },
  ];
  host.query.mockReturnValue({ data: { processes } });
  render(<Board />);
  click(/Verify 1/);
  expect(screen.getByText('Check the build')).toBeTruthy();
  expect(screen.queryByText('Finished check')).toBeNull();
  expect(processes[0].currentStep).toBe('verification');
  click(/Done 1/);
  expect(screen.getByText('Finished check')).toBeTruthy();
});
