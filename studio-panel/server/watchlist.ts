/**
 * Pinned GitHub Watchlist ingestion adapter implementing WatchlistReader.
 *
 * Clean Architecture boundary (Humble Object):
 * - Intersects studio-brain/github_watchlist.json (v1) with compiled repo/path/license policies.
 * - Reads only HTTPS GET endpoints on api.github.com (commits/HEAD, license, trees, contents).
 * - Never follows redirects, never executes remote content, and discards ATN bytes after hash verification.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  COMMIT_SHA_REGEX,
  extractInertJsonTags,
  extractInertMarkdownTags,
  hasDuplicateJsonKeys,
  isSafeWatchlistPath,
  makeResearchError,
  sanitizeText,
  validateWatchlistConfigV1,
  type StagedCandidate,
  type TechniqueTag,
  type WatchlistConfigV1,
} from './researchPolicy.js';
import {
  canonicalDigest,
  defaultClock,
  type ClockPort,
  type WatchlistReader,
  type WatchlistSyncRunResult,
} from './researchScout.js';
import type { FetchLike } from './searchProvider.js';

export const GITHUB_API_BASE = 'https://api.github.com';
export const WATCHLIST_POLICY_VERSION = 'watchlist-v1';

export const MAX_TREE_BYTES = 8 * 1024 * 1024; // 8 MiB per repo
export const MAX_MD_JSON_BYTES = 128 * 1024; // 128 KiB decoded MD/JSON
export const MAX_ATN_BYTES = 400 * 1024; // 400 KiB decoded ATN
export const MAX_AGGREGATE_BYTES = 2 * 1024 * 1024; // 2 MiB aggregate payload
export const MAX_FILES_PER_RUN = 32;
export const WATCHLIST_CONCURRENCY = 2;
export const PER_CALL_TIMEOUT_MS = 5_000;
export const RETRY_JITTER_MIN_MS = 100;
export const RETRY_JITTER_MAX_MS = 250;

export interface CompiledRepoPolicy {
  readonly repo: string;
  readonly expectedLicense: string;
  readonly allowedSpdx: readonly string[];
  readonly licenseFilePath?: string;
  readonly allowedPaths: readonly string[];
}

export interface PinnedAtnRecord {
  readonly bytes: number;
  readonly sha256: string;
  readonly tag: TechniqueTag;
}

/**
 * Exact compiled allowlist of the nine reviewed repositories from research.md.
 * Config files may narrow this set, never expand it.
 */
export const COMPILED_WATCHLIST_POLICY: Readonly<Record<string, CompiledRepoPolicy>> = Object.freeze({
  'adobe/skills': Object.freeze({
    repo: 'adobe/skills',
    expectedLicense: 'Apache-2.0',
    allowedSpdx: Object.freeze(['Apache-2.0']),
    allowedPaths: Object.freeze([
      'README.md',
      'plugins/creative-cloud/adobe-for-creativity/skills/adobe-stock-search-and-license/SKILL.md',
    ]),
  }),
  'higgsfield-ai/skills': Object.freeze({
    repo: 'higgsfield-ai/skills',
    expectedLicense: 'MIT',
    allowedSpdx: Object.freeze(['MIT']),
    allowedPaths: Object.freeze([
      'README.md',
      'higgsfield-brandkit/SKILL.md',
    ]),
  }),
  'alisaitteke/photoshop-mcp': Object.freeze({
    repo: 'alisaitteke/photoshop-mcp',
    expectedLicense: 'MIT',
    allowedSpdx: Object.freeze(['MIT']),
    allowedPaths: Object.freeze([
      'README.md',
      'skills/photoshop-recipes/SKILL.md',
    ]),
  }),
  'francisanderson/photoshop-mcp': Object.freeze({
    repo: 'francisanderson/photoshop-mcp',
    expectedLicense: 'MIT',
    allowedSpdx: Object.freeze(['MIT']),
    allowedPaths: Object.freeze(['README.md']),
  }),
  'Immersive-Media-Technologies/photoshop-mcp-imt': Object.freeze({
    repo: 'Immersive-Media-Technologies/photoshop-mcp-imt',
    expectedLicense: 'Apache-2.0',
    allowedSpdx: Object.freeze(['Apache-2.0']),
    allowedPaths: Object.freeze(['README.md']),
  }),
  'mikechambers/adb-mcp': Object.freeze({
    repo: 'mikechambers/adb-mcp',
    expectedLicense: 'MIT',
    allowedSpdx: Object.freeze(['MIT']),
    allowedPaths: Object.freeze(['README.md']),
  }),
  'storytold/photocraft': Object.freeze({
    repo: 'storytold/photocraft',
    expectedLicense: 'MIT OR Apache-2.0',
    allowedSpdx: Object.freeze(['MIT OR Apache-2.0', 'NOASSERTION']),
    allowedPaths: Object.freeze(['README.md']),
  }),
  'sbaril/Photoshop-Scripts': Object.freeze({
    repo: 'sbaril/Photoshop-Scripts',
    expectedLicense: 'MIT',
    allowedSpdx: Object.freeze(['MIT']),
    allowedPaths: Object.freeze([
      'README.md',
      'Actions/Dimension-v01.atn',
      'Actions/Firefly-Actions.atn',
      'Actions/Frequency-Separation.atn',
      'Actions/Generative-Upscale-Bypass-4096px-Limit/Generative-Upscale-Bypass-4096px-Limit.atn',
      'Actions/Generative-Upscale-Bypass-4096px-Limit/Generative-Upscale-Bypass-4K-Limit-Topaz.atn',
      'Actions/Harmonize-Enhancement.atn',
      'Actions/Photo-v01.atn',
      'Actions/Quick-Object-Extraction.atn',
    ]),
  }),
  'bjango/Bjango-Actions': Object.freeze({
    repo: 'bjango/Bjango-Actions',
    expectedLicense: 'BSD-3-Clause',
    allowedSpdx: Object.freeze(['BSD-3-Clause', 'NOASSERTION']),
    licenseFilePath: 'Help/License.md',
    allowedPaths: Object.freeze([
      'Readme.md',
      'Bjango Actions.atn',
      'Bjango Adjustment Actions.atn',
      'Bjango Scale Actions.atn',
    ]),
  }),
});

