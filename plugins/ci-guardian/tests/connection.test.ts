import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from 'vitest';
import { computeLandingTaxReport, isMergeMainCommit } from '../server/src/landing-tax.js';
import { readConnection } from '../server/src/connection.js';
import { depsFromEnv } from '../server/src/server.js';

it('requires opt-in before accessing a selected account and rejects invalid repository scope first', () => {
  const dir = mkdtempSync(join(tmpdir(), 'guardian-account-'));
  try {
    const lookup = vi.fn(() => 'test-only');
    expect(readConnection(dir, lookup)).toBeUndefined();
    const offline = depsFromEnv({
      PLUGIN_DATA: dir,
      GH_TOKEN: 'ignored',
      CI_GUARDIAN_GITHUB_API_URL: 'https://example.invalid',
    });
    expect(offline.githubToken).toBeUndefined();
    expect(offline.githubApiUrl).toBe('https://api.github.com');
    const configure = (repositories: string[]) =>
      writeFileSync(
        join(dir, 'github-cli.json'),
        JSON.stringify({ account: 'test-user', repositories }),
        { mode: 0o600 },
      );
    configure([]);
    expect(() => readConnection(dir, lookup)).toThrow();
    configure(['owner/..']);
    expect(() => readConnection(dir, lookup)).toThrow();
    expect(lookup).not.toHaveBeenCalled();
    configure(['owner/repo']);
    expect(readConnection(dir, lookup)?.repositories).toEqual(['owner/repo']);
    expect(lookup).toHaveBeenCalledWith('test-user');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('counts only merge commits whose subject names the main branch', () => {
  expect(isMergeMainCommit("Merge branch 'main' into feature", 2)).toBe(true);
  expect(isMergeMainCommit("Merge branch 'mainland' into feature", 2)).toBe(false);
  expect(isMergeMainCommit("Merge branch 'other' into feature", 2)).toBe(false);
  expect(isMergeMainCommit("Merge branch 'main' into feature", 1)).toBe(false);
});

it('leaves zero and ambiguous turn denominators unmeasured', () => {
  const pr = {
    number: 1, branch: 'one', title: 'test', url: '', author: 'test', state: 'open',
    createdAt: new Date(0).toISOString(), mergedAt: null, commits: [],
  };
  const item = { prNumber: 1, buildTurns: 2, postOpenTurns: 1 };
  for (const usageReceipts of [[item, item], [{ ...item, buildTurns: 0, postOpenTurns: 0 }]]) {
    const report = computeLandingTaxReport({
      source: 'github', repository: 'owner/repo', pullRequests: [pr],
      checkedAt: new Date().toISOString(), usageReceipts,
    });
    expect(report.usageReceiptsJoined).toBe(0);
    expect(report.averageTurnLandingTaxPct).toBeNull();
  }
});
