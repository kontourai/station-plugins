import type { ComponentType } from 'react';
import { CiGuardianWorkspace } from './CiGuardianWorkspace.js';
import './ci-guardian.css';

function CiGuardianPane() {
  return <CiGuardianWorkspace />;
}

export const components = {
  'ci-guardian-workspace': CiGuardianPane,
} satisfies Record<string, ComponentType>;

export default CiGuardianPane;