/**
 * Exact pinned ATN digests and sizes for watchlist repositories from research.md.
 * Unknown hashes or sizes stay rejected.
 */
const LICENSE_BLOBS: Readonly<Record<string, string>> = Object.freeze({
  "adobe/skills": "261eeb9e9f8b2b4b0d119366dda99c6fd7d35c64",
  "higgsfield-ai/skills": "54beb798b4f27237d27c03ba8c85d41d1ff15890",
  "alisaitteke/photoshop-mcp": "58cb28a2f03a3a7e01badb5e4b2c14e41b3a005a",
  "francisanderson/photoshop-mcp": "1921e07bb4df486e8d41912b9e85a094b3d99909",
  "Immersive-Media-Technologies/photoshop-mcp-imt": "d645695673349e3947e8e5ae42332d0ac3164cd7",
  "mikechambers/adb-mcp": "328cfab36c9252e30d33b5647da42f51ded684d5",
  "storytold/photocraft": "f433b1a53f5b830a205fd2df78e2b34974656c7b",
  "sbaril/Photoshop-Scripts": "3860f09fceaf93c07abd8ab4ccb6454400db383b",
  "bjango/Bjango-Actions": "46064f6f4153c7d69605332634991b8e68d48f63"
});

export const PINNED_ATN_INVENTORY: Readonly<Record<string, PinnedAtnRecord>> = Object.freeze({
  'bjango/Bjango-Actions:Bjango Actions.atn': Object.freeze({
    bytes: 29960,
    sha256: '3401a0d51699c8c9b19b3b228078ed7adc21385250b6bf23c1b5ea57662cd19f',
    tag: 'editorial-layout',
  }),
  'bjango/Bjango-Actions:Bjango Adjustment Actions.atn': Object.freeze({
    bytes: 2753,
    sha256: 'b240cd0aa441071fbdba2898f3f6c72f1e1be2117a8c80f673d937ecae65510c',
    tag: 'palette-inspiration',
  }),
  'bjango/Bjango-Actions:Bjango Scale Actions.atn': Object.freeze({
    bytes: 17573,
    sha256: 'f35e6109187fcab10a08d64a5eb58e147678643d4bd3225c43e6d80e00499da5',
    tag: 'carousel-grid',
  }),
  'sbaril/Photoshop-Scripts:Actions/Dimension-v01.atn': Object.freeze({
    bytes: 7469,
    sha256: '057374895b523bc1b9bf1f7a7b4fcd1bf4e66467fd783d8dc667a9a15b8939fe',
    tag: 'editorial-layout',
  }),
  'sbaril/Photoshop-Scripts:Actions/Firefly-Actions.atn': Object.freeze({
    bytes: 48944,
    sha256: '9b8ae4c7f0ebf103f9f45f1c051dffdfb67fc9c083d291be9c29b740023d85f2',
    tag: 'editorial-layout',
  }),
  'sbaril/Photoshop-Scripts:Actions/Frequency-Separation.atn': Object.freeze({
    bytes: 5022,
    sha256: '56ea2003be73018b81dfee524e0a5bc3c31b5b110045430793e2dd03406e66a3',
    tag: 'frequency-separation',
  }),
  'sbaril/Photoshop-Scripts:Actions/Generative-Upscale-Bypass-4096px-Limit/Generative-Upscale-Bypass-4096px-Limit.atn': Object.freeze({
    bytes: 324395,
    sha256: '7e1dd8db08e98b74020fd61bc20cfecb25100062a723c4367de4eaa903ea1e29',
    tag: 'editorial-layout',
  }),
  'sbaril/Photoshop-Scripts:Actions/Generative-Upscale-Bypass-4096px-Limit/Generative-Upscale-Bypass-4K-Limit-Topaz.atn': Object.freeze({
    bytes: 362631,
    sha256: '46f372beac54a565cf7dde30afe9c2a247c43a991635823c68b91e378c863b61',
    tag: 'editorial-layout',
  }),
  'sbaril/Photoshop-Scripts:Actions/Harmonize-Enhancement.atn': Object.freeze({
    bytes: 12548,
    sha256: '1fed6e67ce15623d02e543aeffb76c2c14165eecfb4e363611a6e0ec3982d592',
    tag: 'palette-inspiration',
  }),
  'sbaril/Photoshop-Scripts:Actions/Photo-v01.atn': Object.freeze({
    bytes: 4366,
    sha256: '76a2704d6cc2269293e1aa221724fd769b0e77b5c8731777d7f06991f8c85366',
    tag: 'palette-inspiration',
  }),
  'sbaril/Photoshop-Scripts:Actions/Quick-Object-Extraction.atn': Object.freeze({
    bytes: 3688,
    sha256: '9b47dec313d23b342b668a85ac3d10fef953bc0c7c50d980de3025b6d861c12e',
    tag: 'object-extraction',
  }),
});

