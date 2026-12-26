/**
 * Research Scout & Watchlist Interactor (Use Case layer).
 *
 * Clean Architecture boundary:
 * - Owns narrow inward ports (PreflightReader, SearchPort, WatchlistReader, PromotionWriter, ClockPort).
 * - Depends ONLY on ./researchPolicy.js and Node crypto for deterministic canonical digests.
 * - Zero Express, HTTP, filesystem, or SDK imports.
 */

import crypto from 'node:crypto';
import {
  buildScoutSuccess,
  buildStageQuery,
  evaluatePreflightGate,
  extractUsableHit,
  isSafeZone,
  isValidId,
  makeResearchError,
  sanitizeText,
  validateTaskAndTag,
  type BrandProfilePalette,
  type PreflightSnapshot,
  type ResearchErrorEnvelope,
  type ScoutRequest,
  type ScoutStage,
  type ScoutSuccess,
  type SearchHit,
  type StagedCandidate,
  type TechniqueTag,
  type WatchlistSyncRequest,
  type WatchlistSyncSuccess,
} from './researchPolicy.js';

export interface ClockPort {
  monotonicMs(): number;
  wallMs(): number;
}

export const defaultClock: ClockPort = {
  monotonicMs: () => Math.floor(performance.now()),
  wallMs: () => Date.now(),
};

export interface PreflightReader {
  getPreflight(projectSlug: string, task: string, need: TechniqueTag): Promise<PreflightSnapshot | null>;
  getBrandProfile(profileKey: string): Promise<BrandProfilePalette | null>;
  projectExists(projectSlug: string): Promise<boolean>;
}

export interface SearchStageResult {
  readonly ok: boolean;
  readonly hits?: readonly SearchHit[];
  readonly errorCode?: 'UNAVAILABLE' | 'TIMEOUT' | 'RATE_LIMIT' | 'DENIED' | 'INTERNAL';
  readonly message?: string;
}

export interface SearchPort {
  search(query: string, deadlineMs: number, signal?: AbortSignal): Promise<SearchStageResult>;
}

export interface WatchlistSyncRunResult {
  readonly ok: boolean;
  readonly scanned: number;
  readonly duplicates: number;
  readonly rejected: number;
  readonly candidates: readonly StagedCandidate[];
  readonly policyVersion: string;
  readonly resolvedCommits: Readonly<Record<string, string>>;
  readonly error?: ResearchErrorEnvelope;
}

export interface WatchlistReader {
  isAllowedRepo(repo: string): boolean;
  sync(params: {
    projectSlug: string;
    need: TechniqueTag;
    repo?: string;
    deadlineMs: number;
    signal?: AbortSignal;
  }): Promise<WatchlistSyncRunResult>;
}

export interface PromotionWriteRequest {
  readonly request_id: string;
  readonly input_digest: string;
  readonly project_slug: string;
  readonly candidate: StagedCandidate;
  readonly revision: string;
  readonly preview_sha256: string;
  readonly reviewed_at: string;
  readonly steps?: readonly Record<string, unknown>[];
}

export interface PromotionWriteResult {
  readonly ok: boolean;
  readonly id?: string;
  readonly key_slug?: string;
  readonly error?: ResearchErrorEnvelope;
}

export interface PromotionWriter {
  writeApproved(req: PromotionWriteRequest): Promise<PromotionWriteResult>;
}

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAtMs: number;
}

interface RequestReceipt<T> {
  readonly digest: string;
  readonly response: T;
  readonly expiresAt: number;
}

export interface ResearchScoutDeps {
  readonly preflightReader: PreflightReader;
  readonly searchPort: SearchPort;
  readonly watchlistReader: WatchlistReader;
  readonly promotionWriter?: PromotionWriter;
  readonly clock?: ClockPort;
  readonly policyVersion?: string;
  readonly maxCacheEntries?: number;
  readonly cacheTtlMs?: number;
  readonly maxStagedEntries?: number;
  readonly stagedTtlMs?: number;
  readonly scoutTotalBudgetMs?: number;
  readonly scoutStageBudgetMs?: number;
  readonly watchlistTotalBudgetMs?: number;
}

const STAGES: readonly ScoutStage[] = ['pinterest', 'behance', 'google'];

