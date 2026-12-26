import { execFileSync } from 'node:child_process';
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { validateRepository } from './store.js';

function selectedAccountToken(account: string): string {
  const env: NodeJS.ProcessEnv = { ...process.env, GH_PROMPT_DISABLED: '1' };
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  try {
    return execFileSync(
      'gh',
      ['auth', 'token', '--hostname', 'github.com', '--user', account],
      {
        env,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 5000,
        maxBuffer: 8192,
        windowsHide: true,
      },
    ).trim();
  } catch {
    throw new Error(
      'Cannot read the selected github.com login. Check gh auth status and restart Station.',
    );
  }
}

// Installed servers only use a local, explicit opt-in. No MCP input or pane
// setting can choose a login, a subprocess, or an alternate GitHub host.
export function readConnection(
  dataDir: string,
  getToken = selectedAccountToken,
) {
  let fd: number;
  try {
    fd = openSync(
      join(dataDir, 'github-cli.json'),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error('Cannot open the CI Guardian GitHub CLI configuration.');
  }
  try {
    const info = fstatSync(fd);
    if (
      !info.isFile() ||
      info.size > 8192 ||
      (process.getuid &&
        (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))
    ) {
      throw new Error('Expected a private, owner-only github-cli.json file.');
    }
    const config = JSON.parse(readFileSync(fd, 'utf8'));
    if (
      typeof config?.account !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{0,38}$/i.test(config.account) ||
      !Array.isArray(config.repositories) ||
      !config.repositories.length ||
      config.repositories.length > 50
    )
      throw new Error('Expected a GitHub account and 1–50 repositories.');
    const repositories: string[] = config.repositories.map((repo: string) =>
      validateRepository(repo),
    );
    const token = getToken(config.account);
    if (!token) throw new Error('GitHub CLI returned no credential.');
    return { repositories, token };
  } finally {
    closeSync(fd);
  }
}