export interface EffectiveWatchlistRepo {
  readonly repo: string;
  readonly license: string;
  readonly paths: readonly string[];
  readonly allowedSpdx: readonly string[];
  readonly licenseFilePath?: string;
}

export interface WatchlistLoadResult {
  readonly ok: true;
  readonly config: WatchlistConfigV1;
  readonly effectiveRepos: readonly EffectiveWatchlistRepo[];
  readonly rejectedEntries: readonly string[];
}

/**
 * Load and validate github_watchlist.json (v1), intersecting strictly with COMPILED_WATCHLIST_POLICY.
 * Unknown fields in v1 are preserved in config for forward compatibility without granting authority.
 */
export function loadWatchlistConfig(
  rawText: string,
): WatchlistLoadResult | { ok: false; error: ReturnType<typeof makeResearchError> } {
  const validated = validateWatchlistConfigV1(rawText);
  if (!validated.ok) return validated;

  const effectiveRepos: EffectiveWatchlistRepo[] = [];
  const rejectedEntries: string[] = [];
  const seenRepos = new Set<string>();

  for (const entry of validated.config.repositories) {
    const compiled = COMPILED_WATCHLIST_POLICY[entry.repo];
    if (!compiled) {
      rejectedEntries.push(`disallowed_repo:${entry.repo}`);
      continue;
    }
    if (seenRepos.has(entry.repo)) {
      rejectedEntries.push(`duplicate_repo:${entry.repo}`);
      continue;
    }
    if (entry.license !== compiled.expectedLicense) {
      rejectedEntries.push(`license_drift:${entry.repo}`);
      continue;
    }
    const allowedSet = new Set(compiled.allowedPaths);
    const validPaths: string[] = [];
    const seenPaths = new Set<string>();
    for (const relPath of entry.paths) {
      if (relPath.includes('*') || relPath.includes('?')) {
        rejectedEntries.push(`wildcard_path:${entry.repo}:${relPath}`);
        continue;
      }
      if (!isSafeWatchlistPath(relPath) || !allowedSet.has(relPath)) {
        rejectedEntries.push(`disallowed_path:${entry.repo}:${relPath}`);
        continue;
      }
      if (seenPaths.has(relPath.toLowerCase())) {
        rejectedEntries.push(`duplicate_path:${entry.repo}:${relPath}`);
        continue;
      }
      seenPaths.add(relPath.toLowerCase());
      validPaths.push(relPath);
    }
    if (validPaths.length === 0) {
      rejectedEntries.push(`empty_allowed_paths:${entry.repo}`);
      continue;
    }
    seenRepos.add(entry.repo);
    effectiveRepos.push(
      Object.freeze({
        repo: compiled.repo,
        license: compiled.expectedLicense,
        paths: Object.freeze(validPaths),
        allowedSpdx: compiled.allowedSpdx,
        licenseFilePath: compiled.licenseFilePath,
      }),
    );
  }

  return {
    ok: true,
    config: validated.config,
    effectiveRepos: Object.freeze(effectiveRepos),
    rejectedEntries: Object.freeze(rejectedEntries),
  };
}

