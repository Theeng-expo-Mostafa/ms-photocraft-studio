/**
 * Research Promotion Service & Python research_store.py stdin adapter.
 *
 * Clean Architecture boundary:
 * - Binds locally authored safe command steps to a staged candidate, document revision,
 *   get_preview SHA-256 digest, and independent successful visual review evidence.
 * - Rejects stale/failed reviews, unsafe commands, paths, scripts, nested recipes, and action playback.
 * - Invokes studio-brain/research_store.py with a fixed interpreter and module path via stdin (no shell).
 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { BRAIN_DIR, resolvePythonBinary } from './paths.js';
import {
  isValidId,
  isValidSha256Hex,
  makeResearchError,
  sanitizeText,
  validatePromotionSteps,
  type ResearchErrorCode,
  type ResearchErrorEnvelope,
  type StagedCandidate,
} from './researchPolicy.js';
import {
  canonicalDigest,
  type PromotionWriteRequest,
  type PromotionWriteResult,
  type PromotionWriter,
} from './researchScout.js';

export interface ReviewEvidence {
  readonly passed: boolean;
  readonly anti_copy_ok: boolean;
  readonly brand_ok: boolean;
  readonly safe_zone_ok: boolean;
  readonly preview_sha256: string;
  readonly revision: string;
  readonly reviewed_at: string; // UTC RFC3339
}

export interface PromotionEvaluationInput {
  readonly request_id: string;
  readonly project_slug: string;
  readonly candidate: StagedCandidate | null;
  readonly revision: string;
  readonly preview_sha256: string;
  readonly review: ReviewEvidence | null;
  readonly steps?: readonly Record<string, unknown>[];
  readonly nowMs?: number;
  readonly maxReviewAgeMs?: number;
}

const UTC_RFC3339_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

function mapPythonStoreCode(raw: unknown): ResearchErrorCode {
  if (raw === 'INVALID_INPUT' || raw === 'DENIED' || raw === 'CONFLICT' || raw === 'RATE_LIMIT' || raw === 'TIMEOUT' || raw === 'UNAVAILABLE') {
    return raw;
  }
  return 'INTERNAL';
}

export interface PromotionStorePayload {
  readonly id: string;
  readonly request_id: string;
  readonly input_digest: string;
  readonly project: string;
  readonly tag: string;
  readonly source_url: string;
  readonly commit: string;
  readonly license: string;
  readonly content_sha256: string;
  readonly reviewed_at: string;
  readonly preview_sha256: string;
  readonly revision: string;
  readonly kind: 'skill' | 'recipe';
  readonly summary?: string;
  readonly steps?: readonly Record<string, unknown>[];
}

export function buildStorePayload(req: PromotionWriteRequest): PromotionStorePayload {
  const isRecipe = Array.isArray(req.steps) && req.steps.length > 0;
  return Object.freeze({
    id: req.candidate.candidate_id,
    request_id: req.request_id,
    input_digest: req.input_digest,
    project: req.project_slug,
    tag: req.candidate.tag,
    source_url: req.candidate.source_url,
    commit: req.candidate.evidence.commit,
    license: req.candidate.license,
    content_sha256: req.candidate.evidence.content_sha256,
    reviewed_at: req.reviewed_at,
    preview_sha256: req.preview_sha256,
    revision: req.revision,
    kind: isRecipe ? 'recipe' : 'skill',
    ...(isRecipe ? { steps: req.steps } : { summary: req.candidate.summary }),
  });
}

export class ResearchPromotionService {
  constructor(private readonly writer: PromotionWriter) {}

  async promoteIfVerified(
    input: PromotionEvaluationInput,
  ): Promise<PromotionWriteResult> {
    if (!isValidId(input.request_id) || !isValidId(input.project_slug)) {
      return {
        ok: false,
        error: makeResearchError('INVALID_INPUT', 'request_id and project_slug must be valid IDs', null),
      };
    }
    if (!input.candidate) {
      return {
        ok: false,
        error: makeResearchError('PREFLIGHT_REQUIRED', 'No staged candidate available for promotion', null),
      };
    }
    if (input.candidate.project_slug !== input.project_slug) {
      return {
        ok: false,
        error: makeResearchError('DENIED', 'Candidate project_slug does not match target project', null),
      };
    }
    if (!input.revision || !isValidId(input.revision)) {
      return {
        ok: false,
        error: makeResearchError('INVALID_INPUT', 'Document revision must be a valid ID', null),
      };
    }
    if (!isValidSha256Hex(input.preview_sha256)) {
      return {
        ok: false,
        error: makeResearchError('INVALID_INPUT', 'preview_sha256 must be a 64-char lowercase hex SHA-256', null),
      };
    }
    if (!input.review) {
      return {
        ok: false,
        error: makeResearchError('DENIED', 'Independent visual review evidence is required before promotion', 'get_preview'),
      };
    }
    if (!input.review.passed || !input.review.anti_copy_ok || !input.review.brand_ok || !input.review.safe_zone_ok) {
      return {
        ok: false,
        error: makeResearchError('DENIED', 'Visual review failed brief, brand, safe-zone, or anti-copy criteria', 'get_preview'),
      };
    }
    if (input.review.preview_sha256 !== input.preview_sha256) {
      return {
        ok: false,
        error: makeResearchError('CONFLICT', 'Review preview digest does not match latest get_preview digest', 'get_preview'),
      };
    }
    if (input.review.revision !== input.revision) {
      return {
        ok: false,
        error: makeResearchError('CONFLICT', 'Review revision is stale relative to document revision', 'get_preview'),
      };
    }
    if (!UTC_RFC3339_RE.test(input.review.reviewed_at)) {
      return {
        ok: false,
        error: makeResearchError('INVALID_INPUT', 'reviewed_at must be a UTC RFC3339 timestamp', null),
      };
    }
    const reviewedMs = Date.parse(input.review.reviewed_at);
    const nowMs = input.nowMs ?? Date.now();
    const maxAgeMs = input.maxReviewAgeMs ?? 600_000;
    if (!Number.isFinite(reviewedMs) || nowMs - reviewedMs > maxAgeMs || reviewedMs > nowMs + 5_000) {
      return {
        ok: false,
        error: makeResearchError('CONFLICT', 'Visual review evidence is stale; re-run preview QA', 'get_preview'),
      };
    }

    let cleanSteps: readonly Record<string, unknown>[] | undefined;
    if (input.steps !== undefined) {
      const stepCheck = validatePromotionSteps(input.steps);
      if (!stepCheck.ok) {
        return { ok: false, error: stepCheck.error };
      }
      cleanSteps = stepCheck.steps;
    }

    const inputDigest = canonicalDigest({
      project: input.project_slug,
      candidate_id: input.candidate.candidate_id,
      revision: input.revision,
      preview_sha256: input.preview_sha256,
      reviewed_at: input.review.reviewed_at,
      steps: cleanSteps ?? null,
    });

    const writeReq: PromotionWriteRequest = {
      request_id: input.request_id,
      input_digest: inputDigest,
      project_slug: input.project_slug,
      candidate: input.candidate,
      revision: input.revision,
      preview_sha256: input.preview_sha256,
      reviewed_at: input.review.reviewed_at,
      ...(cleanSteps ? { steps: cleanSteps } : {}),
    };

    return this.writer.writeApproved(writeReq);
  }
}

export interface SubprocessStoreOptions {
  readonly pythonBin?: string;
  readonly storeScriptPath?: string;
  readonly timeoutMs?: number;
}

/**
 * Humble Object adapter that writes validated promotion JSON via stdin to studio-brain/research_store.py.
 * Uses fixed interpreter & script path with shell=false.
 */
