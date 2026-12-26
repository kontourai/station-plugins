import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  type AgentPluginManifestReport,
  parseAgentPluginManifest,
} from '@kontourai/station-shared/agent-plugin-manifest';
import { describe, expect, it } from 'vitest';
import { VERSION } from '../server/src/server.js';
import { AGENT, AGENT_ID, TOOL_PREFIX } from '../src/api.js';
import { components } from '../src/index.js';

const PLUGIN_DIR = resolve(import.meta.dirname, '..');
const REPO_ROOT = resolve(PLUGIN_DIR, '../..');

function readJson<T = Record<string, unknown>>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

describe('plugins/ci-guardian manifest, hash, and packaging parity', () => {
  it('validates plugin.json through parseAgentPluginManifest with zero errors or warnings', () => {
    const manifestDoc = readJson(join(PLUGIN_DIR, 'plugin.json'));
    const reports: AgentPluginManifestReport[] = [];
    const parsed = parseAgentPluginManifest(manifestDoc, (report) =>
      reports.push(report),
    );
    expect(reports).toEqual([]);
    expect(parsed?.manifest.name).toBe('ci-guardian');
    expect(parsed?.manifest.version).toBe('1.1.0');
    expect(parsed?.stationExtension?.entrypoint).toBe('./src/index.tsx');
    expect(parsed?.stationExtension?.permissions).toEqual([
      'navigation.dock',
      'tools.invoke',
      'agents.invoke',
    ]);
    expect(parsed?.stationExtension?.workspacePanes?.[0]).toMatchObject({
      renderer: {
        kind: 'plugin-component',
        name: 'ci-guardian-workspace',
      },
    });
  });

  it('maintains server-id hash, tool-prefix, renderer, agent, skills, and zero-install parity', () => {
    const plugin = readJson<{
      name: string;
      version: string;
      extensions: {
        'io.kontourai.station': {
          agents: Array<{ slug: string; source: string }>;
          workspacePanes: Array<{ renderer: { name: string } }>;
        };
      };
    }>(join(PLUGIN_DIR, 'plugin.json'));
    const mcp = readJson<{
      mcpServers: Record<
        string,
        {
          type: string;
          command: string;
          args: string[];
          env?: Record<string, string>;
        }
      >;
    }>(join(PLUGIN_DIR, 'mcp.json'));
    const agent = readJson<{
      tools: { mcpServers: string[]; autoApprove: string[]; mcpMode: string };
    }>(join(PLUGIN_DIR, 'agents/ci-guardian/agent.json'));
    const pkg = readJson<{
      version: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      files: string[];
    }>(join(PLUGIN_DIR, 'package.json'));

    expect(pkg.version).toBe(plugin.version);
    expect(VERSION).toBe(plugin.version);

    const station = plugin.extensions['io.kontourai.station'];
    expect(Object.keys(components)).toEqual([
      station.workspacePanes[0].renderer.name,
    ]);
    expect(station.agents).toEqual([
      { slug: 'ci-guardian', source: './agents/ci-guardian/agent.json' },
    ]);
    expect(AGENT).toBe(`${plugin.name}:${station.agents[0].slug}`);
    expect(AGENT_ID).toBe(station.agents[0].slug);

    const serverNames = Object.keys(mcp.mcpServers);
    expect(serverNames).toEqual(['ci-guardian']);
    const [serverName] = serverNames;
    const expectedServerId = `agent-plugin-${createHash('sha256')
      .update(`${plugin.name}\0${serverName}`)
      .digest('hex')
      .slice(0, 24)}`;

    expect(TOOL_PREFIX).toBe(`${expectedServerId}_`);
    expect(agent.tools.mcpServers).toEqual([expectedServerId]);
    expect(agent.tools.mcpMode).toBe('add');
    expect(mcp.mcpServers[serverName]).toMatchObject({
      type: 'stdio',
      command: 'node',
      args: ['${PLUGIN_ROOT}/server/ci-guardian-mcp.mjs'],
      env: { CI_GUARDIAN_DATA_DIR: '${PLUGIN_DATA}' },
    });

    const autoApproved = [...agent.tools.autoApprove].sort();
    expect(autoApproved).toEqual([
      `${TOOL_PREFIX}ci_guardian_landing_tax`,
      `${TOOL_PREFIX}ci_guardian_status`,
    ]);
    expect(autoApproved).not.toContain(`${TOOL_PREFIX}ci_guardian_claim`);
    expect(autoApproved).not.toContain(`${TOOL_PREFIX}ci_guardian_release`);

    // Zero-install runtime packaging: no runtime dependencies, prebuilt server included.
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(pkg.devDependencies ?? {}).toEqual({});
    expect(pkg.files).toContain('server/ci-guardian-mcp.mjs');
    expect(existsSync(join(PLUGIN_DIR, 'server/ci-guardian-mcp.mjs'))).toBe(
      true,
    );
    expect(
      existsSync(join(PLUGIN_DIR, 'server/THIRD_PARTY_NOTICES.md')),
    ).toBe(true);

    for (const skillName of ['triage-main-failure', 'remediate-trunk']) {
      const skillPath = join(PLUGIN_DIR, 'skills', skillName, 'SKILL.md');
      expect(existsSync(skillPath)).toBe(true);
      const body = readFileSync(skillPath, 'utf8');
      expect(body).toContain(`name: ${skillName}`);
      expect(body).toMatch(/^---[\s\S]*description:/);
    }
  });

  it('matches the Kontour default catalog listing and manifest entries', () => {
    const plugin = readJson<{ name: string; version: string }>(
      join(PLUGIN_DIR, 'plugin.json'),
    );
    const listings = readJson<{
      plugins: Array<{ id: string; version: string; source: string }>;
    }>(join(REPO_ROOT, 'distributions/kontour-default/listings.json'));
    const manifest = readJson<{
      plugins: Array<{
        id: string;
        version: string;
        source: string;
        showcase?: { cover?: string };
      }>;
    }>(join(REPO_ROOT, 'distributions/kontour-default/manifest.json'));

    const expectedSource = `https://github.com/kontourai/station-plugins.git#${plugin.name}-v${plugin.version}`;
    const listing = listings.plugins.find((row) => row.id === plugin.name);
    const compiled = manifest.plugins.find((row) => row.id === plugin.name);

    expect(listing).toMatchObject({
      id: plugin.name,
      version: plugin.version,
      source: expectedSource,
    });
    expect(compiled).toMatchObject({
      id: plugin.name,
      version: plugin.version,
      source: expectedSource,
    });
    expect(compiled?.showcase?.cover).toBeTruthy();
  });
});