export function loadWatchlistConfigFromFile(
  filePath: string,
): WatchlistLoadResult | { ok: false; error: ReturnType<typeof makeResearchError> } {
  try {
    if (!fs.existsSync(filePath)) {
      return {
        ok: false,
        error: makeResearchError('UNAVAILABLE', 'github_watchlist.json not found', null),
      };
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    return loadWatchlistConfig(raw);
  } catch {
    return {
      ok: false,
      error: makeResearchError('INTERNAL', 'Failed to read github_watchlist.json', null),
    };
  }
}

export function computeCandidateId(
  projectSlug: string,
  repo: string,
  filePath: string,
  contentSha256: string,
  tag: TechniqueTag,
): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify([projectSlug, repo, filePath, contentSha256, tag]), 'utf8')
    .digest('hex');
}

function encodeGitHubPath(relPath: string): string {
  return relPath.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

function parseRetryAfterMs(headerVal: string | null): number {
  if (!headerVal) return 60_000;
  const seconds = Number(headerVal.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(Math.ceil(seconds * 1000), 300_000);
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    return delta > 0 ? Math.min(delta, 300_000) : 60_000;
  }
  return 60_000;
}

async function readBoundedBytes(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; bytes: Buffer } | { ok: false; reason: string }> {
  const cl = response.headers.get('content-length');
  if (cl) {
    const parsedLen = Number(cl);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return { ok: false, reason: `Response exceeded ${maxBytes} byte cap` };
    }
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const arr = new Uint8Array(await response.arrayBuffer());
    if (arr.byteLength > maxBytes) {
      return { ok: false, reason: `Response exceeded ${maxBytes} byte cap` };
    }
    return { ok: true, bytes: Buffer.from(arr) };
  }
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: `Response exceeded ${maxBytes} byte cap` };
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return { ok: true, bytes: Buffer.concat(chunks) };
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        resolve();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

interface GitHubTreeEntry {
  path?: unknown;
  mode?: unknown;
  type?: unknown;
  size?: unknown;
  sha?: unknown;
}

export interface GitHubWatchlistReaderOptions {
  readonly watchlistFilePath?: string;
  readonly rawConfigText?: string;
  readonly clock?: ClockPort;
  readonly fetchFn?: FetchLike;
  readonly sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly jitterMsFn?: () => number;
  readonly authToken?: string;
  readonly maxFilesPerRun?: number;
  readonly maxAggregateBytes?: number;
  readonly maxTreeBytes?: number;
  readonly knownCandidateIds?: ReadonlySet<string>;
}

export class GitHubWatchlistReader implements WatchlistReader {
  private readonly clock: ClockPort;
  private readonly fetchFn: FetchLike;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly jitterMsFn: () => number;
  private readonly authToken: string;
  private readonly maxFilesPerRun: number;
  private readonly maxAggregateBytes: number;
  private readonly maxTreeBytes: number;
  private readonly loadedConfig: WatchlistLoadResult | { ok: false; error: ReturnType<typeof makeResearchError> };
  private readonly knownCandidateIds: Set<string>;
  private rateLimitUntilMs = 0;

  constructor(options: GitHubWatchlistReaderOptions = {}) {
    this.clock = options.clock ?? defaultClock;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.jitterMsFn =
      options.jitterMsFn ??
      (() => RETRY_JITTER_MIN_MS + Math.floor(Math.random() * (RETRY_JITTER_MAX_MS - RETRY_JITTER_MIN_MS + 1)));
    this.authToken = (options.authToken ?? process.env.GITHUB_TOKEN ?? '').trim();
    this.maxFilesPerRun = Math.min(options.maxFilesPerRun ?? MAX_FILES_PER_RUN, MAX_FILES_PER_RUN);
    this.maxAggregateBytes = Math.min(options.maxAggregateBytes ?? MAX_AGGREGATE_BYTES, MAX_AGGREGATE_BYTES);
    this.maxTreeBytes = Math.min(options.maxTreeBytes ?? MAX_TREE_BYTES, MAX_TREE_BYTES);
    this.knownCandidateIds = new Set(options.knownCandidateIds ?? []);

    if (options.rawConfigText !== undefined) {
      this.loadedConfig = loadWatchlistConfig(options.rawConfigText);
    } else if (options.watchlistFilePath) {
      this.loadedConfig = loadWatchlistConfigFromFile(options.watchlistFilePath);
    } else {
      this.loadedConfig = {
        ok: false,
        error: makeResearchError('UNAVAILABLE', 'No watchlist configuration path provided', null),
      };
    }
  }