export class SubprocessPromotionWriter implements PromotionWriter {
  private readonly pythonBin: string;
  private readonly storeScriptPath: string;
  private readonly timeoutMs: number;

  constructor(options: SubprocessStoreOptions = {}) {
    this.pythonBin = options.pythonBin ?? resolvePythonBinary();
    this.storeScriptPath = options.storeScriptPath ?? path.join(BRAIN_DIR, 'research_store.py');
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  async writeApproved(req: PromotionWriteRequest): Promise<PromotionWriteResult> {
    const payload = buildStorePayload(req);
    const stdinText = JSON.stringify(payload);

    return new Promise<PromotionWriteResult>((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;

      const finish = (res: PromotionWriteResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      };

      let child;
      try {
        child = spawn(this.pythonBin, [this.storeScriptPath], {
          shell: false,
          stdio: ['pipe', 'pipe', 'pipe'],
          env: {
            ...process.env,
            PYTHONUTF8: '1',
          },
        });
      } catch (err) {
        finish({
          ok: false,
          error: makeResearchError(
            'UNAVAILABLE',
            `Failed to invoke research_store.py: ${sanitizeText(err instanceof Error ? err.message : String(err), 160)}`,
            null,
          ),
        });
        return;
      }

      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        finish({
          ok: false,
          error: makeResearchError('TIMEOUT', 'research_store.py promotion timed out', null),
        });
      }, this.timeoutMs);

      child.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length < 65_536) stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < 8_192) stderr += chunk.toString('utf8');
      });
      child.on('error', () => {
        finish({
          ok: false,
          error: makeResearchError('UNAVAILABLE', 'research_store.py process error', null),
        });
      });
      child.on('close', (code) => {
        try {
          const parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
          if (code === 0 && parsed.ok === true) {
            finish({
              ok: true,
              id: typeof parsed.id === 'string' ? parsed.id : payload.id,
              key_slug: typeof parsed.key_slug === 'string' ? parsed.key_slug : undefined,
            });
            return;
          }
          const errEnv: ResearchErrorEnvelope = makeResearchError(
            mapPythonStoreCode(parsed.code),
            typeof parsed.message === 'string' ? parsed.message : 'Promotion store rejected payload',
            null,
          );
          finish({ ok: false, error: errEnv });
        } catch {
          finish({
            ok: false,
            error: makeResearchError('INTERNAL', `research_store.py exited (${String(code)}) with non-JSON output`, null),
          });
        }
      });

      child.stdin.write(stdinText, 'utf8');
      child.stdin.end();
    });
  }
}
