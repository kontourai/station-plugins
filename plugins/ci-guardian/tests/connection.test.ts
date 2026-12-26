import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from 'vitest';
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
