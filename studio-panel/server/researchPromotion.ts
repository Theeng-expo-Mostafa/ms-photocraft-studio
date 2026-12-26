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
import { makeResearchError, sanitizeText, type ResearchErrorCode, type ResearchErrorEnvelope } from './researchPolicy.js';
import type { PromotionWriteRequest, PromotionWriteResult, PromotionWriter } from './researchScout.js';
export { ResearchPromotionService, type ReviewEvidence } from './reviewPolicy.js';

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

      let timer: ReturnType<typeof setTimeout> | undefined;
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

      timer = setTimeout(() => {
        child.kill('SIGTERM');
        finish({
          ok: false,
          error: makeResearchError('TIMEOUT', 'research_store.py promotion timed out', null),
        });
      }, this.timeoutMs);

      child.stdin.on('error', () => finish({
        ok: false, error: makeResearchError('UNAVAILABLE', 'Promotion input channel closed', null),
      }));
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
          if (code === 0 && parsed.ok === true && !parsed.pending) {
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
