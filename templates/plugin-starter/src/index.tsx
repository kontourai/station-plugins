import { useNavigation, useOperatingStateQuery } from '@kontourai/station-sdk';

function Snapshot() {
  const { selectedProject } = useNavigation();
  const { data, error, refetch, isLoading } =
    useOperatingStateQuery(selectedProject);
  if (!selectedProject) return <p>Open this layout in a project.</p>;
  if (isLoading) return <p role="status">Loading tasks…</p>;
  if (error || !data)
    return (
      <button type="button" onClick={() => void refetch()}>
        Retry loading tasks
      </button>
    );
  return (
    <section style={{ padding: 'var(--k-space-5)' }}>
      <h2>{selectedProject}</h2>
      <p>Builder tasks in this project · {data.processes?.length ?? 0}</p>
    </section>
  );
}

export const components = { 'starter-summary': Snapshot };
export default Snapshot;