  getLoadedConfig(): WatchlistLoadResult | { ok: false; error: ReturnType<typeof makeResearchError> } {
    return this.loadedConfig;
  }

  isAllowedRepo(repo: string): boolean {
    if (!this.loadedConfig.ok) return false;
    return this.loadedConfig.effectiveRepos.some((r) => r.repo === repo);
  }

  private async githubGet(
    apiPath: string,
    maxBytes: number,
    deadlineMs: number,
    signal?: AbortSignal,
  ): Promise<
    | { ok: true; status: number; bytes: Buffer; headers: Headers }
    | { ok: false; error: ReturnType<typeof makeResearchError> }
  > {
    if (this.clock.monotonicMs() < this.rateLimitUntilMs) {
      return {
        ok: false,
        error: makeResearchError('RATE_LIMIT', 'GitHub rate-limit cooldown is active', null),
      };
    }

    const url = new URL(`${GITHUB_API_BASE}${apiPath}`);
    if (url.origin !== GITHUB_API_BASE || url.protocol !== 'https:') {
      return { ok: false, error: makeResearchError('DENIED', 'Invalid GitHub API destination', null) };
    }

    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ms-photocraft-studio-watchlist/1.0',
    };
    if (this.authToken) {
      headers.Authorization = `Bearer ${this.authToken}`;
    }

    let attempts = 0;
    while (attempts < 2) {
      attempts += 1;
      if (signal?.aborted) {
        return { ok: false, error: makeResearchError('TIMEOUT', 'Watchlist sync cancelled', null) };
      }
      const remaining = deadlineMs - this.clock.monotonicMs();
      if (remaining <= 0) {
        return { ok: false, error: makeResearchError('TIMEOUT', 'Watchlist sync deadline exceeded', null) };
      }

      const callTimeout = Math.min(PER_CALL_TIMEOUT_MS, remaining);
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, callTimeout);
      const onCallerAbort = () => controller.abort();
      if (signal) signal.addEventListener('abort', onCallerAbort, { once: true });

      try {
        const res = await this.fetchFn(url, {
          method: 'GET',
          redirect: 'manual',
          headers,
          signal: controller.signal,
        });

        // Never follow redirects.
        if (res.status >= 300 && res.status < 400) {
          return { ok: false, error: makeResearchError('DENIED', 'GitHub API redirect rejected', null) };
        }

        // Stop immediately on rate limit and honor Retry-After.
        if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
          const waitMs = parseRetryAfterMs(res.headers.get('retry-after'));
          this.rateLimitUntilMs = this.clock.monotonicMs() + waitMs;
          return {
            ok: false,
            error: makeResearchError('RATE_LIMIT', 'GitHub API rate limit reached; respecting Retry-After', null),
          };
        }

        // Retry exactly one transient 5xx with 100-250ms jitter inside remaining budget.
        if (res.status >= 500 && res.status < 600) {
          if (attempts < 2) {
            const jitter = Math.max(RETRY_JITTER_MIN_MS, Math.min(RETRY_JITTER_MAX_MS, this.jitterMsFn()));
            if (deadlineMs - this.clock.monotonicMs() > jitter) {
              await this.sleepFn(jitter, signal);
              continue;
            }
          }
          return { ok: false, error: makeResearchError('UNAVAILABLE', `GitHub API returned ${res.status}`, null) };
        }

        if (res.status === 404) {
          return { ok: true, status: 404, bytes: Buffer.alloc(0), headers: res.headers };
        }

        if (!res.ok) {
          return {
            ok: false,
            error: makeResearchError('UNAVAILABLE', `GitHub API request failed (${res.status})`, null),
          };
        }

