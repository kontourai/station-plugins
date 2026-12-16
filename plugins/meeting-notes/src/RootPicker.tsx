/**
 * Root picker: the person's manual choice between personal and project roots.
 * Consumes the K4 `useKnowledgeRootsQuery` hook (`@kontourai/station-sdk`)
 * rather than forking a fetch of `/api/knowledge/roots`, and never selects a
 * root on the person's behalf.
 *
 * The relevant-root filter lives in `./roots.ts`, shared with `AskPane.tsx`.
 */
import type { KnowledgeStoreRoot } from '@kontourai/station-contracts/knowledge-store';
import {
  useCreateKnowledgeRootMutation,
  useKnowledgeRootsQuery,
  useNavigation,
} from '@kontourai/station-sdk';
import { isRelevantRoot } from './roots';
import { ErrorState, Skeleton } from './state';

export interface RootPickerProps {
  writable?: boolean;
  value: string | null;
  onChange: (rootId: string, root: KnowledgeStoreRoot) => void;
}

export function CreateStore({
  onChange,
}: {
  onChange?: RootPickerProps['onChange'];
}) {
  const create = useCreateKnowledgeRootMutation();
  return (
    <div className="mn-store">
      <strong>Choose where to save notes</strong>
      <p>
        Create a personal Knowledge store on this Station. Nothing is imported.
      </p>
      <button
        type="button"
        className="button button--secondary"
        disabled={create.isPending}
        onClick={() =>
          create.mutate(
            { scope: { kind: 'personal' }, adapterId: 'kit-default-store' },
            { onSuccess: (root) => onChange?.(root.id, root) },
          )
        }
      >
        {create.isPending
          ? 'Creating…'
          : onChange
            ? 'Create and use personal store'
            : 'Create personal store'}
      </button>
      {create.isError && <p role="alert">{create.error.message}</p>}
    </div>
  );
}

export function RootPicker({ value, onChange, writable }: RootPickerProps) {
  const navigation = useNavigation();
  const selectedProject = navigation.selectedProject ?? null;
  const rootsQuery = useKnowledgeRootsQuery();

  if (rootsQuery.isLoading) {
    return (
      <div className="mn-root-picker" data-testid="mn-root-picker-loading">
        <Skeleton variant="line" className="mn-root-picker__skeleton" />
      </div>
    );
  }

  if (rootsQuery.isError) {
    return (
      <ErrorState
        title="Could not load Knowledge stores"
        action={
          <button
            type="button"
            className="button button--secondary"
            onClick={() => void rootsQuery.refetch()}
          >
            Retry
          </button>
        }
        description={
          rootsQuery.error instanceof Error
            ? rootsQuery.error.message
            : String(rootsQuery.error)
        }
      />
    );
  }

  const roots = (rootsQuery.data ?? []).filter(
    (root) =>
      isRelevantRoot(root, selectedProject) &&
      (!writable ||
        (root.adapterId !== 'markdown-folder' &&
          root.adapterId !== 'conversation-store' &&
          !('readPolicy' in root && root.readPolicy))),
  );

  if (roots.length === 0) {
    return <CreateStore onChange={onChange} />;
  }

  const selected = roots.find((root) => root.id === value);
  const scope = writable && selected?.scope.kind;
  return (
    <div className="mn-field">
      <label className="mn-field__label" htmlFor="mn-root-select">
        {writable ? 'Save location' : 'Knowledge store'}
      </label>
      <select
        id="mn-root-select"
        data-testid="mn-root-select"
        aria-describedby={scope ? 'mn-save-scope' : undefined}
        className="mn-select"
        value={value ?? ''}
        onChange={(event) => {
          const root = roots.find(
            (candidate) => candidate.id === event.target.value,
          );
          if (root) onChange(root.id, root);
        }}
      >
        <option value="" disabled>
          Choose a store
        </option>
        {roots.map((root) => (
          <option key={root.id} value={root.id}>
            {root.displayName} (
            {root.scope.kind === 'personal' ? 'personal' : 'project'})
          </option>
        ))}
      </select>
      {scope && (
        <small id="mn-save-scope" role="status">
          {scope === 'project'
            ? 'Anyone with access to this Project store can read the full transcript and any compiled notes.'
            : 'Saves to the Station operator’s personal store. Nothing is shared with a Project.'}
        </small>
      )}
    </div>
  );
}
