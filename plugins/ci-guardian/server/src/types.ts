import type { CiIncident } from '@kontourai/plumb/incident';
import type {
  IncidentLease,
  IncidentLeaseStatus,
  IncidentOutcome,
} from '@kontourai/plumb/lease';
import type {
  CiIncidentView,
  IncidentLeaseState,
  IncidentLeaseView,
  IncidentOutcomeView,
} from '../../src/types.js';

export type * from '../../src/types.js';

// Compile-time proof that the pane's structural views match plumb's types.
type Assert<T extends true> = T;
export type PlumbParity = [
  Assert<CiIncident extends CiIncidentView ? true : false>,
  Assert<IncidentLease extends IncidentLeaseView ? true : false>,
  Assert<IncidentOutcome extends IncidentOutcomeView ? true : false>,
  Assert<IncidentLeaseStatus['state'] extends IncidentLeaseState ? true : false>,
];

export function publicLease({ workerId, workerKind, expiresAt }: IncidentLease) {
  return { workerId, workerKind, expiresAt };
}