export function canonicalDigest(obj: unknown): string {
  const canonical = stableStringify(obj);
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

export class ResearchScoutService {
  private readonly clock: ClockPort;
  private readonly policyVersion: string;
  private readonly maxCacheEntries: number;
  private readonly cacheTtlMs: number;
  private readonly maxStagedEntries: number;
  private readonly stagedTtlMs: number;
  private readonly scoutTotalBudgetMs: number;
  private readonly scoutStageBudgetMs: number;
  private readonly watchlistTotalBudgetMs: number;

  private readonly cache = new Map<string, CacheEntry<ScoutSuccess>>();
  private readonly inFlightReads = new Map<string, Promise<ScoutSuccess | ResearchErrorEnvelope>>();
  private readonly requestReceipts = new Map<string, RequestReceipt<ScoutSuccess | WatchlistSyncSuccess>>();
  private readonly stagedCandidates = new Map<string, StagedCandidate>();
  private readonly reservedPreflight = new Map<string, PreflightSnapshot>();
  private readonly projectInFlight = new Set<string>();
  private lastKnownCommits = new Map<string, string>();

  constructor(private readonly deps: ResearchScoutDeps) {
    this.clock = deps.clock ?? defaultClock;
    this.policyVersion = deps.policyVersion ?? 'v1';
    this.maxCacheEntries = deps.maxCacheEntries ?? 32;
    this.cacheTtlMs = deps.cacheTtlMs ?? 60_000;
    this.maxStagedEntries = deps.maxStagedEntries ?? 32;
    this.stagedTtlMs = deps.stagedTtlMs ?? 600_000;
    this.scoutTotalBudgetMs = deps.scoutTotalBudgetMs ?? 12_000;
    this.scoutStageBudgetMs = deps.scoutStageBudgetMs ?? 4_000;
    this.watchlistTotalBudgetMs = deps.watchlistTotalBudgetMs ?? 60_000;
  }

  /**
   * Bind a fresh verified preflight snapshot for a specific job (consumed once at dispatch).
   */
  reservePreflight(jobKey: string, snapshot: PreflightSnapshot): void {
    while (this.reservedPreflight.size >= 32) {
      this.reservedPreflight.delete(this.reservedPreflight.keys().next().value!);
    }
    this.reservedPreflight.set(jobKey, snapshot);
  }

  invalidateCaches(): void {
    this.cache.clear();
    this.requestReceipts.clear();
  }

  get promotionWriter(): PromotionWriter | undefined {
    return this.deps.promotionWriter;
  }

  getStagedCandidate(candidateId: string): StagedCandidate | null {
    this.pruneStaged();
    return this.stagedCandidates.get(candidateId) ?? null;
  }

  private pruneStaged(): void {
    const now = this.clock.monotonicMs();
    for (const [id, item] of this.stagedCandidates.entries()) {
      if (now - item.staged_at_ms > this.stagedTtlMs) {
        this.stagedCandidates.delete(id);
      }
    }
    while (this.stagedCandidates.size > this.maxStagedEntries) {
      const oldestKey = this.stagedCandidates.keys().next().value;
      if (!oldestKey) break;
      this.stagedCandidates.delete(oldestKey);
    }
  }

  private setCache(key: string, value: ScoutSuccess): void {
    const now = this.clock.monotonicMs();
    for (const [k, v] of this.cache.entries()) {
      if (v.expiresAtMs <= now) this.cache.delete(k);
    }
    while (this.cache.size >= this.maxCacheEntries) {
      const oldest = this.cache.keys().next().value;
      if (!oldest) break;
      this.cache.delete(oldest);
    }
    this.cache.set(key, { value, expiresAtMs: now + this.cacheTtlMs });
  }

  private getCache(key: string): ScoutSuccess | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (entry.expiresAtMs <= this.clock.monotonicMs()) {
      this.cache.delete(key);
      return null;
    }
    return entry.value;
  }

  private saveReceipt(
    key: string,
    digest: string,
    response: ScoutSuccess | WatchlistSyncSuccess,
  ): void {
    while (this.requestReceipts.size >= 32) {
      const oldest = this.requestReceipts.keys().next().value;
      if (!oldest) break;
      this.requestReceipts.delete(oldest);
    }
    this.requestReceipts.set(key, { digest, response, expiresAt: this.clock.monotonicMs() + this.cacheTtlMs });
  }

  async runScout(
    rawInput: Record<string, unknown>,
    opts: { jobKey?: string; signal?: AbortSignal } = {},
  ): Promise<ScoutSuccess | ResearchErrorEnvelope> {
    const allowedKeys = new Set(['request_id', 'project_slug', 'task', 'need', 'brand_profile', 'zone']);
    for (const key of Object.keys(rawInput)) {
      if (!allowedKeys.has(key)) {
        return makeResearchError('INVALID_INPUT', `Unknown field '${key}' is not allowed`, null);
      }
    }

    if (!isValidId(rawInput.request_id)) {
      return makeResearchError('INVALID_INPUT', 'request_id must match [A-Za-z0-9_-]{1,80}', null);
    }
    if (!isValidId(rawInput.project_slug)) {
      return makeResearchError('INVALID_INPUT', 'project_slug must match [A-Za-z0-9_-]{1,80}', null);
    }
    if (!isValidId(rawInput.brand_profile)) {
      return makeResearchError('INVALID_INPUT', 'brand_profile must match [A-Za-z0-9_-]{1,80}', null);
    }
    if (!isSafeZone(rawInput.zone)) {
      return makeResearchError('INVALID_INPUT', 'zone must be one of ig_3_4, ig_4_5, reel_9_16, yt_16_9', null);
    }
    const taskCheck = validateTaskAndTag(rawInput.task, rawInput.need);
    if ('ok' in taskCheck && !taskCheck.ok) {
      return taskCheck;
    }
    const req: ScoutRequest = {
      request_id: rawInput.request_id,
      project_slug: rawInput.project_slug,
      task: (taskCheck as { ok: true; task: string; need: TechniqueTag }).task,
      need: (taskCheck as { ok: true; task: string; need: TechniqueTag }).need,
      brand_profile: rawInput.brand_profile,
      zone: rawInput.zone,
    };

    const exists = await this.deps.preflightReader.projectExists(req.project_slug);
    if (!exists) {
      return makeResearchError('PREFLIGHT_REQUIRED', `Project '${req.project_slug}' not found`, 'init_design_project');
    }

    const receiptKey = `scout:${req.project_slug}:${req.request_id}`;
    const digest = canonicalDigest(req);
    const reserved = opts.jobKey ? this.reservedPreflight.get(opts.jobKey) ?? null : null;
    if (opts.jobKey && reserved) {
      this.reservedPreflight.delete(opts.jobKey);
    }
    const preflight = reserved ?? (await this.deps.preflightReader.getPreflight(req.project_slug, req.task, req.need));
    const gate = evaluatePreflightGate(preflight, req.project_slug, req.task, req.need, this.clock.wallMs());
    if (!gate.allowed) {
      return gate.error;
    }

    const profile = await this.deps.preflightReader.getBrandProfile(req.brand_profile);
    if (!profile) {
      return makeResearchError('INVALID_INPUT', `Unknown brand_profile '${req.brand_profile}'`, 'studio_get_instructions');
    }

    const cacheKey = canonicalDigest({
      op: 'scout',
      task: req.task,
      project: req.project_slug,
      need: req.need,
      zone: req.zone,
      profile: profile.key,
      palette: [profile.canvas_background, profile.secondary_text, profile.accent],
      policyVersion: this.policyVersion,
    });

    const existingReceipt = this.requestReceipts.get(receiptKey);
    if (existingReceipt && existingReceipt.expiresAt > this.clock.monotonicMs()) {
      if (existingReceipt.digest !== digest) {
        return makeResearchError('CONFLICT', 'request_id already used with different payload', null);
      }
      const previous = existingReceipt.response as ScoutSuccess;
      const colors = previous.palette;
      if (colors.primary === profile.canvas_background.toUpperCase() &&
          colors.secondary === profile.secondary_text.toUpperCase() &&
          colors.accent === profile.accent.toUpperCase()) return previous;
    }

    const cached = this.getCache(cacheKey);
    if (cached) {
      this.saveReceipt(receiptKey, digest, cached);
      return cached;
    }

    const existingInFlight = this.inFlightReads.get(cacheKey);
    if (existingInFlight) {
      const coalesced = await existingInFlight;
      if (coalesced.ok) {
        this.saveReceipt(receiptKey, digest, coalesced);
      }
      return coalesced;
    }

    if (this.projectInFlight.has(req.project_slug)) {
      return makeResearchError('RATE_LIMIT', 'Another research request is already in flight for this project', null);
    }

    const runPromise = (async (): Promise<ScoutSuccess | ResearchErrorEnvelope> => {
      this.projectInFlight.add(req.project_slug);
      try {
        const startMono = this.clock.monotonicMs();
        const totalDeadline = startMono + this.scoutTotalBudgetMs;
        let sawTimeout = false;

        for (const stage of STAGES) {
          if (opts.signal?.aborted) {
            return makeResearchError('TIMEOUT', 'Scout request was cancelled', null);
          }
          const nowMono = this.clock.monotonicMs();
          const remaining = totalDeadline - nowMono;
          if (remaining <= 0) {
            return makeResearchError('TIMEOUT', 'Scout overall deadline exceeded', null);
          }
          const stageDeadline = nowMono + Math.min(this.scoutStageBudgetMs, remaining);
          const query = buildStageQuery(stage, req.need, req.zone);
          const res = await this.deps.searchPort.search(query, stageDeadline, opts.signal);

          if (opts.signal?.aborted) {
            return makeResearchError('TIMEOUT', 'Scout request was cancelled', null);
          }

          if (this.clock.monotonicMs() >= stageDeadline) {
            sawTimeout = true;
            continue;
          }
          if (!res.ok) {
            if (res.errorCode === 'UNAVAILABLE') {
              return makeResearchError('UNAVAILABLE', res.message ?? 'Search provider is not configured', null);
            }
            if (res.errorCode === 'RATE_LIMIT') {
              return makeResearchError('RATE_LIMIT', res.message ?? 'Search provider quota exceeded', null);
            }
            if (res.errorCode === 'DENIED') {
              return makeResearchError('DENIED', res.message ?? 'Search provider rejected credentials', null);
            }
            if (res.errorCode === 'TIMEOUT') {
              sawTimeout = true;
              continue;
            }
            continue;
          }

          const hit = extractUsableHit(res.hits ?? [], stage);
          if (!hit) continue;

          const success = buildScoutSuccess(stage, hit.link, hit.composition, profile, req.zone);
          if (!success.ok) return success;
          this.setCache(cacheKey, success);
          this.saveReceipt(receiptKey, digest, success);
          return success;
        }

        if (sawTimeout) {
          return makeResearchError('TIMEOUT', 'All search stages timed out or returned no usable results', null);
        }
        return makeResearchError('NO_RESULT', 'No usable visual inspiration found across Pinterest, Behance, or Google', 'studio_preflight');
      } finally {
        this.projectInFlight.delete(req.project_slug);
      }
    })();

    this.inFlightReads.set(cacheKey, runPromise);
    try {
      return await runPromise;
    } finally {
      if (this.inFlightReads.get(cacheKey) === runPromise) this.inFlightReads.delete(cacheKey);
    }
  }

  async runWatchlistSync(
    rawInput: Record<string, unknown>,
    opts: { jobKey?: string; signal?: AbortSignal } = {},
  ): Promise<WatchlistSyncSuccess | ResearchErrorEnvelope> {
    const allowedKeys = new Set(['request_id', 'project_slug', 'task', 'need', 'repo']);
    for (const key of Object.keys(rawInput)) {
      if (!allowedKeys.has(key)) {
        return makeResearchError('INVALID_INPUT', `Unknown field '${key}' is not allowed`, null);
      }
    }
    if (!isValidId(rawInput.request_id)) {
      return makeResearchError('INVALID_INPUT', 'request_id must match [A-Za-z0-9_-]{1,80}', null);
    }
    if (!isValidId(rawInput.project_slug)) {
      return makeResearchError('INVALID_INPUT', 'project_slug must match [A-Za-z0-9_-]{1,80}', null);
    }
    const taskCheck = validateTaskAndTag(rawInput.task, rawInput.need);
    if ('ok' in taskCheck && !taskCheck.ok) {
      return taskCheck;
    }

    let repoFilter: string | undefined;
    if (rawInput.repo !== undefined) {
      if (typeof rawInput.repo !== 'string' || !this.deps.watchlistReader.isAllowedRepo(rawInput.repo)) {
        return makeResearchError('INVALID_INPUT', 'repo must match an exact allowlisted repository', null);
      }
      repoFilter = rawInput.repo;
    }

    const req: WatchlistSyncRequest = {
      request_id: rawInput.request_id,
      project_slug: rawInput.project_slug,
      task: (taskCheck as { ok: true; task: string; need: TechniqueTag }).task,
      need: (taskCheck as { ok: true; task: string; need: TechniqueTag }).need,
      ...(repoFilter ? { repo: repoFilter } : {}),
    };

    const exists = await this.deps.preflightReader.projectExists(req.project_slug);
    if (!exists) {
      return makeResearchError('PREFLIGHT_REQUIRED', `Project '${req.project_slug}' not found`, 'init_design_project');
    }

    const receiptKey = `watchlist:${req.project_slug}:${req.request_id}`;
    const digest = canonicalDigest(req);
    const reserved = opts.jobKey ? this.reservedPreflight.get(opts.jobKey) ?? null : null;
    if (opts.jobKey && reserved) {
      this.reservedPreflight.delete(opts.jobKey);
    }
    const preflight = reserved ?? (await this.deps.preflightReader.getPreflight(req.project_slug, req.task, req.need));
    const gate = evaluatePreflightGate(preflight, req.project_slug, req.task, req.need, this.clock.wallMs());
    if (!gate.allowed) {
      return gate.error;
    }

    const existingReceipt = this.requestReceipts.get(receiptKey);
    if (existingReceipt && existingReceipt.expiresAt > this.clock.monotonicMs()) {
      if (existingReceipt.digest !== digest) {
        return makeResearchError('CONFLICT', 'request_id already used with different payload', null);
      }
      return existingReceipt.response as WatchlistSyncSuccess;
    }

    if (this.projectInFlight.has(req.project_slug)) {
      return makeResearchError('RATE_LIMIT', 'Another research request is already in flight for this project', null);
    }

    this.projectInFlight.add(req.project_slug);
    try {
      const deadlineMs = this.clock.monotonicMs() + this.watchlistTotalBudgetMs;
      const syncRes = await this.deps.watchlistReader.sync({
        projectSlug: req.project_slug,
        need: req.need,
        repo: req.repo,
        deadlineMs,
        signal: opts.signal,
      });

      if (opts.signal?.aborted) {
        return makeResearchError('TIMEOUT', 'Watchlist sync was cancelled', null);
      }

      if (!syncRes.ok) {
        return syncRes.error ?? makeResearchError('UNAVAILABLE', 'Watchlist sync failed', null);
      }

      // Invalidate cache if any repo HEAD changed
      for (const [repo, commit] of Object.entries(syncRes.resolvedCommits)) {
        const prev = this.lastKnownCommits.get(repo);
        if (prev && prev !== commit) {
          this.invalidateCaches();
          for (const [id, staged] of this.stagedCandidates) {
            if (staged.evidence.repo === repo) this.stagedCandidates.delete(id);
          }
        }
        this.lastKnownCommits.set(repo, commit);
      }

      this.pruneStaged();
      let duplicates = syncRes.duplicates;
      let stagedCount = 0;
      const candidateIds: string[] = [];

      for (const candidate of syncRes.candidates) {
        if (this.stagedCandidates.has(candidate.candidate_id)) {
          duplicates += 1;
          continue;
        }
        this.stagedCandidates.set(candidate.candidate_id, {
          ...candidate,
          staged_at_ms: this.clock.monotonicMs(),
        });
        stagedCount += 1;
        candidateIds.push(candidate.candidate_id);
      }
      this.pruneStaged();

      const response: WatchlistSyncSuccess = Object.freeze({
        ok: true,
        scanned: syncRes.scanned,
        staged: stagedCount,
        duplicates,
        rejected: syncRes.rejected,
        candidate_ids: Object.freeze(candidateIds),
      });

      this.saveReceipt(receiptKey, digest, response);
      return response;
    } finally {
      this.projectInFlight.delete(req.project_slug);
    }
  }
}

export function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Internal error');
  return sanitizeText(raw.replace(/[A-Za-z]:\\[^\s]+/g, '[path]').replace(/\/(?:home|Users|tmp|var|etc)\/[^\s]+/g, '[path]'), 220);
}
