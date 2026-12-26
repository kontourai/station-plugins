import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { type CiIncident, parseCiIncident } from '@kontourai/plumb/incident';
import {
  FileIncidentLeaseStore,
  type IncidentLease,
} from '@kontourai/plumb/lease';
import type { UsageReceiptRecord } from './types.js';

const REPO_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

export interface SavedLeaseEntry {
  readonly repository: string;
  readonly episodeKey: string;
  readonly leaseToken: string;
  readonly workerId: string;
  readonly claimedAt: string;
  readonly expiresAt: string;
}

export interface LocalPullRequestFixture {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly author: string;
  readonly state: string;
  readonly branch: string;
  readonly createdAt: string;
  readonly mergedAt: string | null;
  readonly commitsTruncated?: boolean;
  readonly commits: readonly {
    readonly sha: string;
    readonly message: string;
    readonly committedAt: string | null;
    readonly parentCount: number;
  }[];
}

export interface LocalStateFile {
  readonly repositories?: readonly string[];
  readonly incidents?: readonly CiIncident[];
  readonly pullRequests?: Readonly<
    Record<string, readonly LocalPullRequestFixture[]>
  >;
}

export function validateRepository(value: string): string {
  const trimmed = value.trim();
  if (!REPO_PATTERN.test(trimmed)) {
    throw new Error(
      `Repository must be in "owner/repo" format, got ${JSON.stringify(value)}`,
    );
  }
  const [owner, repo] = trimmed.split('/');
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    throw new Error(`Repository contains an invalid segment: ${trimmed}`);
  }
  return trimmed;
}

function leaseKey(repository: string, episodeKey: string): string {
  return `${repository}\0${episodeKey}`;
}

function writeJsonAtomic(filePath: string, value: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, filePath);
}

export class LocalGuardianState {
  readonly dataDir: string;
  private readonly leasesPath: string;
  private readonly localStatePath: string;
  private readonly defaultUsagePath: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.leasesPath = join(dataDir, 'active-leases.json');
    this.localStatePath = join(dataDir, 'local-state.json');
    this.defaultUsagePath = join(dataDir, 'usage-receipts.json');
  }

  private readLeaseMap(): Record<string, SavedLeaseEntry> {
    if (!existsSync(this.leasesPath)) return {};
    try {
      const parsed = JSON.parse(readFileSync(this.leasesPath, 'utf8'));
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, SavedLeaseEntry>)
        : {};
    } catch {
      return {};
    }
  }

  saveLease(repository: string, lease: IncidentLease): void {
    const map = this.readLeaseMap();
    map[leaseKey(repository, lease.episodeKey)] = {
      repository,
      episodeKey: lease.episodeKey,
      leaseToken: lease.leaseToken,
      workerId: lease.workerId,
      claimedAt: lease.claimedAt,
      expiresAt: lease.expiresAt,
    };
    writeJsonAtomic(this.leasesPath, map);
  }

  getSavedLease(
    repository: string,
    episodeKey: string,
  ): SavedLeaseEntry | null {
    const map = this.readLeaseMap();
    return map[leaseKey(repository, episodeKey)] ?? null;
  }

  removeSavedLease(repository: string, episodeKey: string): void {
    const map = this.readLeaseMap();
    const key = leaseKey(repository, episodeKey);
    if (!(key in map)) return;
    delete map[key];
    writeJsonAtomic(this.leasesPath, map);
  }

  leaseStoreForRepo(
    repository: string,
    now: () => Date,
  ): FileIncidentLeaseStore {
    const safeRepo = validateRepository(repository).replace('/', '__');
    const dir = join(this.dataDir, 'leases', safeRepo);
    mkdirSync(dir, { recursive: true });
    return new FileIncidentLeaseStore({ directory: dir, now });
  }

  readLocalState(): LocalStateFile {
    if (!existsSync(this.localStatePath)) return {};
    try {
      const parsed = JSON.parse(
        readFileSync(this.localStatePath, 'utf8'),
      ) as LocalStateFile;
      const validIncidents: CiIncident[] = [];
      for (const raw of parsed.incidents ?? []) {
        try {
          validIncidents.push(parseCiIncident(raw));
        } catch {
          // Ignore malformed local fixture rows rather than crashing status reads.
        }
      }
      return {
        repositories: Array.isArray(parsed.repositories)
          ? parsed.repositories
          : undefined,
        incidents: validIncidents,
        pullRequests: parsed.pullRequests,
      };
    } catch {
      return {};
    }
  }

  readUsageReceipts(repository: string): UsageReceiptRecord[] {
    const targetPath = this.defaultUsagePath;
    if (!existsSync(targetPath)) return [];
    try {
      const parsed = JSON.parse(readFileSync(targetPath, 'utf8'));
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.receipts)
          ? parsed.receipts
          : [];
      const records: UsageReceiptRecord[] = [];
      for (const item of list) {
        if (typeof item?.repository !== 'string' || item.repository.toLowerCase() !== repository.toLowerCase()) continue;
        const buildTurns = item.buildTurns;
        const postOpenTurns = item.postOpenTurns;
        if (
          !Number.isSafeInteger(item.prNumber) || item.prNumber <= 0 ||
          !Number.isSafeInteger(buildTurns) ||
          !Number.isSafeInteger(postOpenTurns) ||
          buildTurns < 0 ||
          postOpenTurns < 0
        ) {
          continue;
        }
        records.push({
          ...(typeof item.prNumber === 'number'
            ? { prNumber: item.prNumber }
            : {}),
          ...(typeof item.branch === 'string' && item.branch.trim()
            ? { branch: item.branch.trim() }
            : {}),
          buildTurns,
          postOpenTurns,
        });
      }
      return records;
    } catch {
      return [];
    }
  }
}