        const body = await readBoundedBytes(res, maxBytes);
        if (!body.ok) {
          return { ok: false, error: makeResearchError('UNAVAILABLE', body.reason, null) };
        }
        return { ok: true, status: res.status, bytes: body.bytes, headers: res.headers };
      } catch {
        if (signal?.aborted) {
          return { ok: false, error: makeResearchError('TIMEOUT', 'Watchlist sync cancelled', null) };
        }
        if (timedOut || this.clock.monotonicMs() >= deadlineMs) {
          return { ok: false, error: makeResearchError('TIMEOUT', 'GitHub API call timed out', null) };
        }
        return { ok: false, error: makeResearchError('UNAVAILABLE', 'GitHub API transport error', null) };
      } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onCallerAbort);
      }
    }

    return { ok: false, error: makeResearchError('UNAVAILABLE', 'GitHub API request exhausted retry budget', null) };
  }

  private parseJsonStrict(bytes: Buffer): Record<string, unknown> | null {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (hasDuplicateJsonKeys(text)) return null;
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      return parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  private decodeGitHubContentBytes(payload: Record<string, unknown>, maxBytes: number): Buffer | null {
    if (payload.encoding !== 'base64' || typeof payload.content !== 'string') return null;
    const cleanB64 = payload.content.replace(/\s+/g, '');
    // Reject absurdly large base64 strings before decoding.
    if (cleanB64.length > Math.ceil((maxBytes * 4) / 3) + 16) return null;
    const bytes = Buffer.from(cleanB64, 'base64');
    if (bytes.toString('base64') !== cleanB64 || bytes.byteLength > maxBytes) return null;
    return bytes;
  }

  private async verifyRepoLicense(
    repoSpec: EffectiveWatchlistRepo,
    commitSha: string,
    deadlineMs: number,
    signal?: AbortSignal,
  ): Promise<{ ok: true } | { ok: false; error: ReturnType<typeof makeResearchError> }> {
    const licRes = await this.githubGet(`/repos/${repoSpec.repo}/license?ref=${commitSha}`, 64 * 1024, deadlineMs, signal);
    if (!licRes.ok) return licRes;

    if (licRes.status === 200) {
      const obj = this.parseJsonStrict(licRes.bytes);
      const lic = obj?.license as Record<string, unknown> | undefined;
      const spdx = typeof lic?.spdx_id === 'string' ? lic.spdx_id.trim() : '';
      if (obj?.sha === LICENSE_BLOBS[repoSpec.repo] && spdx &&
          (repoSpec.allowedSpdx.includes(spdx) || (repoSpec.repo === 'storytold/photocraft' && spdx === 'Apache-2.0'))) {
        return { ok: true };
      }
      if (!repoSpec.licenseFilePath) {
        return {
          ok: false,
          error: makeResearchError('DENIED', `License drift detected for ${repoSpec.repo} (got '${spdx || 'unknown'}')`, null),
        };
      }
    }

    if (repoSpec.licenseFilePath && isSafeWatchlistPath(repoSpec.licenseFilePath)) {
      const fallbackRes = await this.githubGet(
        `/repos/${repoSpec.repo}/contents/${encodeGitHubPath(repoSpec.licenseFilePath)}?ref=${commitSha}`,
        MAX_MD_JSON_BYTES,
        deadlineMs,
        signal,
      );
      if (!fallbackRes.ok) return fallbackRes;
      if (fallbackRes.status !== 200) {
        return { ok: false, error: makeResearchError('DENIED', `Missing license evidence for ${repoSpec.repo}`, null) };
      }
      const obj = this.parseJsonStrict(fallbackRes.bytes);
      const bytes = obj ? this.decodeGitHubContentBytes(obj, MAX_MD_JSON_BYTES) : null;
      if (!bytes || obj?.type !== 'file' ||
          crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex') !== LICENSE_BLOBS[repoSpec.repo]) {
        return { ok: false, error: makeResearchError('DENIED', `Invalid license evidence for ${repoSpec.repo}`, null) };
      }
      return { ok: true };
    }

    return {
      ok: false,
      error: makeResearchError('DENIED', `Could not verify license metadata for ${repoSpec.repo}`, null),
    };
  }

  async sync(params: {
    projectSlug: string;
    need: TechniqueTag;
    repo?: string;
    deadlineMs: number;
    signal?: AbortSignal;
  }): Promise<WatchlistSyncRunResult> {
    const empty = (error: ReturnType<typeof makeResearchError>): WatchlistSyncRunResult => ({
      ok: false,
      scanned: 0,
      duplicates: 0,
      rejected: 0,
      candidates: [],
      policyVersion: WATCHLIST_POLICY_VERSION,
      resolvedCommits: {},
      error,
    });

    if (!this.loadedConfig.ok) {
      return empty(this.loadedConfig.error);
    }

    const targets = params.repo
      ? this.loadedConfig.effectiveRepos.filter((r) => r.repo === params.repo)
      : this.loadedConfig.effectiveRepos;

    if (targets.length === 0) {
      return empty(makeResearchError('INVALID_INPUT', 'No allowlisted repository matches request', null));
    }

    const resolvedCommits: Record<string, string> = {};
    const pendingTasks: Array<{ repoSpec: EffectiveWatchlistRepo; commitSha: string; filePath: string }> = [];
    let preRejected = 0;

    // Step 1: Resolve HEAD once per repo, verify license metadata, and validate tree before reading bodies.
    for (const repoSpec of targets) {
      if (params.signal?.aborted) {
        return empty(makeResearchError('TIMEOUT', 'Watchlist sync cancelled', null));
      }

      const headRes = await this.githubGet(`/repos/${repoSpec.repo}/commits/HEAD`, 256 * 1024, params.deadlineMs, params.signal);
      if (!headRes.ok) return empty(headRes.error);
      if (headRes.status !== 200) {
        return empty(makeResearchError('UNAVAILABLE', `Failed to resolve HEAD for ${repoSpec.repo}`, null));
      }
      const headJson = this.parseJsonStrict(headRes.bytes);
      const commitSha = typeof headJson?.sha === 'string' ? headJson.sha.trim().toLowerCase() : '';
      if (!COMMIT_SHA_REGEX.test(commitSha)) {
        return empty(makeResearchError('UNAVAILABLE', `Invalid HEAD commit SHA for ${repoSpec.repo}`, null));
      }
      resolvedCommits[repoSpec.repo] = commitSha;

      const licCheck = await this.verifyRepoLicense(repoSpec, commitSha, params.deadlineMs, params.signal);
      if (!licCheck.ok) return empty(licCheck.error);

      const treeRes = await this.githubGet(
        `/repos/${repoSpec.repo}/git/trees/${commitSha}?recursive=1`,
        this.maxTreeBytes,
        params.deadlineMs,
        params.signal,
      );
      if (!treeRes.ok) return empty(treeRes.error);
      if (treeRes.status !== 200) {
        return empty(makeResearchError('UNAVAILABLE', `Failed to fetch git tree for ${repoSpec.repo}`, null));
      }
      const treeJson = this.parseJsonStrict(treeRes.bytes);
      if (!treeJson || treeJson.truncated !== false || !Array.isArray(treeJson.tree)) {
        return empty(makeResearchError('UNAVAILABLE', `Git tree for ${repoSpec.repo} was truncated or malformed`, null));
      }

      const allowedSet = new Set(repoSpec.paths);
      const treeMap = new Map<string, GitHubTreeEntry>();
      for (const rawEntry of treeJson.tree) {
        if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) continue;
        const entry = rawEntry as GitHubTreeEntry;
        if (typeof entry.path !== 'string') continue;
        if (treeMap.has(entry.path)) {
          // Reject duplicate tree entries deterministically.
          return empty(makeResearchError('UNAVAILABLE', `Duplicate path detected in git tree for ${repoSpec.repo}`, null));
        }
        treeMap.set(entry.path, entry);
      }

      for (const allowedPath of repoSpec.paths) {
        if (!allowedSet.has(allowedPath) || !isSafeWatchlistPath(allowedPath)) {
          preRejected += 1;
          continue;
        }
        const entry = treeMap.get(allowedPath);
        if (!entry) continue;
        // Reject non-regular modes (symlinks 120000, submodules 160000, trees 040000).
        if (entry.type !== 'blob' || (entry.mode !== '100644' && entry.mode !== '100755')) {
          preRejected += 1;
          continue;
        }
        if (entry.mode !== '100644') {
          preRejected += 1;
          continue;
        }
        const isAtn = allowedPath.endsWith('.atn');
        const cap = isAtn ? MAX_ATN_BYTES : MAX_MD_JSON_BYTES;
        if (typeof entry.size === 'number' && (!Number.isFinite(entry.size) || entry.size < 0 || entry.size > cap)) {
          preRejected += 1;
          continue;
        }
        if (pendingTasks.length < this.maxFilesPerRun) {
          pendingTasks.push({ repoSpec, commitSha, filePath: allowedPath });
        }
      }
    }

    // Step 2: Fetch file contents with bounded concurrency (2) and aggregate payload cap (2 MiB).
    let scanned = preRejected;
    let duplicates = 0;
    let rejected = preRejected;
    let aggregateBytes = 0;
    const candidates: StagedCandidate[] = [];
    const seenCandidateIds = new Set<string>(this.knownCandidateIds);
    let globalError: ReturnType<typeof makeResearchError> | null = null;
    let nextIndex = 0;

    const worker = async (): Promise<void> => {
      while (!globalError) {
        const idx = nextIndex;
        nextIndex += 1;
        if (idx >= pendingTasks.length) return;
        const task = pendingTasks[idx];
        if (params.signal?.aborted) {
          globalError = makeResearchError('TIMEOUT', 'Watchlist sync cancelled', null);
          return;
        }

        const isAtn = task.filePath.endsWith('.atn');
        const perFileCap = isAtn ? MAX_ATN_BYTES : MAX_MD_JSON_BYTES;
        // GitHub contents JSON envelope wraps base64 (+~35% overhead + JSON wrapper).
        const envelopeCap = Math.ceil((perFileCap * 4) / 3) + 16 * 1024;
        const contentRes = await this.githubGet(
          `/repos/${task.repoSpec.repo}/contents/${encodeGitHubPath(task.filePath)}?ref=${task.commitSha}`,
          envelopeCap,
          params.deadlineMs,
          params.signal,
        );
        if (!contentRes.ok) {
          globalError = contentRes.error;
          return;
        }

        scanned += 1;
        if (contentRes.status !== 200) {
          rejected += 1;
          continue;
        }
        const obj = this.parseJsonStrict(contentRes.bytes);
        if (!obj || obj.type !== 'file') {
          rejected += 1;
          continue;
        }
        const decoded = this.decodeGitHubContentBytes(obj, perFileCap);
        if (!decoded) {
          rejected += 1;
          continue;
        }
        if (aggregateBytes + decoded.byteLength > this.maxAggregateBytes) {
          globalError = makeResearchError('UNAVAILABLE', 'Watchlist aggregate payload exceeded 2 MiB cap', null);
          return;
        }
        aggregateBytes += decoded.byteLength;

        const contentSha256 = crypto.createHash('sha256').update(decoded).digest('hex');
        const sourceUrl = `https://github.com/${task.repoSpec.repo}/blob/${task.commitSha}/${encodeGitHubPath(task.filePath)}`;

        let tags: TechniqueTag[] = [];
        let summary = '';

        if (isAtn) {
          const pin = PINNED_ATN_INVENTORY[`${task.repoSpec.repo}:${task.filePath}`];
          // Discard raw ATN bytes after hash/size check; unknown hashes stay rejected.
          if (!pin || pin.bytes !== decoded.byteLength || pin.sha256 !== contentSha256) {
            rejected += 1;
            continue;
          }
          tags = [pin.tag];
          summary = sanitizeText(`Verified pinned ATN metadata (${pin.tag}, ${pin.bytes} bytes)`, 200);
        } else {
          let utf8: string;
          try {
            utf8 = new TextDecoder('utf-8', { fatal: true }).decode(decoded);
          } catch {
            rejected += 1;
            continue;
          }
          const extracted = task.filePath.endsWith('.json')
            ? extractInertJsonTags(utf8)
            : extractInertMarkdownTags(utf8);
          if (!extracted.ok) {
            rejected += 1;
            continue;
          }
          tags = extracted.tags;
          summary = extracted.summary;
        }

        // Prefer the requested tag when present, otherwise use the first recognized canonical tag.
        const selectedTag = tags.includes(params.need) ? params.need : tags[0];
        const candidateId = computeCandidateId(
          params.projectSlug,
          task.repoSpec.repo,
          task.filePath,
          contentSha256,
          selectedTag,
        );
        if (seenCandidateIds.has(candidateId)) {
          duplicates += 1;
          continue;
        }
        seenCandidateIds.add(candidateId);

        candidates.push(
          Object.freeze({
            candidate_id: candidateId,
            project_slug: params.projectSlug,
            tag: selectedTag,
            evidence: Object.freeze({
              repo: task.repoSpec.repo,
              commit: task.commitSha,
              path: task.filePath,
              content_sha256: contentSha256,
            }),
            license: task.repoSpec.license,
            source_url: sourceUrl,
            summary,
            kind: 'skill',
            staged_at_ms: this.clock.monotonicMs(),
          }),
        );
      }
    };

    const workers = Array.from({ length: WATCHLIST_CONCURRENCY }, () => worker());
    await Promise.all(workers);

    if (globalError) {
      return empty(globalError);
    }

    return {
      ok: true,
      scanned,
      duplicates,
      rejected,
      candidates: Object.freeze(candidates),
      policyVersion: WATCHLIST_POLICY_VERSION,
      resolvedCommits: Object.freeze(resolvedCommits),
    };
  }
}

export function createDeterministicDigestForTest(value: unknown): string {
  return canonicalDigest(value);
}
