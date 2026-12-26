import { isValidId, isValidSha256Hex, makeResearchError, validatePromotionSteps, type StagedCandidate } from './researchPolicy.js';
import { canonicalDigest, type PromotionWriter, type PromotionWriteRequest, type PromotionWriteResult } from './researchScout.js';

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
