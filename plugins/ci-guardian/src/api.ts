import { callTool } from '@kontourai/station-sdk';
import type {
  GuardianClaimResult,
  GuardianOutcomeInput,
  GuardianReleaseResult,
  GuardianStatusReport,
  LandingTaxReport,
} from './types.js';

/** Plugin-qualified agent id used to verify the host catalog entry. */
export const AGENT = 'ci-guardian:ci-guardian';
/** Clean agent slug accepted by `callTool`. */
export const AGENT_ID = 'ci-guardian';
/** Station names plugin MCP servers `agent-plugin-<sha256(plugin \0 server)[:24]>`. */
export const TOOL_PREFIX = 'agent-plugin-7b2a5e81b956605494982954_';

export interface StatusInput {
  readonly repository?: string;
  readonly repositories?: readonly string[];
  readonly includeMainRun?: boolean;
  readonly includeResolved?: boolean;
}

export interface ClaimInput {
  readonly repository: string;
  readonly episodeKey: string;
  readonly workerKind?: string;
  readonly ttlSeconds?: number;
}

export interface ReleaseInput {
  readonly repository: string;
  readonly episodeKey: string;
  readonly outcome?: GuardianOutcomeInput;
  readonly summary?: string;
  readonly prUrl?: string;
  readonly fixSha?: string;
  readonly reason?: string;
}

export interface LandingTaxInput {
  readonly repository: string;
  readonly limit?: number;
  readonly state?: 'closed' | 'open' | 'all';
}

export interface CiGuardianApi {
  status(input?: StatusInput): Promise<GuardianStatusReport>;
  claim(input: ClaimInput): Promise<GuardianClaimResult>;
  release(input: ReleaseInput): Promise<GuardianReleaseResult>;
  landingTax(input: LandingTaxInput): Promise<LandingTaxReport>;
}

async function invokeTool<T>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const result = await callTool(AGENT_ID, `${TOOL_PREFIX}${name}`, args);
  if (typeof result === 'string') {
    throw new Error(result);
  }
  return result as T;
}

async function invokeStrictTool<T>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const result = await invokeTool<T & { refused?: boolean; message?: string }>(
    name,
    args,
  );
  if (result && typeof result === 'object' && result.refused === true) {
    throw new Error(String(result.message ?? 'Request refused'));
  }
  return result;
}

export function stationApi(): CiGuardianApi {
  return {
    status: (input = {}) =>
      invokeStrictTool<GuardianStatusReport>('ci_guardian_status', {
        ...(input.repository ? { repository: input.repository } : {}),
        ...(input.repositories
          ? { repositories: [...input.repositories] }
          : {}),
        ...(input.includeMainRun ? { includeMainRun: true } : {}),
        ...(input.includeResolved !== undefined
          ? { includeResolved: input.includeResolved }
          : {}),
      }),
    claim: (input) =>
      invokeTool<GuardianClaimResult>('ci_guardian_claim', {
        repository: input.repository,
        episodeKey: input.episodeKey,
        workerKind: input.workerKind ?? 'local-station',
        ...(input.ttlSeconds ? { ttlSeconds: input.ttlSeconds } : {}),
      }),
    release: (input) =>
      invokeTool<GuardianReleaseResult>('ci_guardian_release', {
        repository: input.repository,
        episodeKey: input.episodeKey,
        ...(input.outcome ? { outcome: input.outcome } : {}),
        ...(input.summary ? { summary: input.summary } : {}),
        ...(input.prUrl ? { prUrl: input.prUrl } : {}),
        ...(input.fixSha ? { fixSha: input.fixSha } : {}),
        ...(input.reason ? { reason: input.reason } : {}),
      }),
    landingTax: (input) =>
      invokeStrictTool<LandingTaxReport>('ci_guardian_landing_tax', {
        repository: input.repository,
        ...(input.limit ? { limit: input.limit } : {}),
        ...(input.state ? { state: input.state } : {}),
      }),
  };
}
