import { usePluginSettingsQuery } from '@kontourai/station-sdk';
import type { ComponentType } from 'react';
import { CiGuardianWorkspace } from './CiGuardianWorkspace.js';
import './ci-guardian.css';

function CiGuardianPane() {
  const settings = usePluginSettingsQuery('ci-guardian');
  const value = settings.data?.values?.defaultRepository;
  const repository = typeof value === 'string' ? value.trim() : '';
  if (settings.isPending) return <p>Loading CI Guardian settings…</p>;
  return (
    <CiGuardianWorkspace key={repository} initialRepository={repository} />
  );
}

export const components = {
  'ci-guardian-workspace': CiGuardianPane,
} satisfies Record<string, ComponentType>;

export default CiGuardianPane;
