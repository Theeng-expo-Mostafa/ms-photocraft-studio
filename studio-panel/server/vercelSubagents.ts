import fs from 'node:fs';
import crypto from 'node:crypto';
import { generateText, type LanguageModel } from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { ensureInsideRoot, isSensitivePath } from './paths.js';
import {
  CANONICAL_TECHNIQUE_TAGS,
  ID_REGEX,
  SAFE_ZONES,
  makeResearchError,
} from './researchPolicy.js';
import type { ResearchScoutService } from './researchScout.js';
import { getSecretValue } from './secretsStore.js';

export const MAX_SUBAGENT_RETRIES = 2;

export const DEFAULT_ROUTER_MODELS = {
  openrouterFast: 'perplexity/decider-flash-v1.3:free',
  openrouterToolcall: 'scaledown/toolcall:free',
  openrouterVision: 'nvidia/nemotron-3.5-super-vl:free',
  geminiFast: 'gemini-3.5-flash-lite',
  geminiHelium: 'gemini-helium',
} as const;

export interface FastRouteResult {
  intent:
    | 'reference_forensics'
    | 'asset_search'
    | 'font_search'
    | 'memory_recall'
    | 'design_edit'
    | 'qa_review'
    | 'recipe_run'
    | 'general_chat';
  recommendedEngine: 'local-studio' | 'vercel-ai' | 'claude-agent';
  suggestedTool?: string;
  query?: string;
  confidence: number;
  provider: string;
  model: string;
  latencyMs: number;
  usedFallback: boolean;
}

interface CandidateSpec {
  provider: string;
  modelId: string;
  createModel: () => LanguageModel;
}

function buildTextCandidates(): CandidateSpec[] {
  const candidates: CandidateSpec[] = [];
  const decisionModel = getSecretValue('DECISION_MODEL').trim();
  const jevKey = getSecretValue('JEV_API_KEY').trim();
  const jevBase = getSecretValue('JEV_BASE_URL').trim();
  const openrouterKey = getSecretValue('OPENROUTER_API_KEY').trim();
  const geminiKey = (
    getSecretValue('GOOGLE_GENERATIVE_AI_API_KEY') ||
    getSecretValue('GEMINI_API_KEY') ||
    getSecretValue('GOOGLE_API_KEY')
  ).trim();

  if (jevKey && jevBase) {
    const client = createOpenAI({ apiKey: jevKey, baseURL: jevBase });
    const modelId = decisionModel || 'jev-fast';
    candidates.push({
      provider: 'jev',
      modelId,
      createModel: () => client.chat(modelId),
    });
  }

  if (openrouterKey) {
    const client = createOpenAI({
      apiKey: openrouterKey,
      baseURL: 'https://openrouter.ai/api/v1',
    });
    const primaryModel = decisionModel.includes('/')
      ? decisionModel
      : DEFAULT_ROUTER_MODELS.openrouterFast;
    candidates.push({
      provider: 'openrouter',
      modelId: primaryModel,
      createModel: () => client.chat(primaryModel),
    });
    if (primaryModel !== DEFAULT_ROUTER_MODELS.openrouterToolcall) {
      candidates.push({
        provider: 'openrouter',
        modelId: DEFAULT_ROUTER_MODELS.openrouterToolcall,
        createModel: () => client.chat(DEFAULT_ROUTER_MODELS.openrouterToolcall),
      });
    }
  }

  if (geminiKey) {
    const google = createGoogleGenerativeAI({ apiKey: geminiKey });
    const modelId =
      decisionModel && decisionModel.toLowerCase().includes('gemini')
        ? decisionModel
        : DEFAULT_ROUTER_MODELS.geminiFast;
    candidates.push({
      provider: 'google',
      modelId,
      createModel: () => google(modelId),
    });
  }

  return candidates.slice(0, MAX_SUBAGENT_RETRIES);
}

function buildVisionCandidates(): CandidateSpec[] {
  const candidates: CandidateSpec[] = [];
  const openrouterKey = getSecretValue('OPENROUTER_API_KEY').trim();
  const geminiKey = (
    getSecretValue('GOOGLE_GENERATIVE_AI_API_KEY') ||
    getSecretValue('GEMINI_API_KEY') ||
    getSecretValue('GOOGLE_API_KEY')
  ).trim();

  if (openrouterKey) {
    const client = createOpenAI({
      apiKey: openrouterKey,
      baseURL: 'https://openrouter.ai/api/v1',
    });
    candidates.push({
      provider: 'openrouter',
      modelId: DEFAULT_ROUTER_MODELS.openrouterVision,
      createModel: () => client.chat(DEFAULT_ROUTER_MODELS.openrouterVision),
    });
  }

  if (geminiKey) {
    const google = createGoogleGenerativeAI({ apiKey: geminiKey });
    candidates.push({
      provider: 'google',
      modelId: DEFAULT_ROUTER_MODELS.geminiFast,
      createModel: () => google(DEFAULT_ROUTER_MODELS.geminiFast),
    });
  }

  return candidates.slice(0, MAX_SUBAGENT_RETRIES);
}

export function deterministicFastRoute(prompt: string, hasReferenceAnalysis = false): FastRouteResult {
  const t0 = Date.now();
  const lower = prompt.toLowerCase();

  let intent: FastRouteResult['intent'] = 'general_chat';
  let recommendedEngine: FastRouteResult['recommendedEngine'] = 'local-studio';
  let suggestedTool: string | undefined;
  let query: string | undefined;

  if (hasReferenceAnalysis && /reference|analyze|palette|color|ocr|forensics|تحليل|ألوان|الوان|باليت|مرجع/.test(lower)) {
    intent = 'reference_forensics';
    recommendedEngine = 'local-studio';
    suggestedTool = 'analyze_reference_image';
  } else if (/search\s+asset|find\s+asset|stock|icon|iconify|openverse|pexels|pixabay|ابحث عن عنصر|عنصر|أيقونة|ايقونة|خلفية/.test(lower)) {
    intent = 'asset_search';
    recommendedEngine = 'local-studio';
    suggestedTool = 'search_free_assets';
    query = prompt.replace(/(search|find|assets?|icons?|photos?|ابحث|عن|عنصر|أيقونة|ايقونة|صورة|خلفية)/gi, '').trim() || prompt.trim();
  } else if (/font|typography|cairo|amiri|tajawal|lalezar|ibm\s*plex|خط|خطوط/.test(lower)) {
    intent = 'font_search';
    recommendedEngine = 'local-studio';
    suggestedTool = 'search_fonts';
    query = prompt.replace(/(search|find|fonts?|خطوط|خط|ابحث|عن)/gi, '').trim() || 'arabic';
  } else if (/recipe|action|\.atn|cutout|remove\s+bg|background|وصفة|اكشن|تفريغ|إزالة|ازالة/.test(lower)) {
    intent = 'recipe_run';
    recommendedEngine = 'claude-agent';
    suggestedTool = 'run_recipe';
  } else if (/review|qa|preview|critique|check\s+design|مراجعة|جودة|معاينة/.test(lower)) {
    intent = 'qa_review';
    recommendedEngine = 'claude-agent';
    suggestedTool = 'get_preview';
  } else if (/memory|recall|lesson|brand|palette|preflight|تذكر|ذاكرة|دروس|براند/.test(lower)) {
    intent = 'memory_recall';
    recommendedEngine = 'local-studio';
    suggestedTool = 'memory_search_and_learn';
  } else if (/design|poster|thumbnail|carousel|layer|text|retouch|grade|banner|صمم|تصميم|بوست|كاروسيل|طبقة|نص|ثامبنيل/.test(lower)) {
    intent = 'design_edit';
    recommendedEngine = 'claude-agent';
    suggestedTool = 'studio_preflight';
  }

  return {
    intent,
    recommendedEngine,
    suggestedTool,
    query,
    confidence: 0.72,
    provider: 'deterministic-router',
    model: 'local-rules-v2',
    latencyMs: Date.now() - t0,
    usedFallback: true,
  };
}

/**
 * Fast pre-router (<1s target, strict retry cap <= 2).
 * Falls back immediately to deterministic routing when no free/fast API key is set or on timeout.
 */
export async function fastPreRoute(
  prompt: string,
  options: { hasReferenceAnalysis?: boolean; timeoutMs?: number } = {},
): Promise<FastRouteResult> {
  const t0 = Date.now();
  const baseRoute = deterministicFastRoute(prompt, options.hasReferenceAnalysis);
  const candidates = buildTextCandidates();
  if (candidates.length === 0) {
    return baseRoute;
  }

  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? 900, 200), 2500);
  const system =
    'Classify a graphic-design request into strict JSON only: {"intent":"reference_forensics|asset_search|font_search|memory_recall|design_edit|qa_review|recipe_run|general_chat","recommendedEngine":"local-studio|vercel-ai|claude-agent","suggestedTool":"string","query":"string","confidence":0.0}. No markdown.';

  for (const candidate of candidates) {
    try {
      const result = await generateText({
        model: candidate.createModel(),
        system,
        prompt: `hasReferenceAnalysis=${Boolean(options.hasReferenceAnalysis)}\nrequest=${prompt.slice(0, 400)}`,
        maxOutputTokens: 120,
        abortSignal: AbortSignal.timeout(timeoutMs),
      });
      const jsonMatch = result.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as Partial<FastRouteResult>;
        const validIntents = new Set<FastRouteResult['intent']>([
          'reference_forensics',
          'asset_search',
          'font_search',
          'memory_recall',
          'design_edit',
          'qa_review',
          'recipe_run',
          'general_chat',
        ]);
        const validEngines = new Set<FastRouteResult['recommendedEngine']>([
          'local-studio',
          'vercel-ai',
          'claude-agent',
        ]);
        const intent = parsed.intent && validIntents.has(parsed.intent) ? parsed.intent : baseRoute.intent;
        const recommendedEngine =
          parsed.recommendedEngine && validEngines.has(parsed.recommendedEngine)
            ? parsed.recommendedEngine
            : baseRoute.recommendedEngine;
        return {
          intent,
          recommendedEngine,
          suggestedTool: typeof parsed.suggestedTool === 'string' ? parsed.suggestedTool : baseRoute.suggestedTool,
          query: typeof parsed.query === 'string' ? parsed.query : baseRoute.query,
          confidence: typeof parsed.confidence === 'number' ? Math.max(0, Math.min(1, parsed.confidence)) : 0.85,
          provider: candidate.provider,
          model: candidate.modelId,
          latencyMs: Date.now() - t0,
          usedFallback: false,
        };
      }
    } catch {
      // Retry next candidate (strictly capped at MAX_SUBAGENT_RETRIES = 2).
    }
  }

  return {
    ...baseRoute,
    latencyMs: Date.now() - t0,
  };
}

function loadSafeImageData(imagePathOrB64: string): { base64: string; mimeType: string } | null {
  const trimmed = imagePathOrB64.trim();
  if (!trimmed) return null;

  const dataUrl = trimmed.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (dataUrl) {
    return { mimeType: dataUrl[1], base64: dataUrl[2] };
  }

  if (/^[A-Za-z0-9+/=\s]{120,}$/.test(trimmed) && !trimmed.includes('/') && !trimmed.includes('\\')) {
    return { mimeType: 'image/png', base64: trimmed.replace(/\s+/g, '') };
  }

  if (isSensitivePath(trimmed)) {
    throw new Error('Blocked reading sensitive file path for vision subagent');
  }
  const safePath = ensureInsideRoot(trimmed);
  if (!fs.existsSync(safePath)) return null;
  const buf = fs.readFileSync(safePath);
  const low = safePath.toLowerCase();
  const mimeType = low.endsWith('.jpg') || low.endsWith('.jpeg')
    ? 'image/jpeg'
    : low.endsWith('.webp')
      ? 'image/webp'
      : 'image/png';
  return { mimeType, base64: buf.toString('base64') };
}

export async function runVisionForensics(
  imagePathOrB64: string,
  instruction = 'Perform 8-axis graphic design reference forensics (Shot, Lens, Subject, Scene, Visual Details, Cinematography/Shadow angle, Text/Typography, Style) plus 60/30/10 anti-copy guidance.',
): Promise<{ ok: boolean; provider: string; model: string; analysis: string; preview_sha256?: string; error?: string }> {
  const candidates = buildVisionCandidates();
  if (candidates.length === 0) {
    return {
      ok: false,
      provider: 'none',
      model: 'none',
      analysis: '',
      error: 'No vision provider key configured (set OPENROUTER_API_KEY or GEMINI_API_KEY in PhotoCraftData/.env.local).',
    };
  }

  const image = loadSafeImageData(imagePathOrB64);
  if (!image) {
    return {
      ok: false,
      provider: 'none',
      model: 'none',
      analysis: '',
      error: 'Reference image not found or empty.',
    };
  }

  let lastErr = '';
  for (const candidate of candidates) {
    try {
      const result = await generateText({
        model: candidate.createModel(),
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: instruction },
              {
                type: 'image',
                image: Buffer.from(image.base64, 'base64'),
                mediaType: image.mimeType,
              },
            ],
          },
        ],
        maxOutputTokens: 700,
        abortSignal: AbortSignal.timeout(18_000),
      });
      return {
        ok: true,
        provider: candidate.provider,
        model: candidate.modelId,
        analysis: result.text.trim(),
        preview_sha256: crypto.createHash('sha256').update(Buffer.from(image.base64, 'base64')).digest('hex'),
      };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    ok: false,
    provider: 'fallback',
    model: 'none',
    analysis: '',
    error: lastErr || 'All vision subagent candidates failed within retry cap.',
  };
}

export function parseReviewVerdict(report: string) {
  const [status, criteria] = report.trim().split(/\r?\n/);
  const passed = status?.trim().toUpperCase() === 'PASS';
  const flags = new Set(criteria?.trim().toUpperCase().split(/\s+/));
  return {
    passed,
    anti_copy_ok: passed && flags.has('ORIGINAL'),
    brand_ok: passed && flags.has('BRAND'),
    safe_zone_ok: passed && flags.has('SAFE'),
  };
}

export async function runQaReviewer(
  previewPathOrB64: string,
  brief: string,
): Promise<{ ok: boolean; provider: string; model: string; passed: boolean; anti_copy_ok?: boolean; brand_ok?: boolean; safe_zone_ok?: boolean; preview_sha256?: string; report: string; error?: string }> {
  const prompt = [
    'Review this graphic design preview critically for production quality.',
    'Check: (1) Arabic RTL readability & safe zones, (2) 60/30/10 palette balance & contrast, (3) visual hierarchy & shadow alignment, (4) clean cutouts/no artifacts.',
    `Design brief: ${brief.slice(0, 600)}`,
    'Check original assets, brand palette and repositioned layout against the brief. Reply with exactly PASS on line one only if all checks pass, otherwise NEEDS_REVISION. Line two must list only independently verified checks as space-separated tokens ORIGINAL BRAND SAFE. Omit uncertain checks. Follow with actionable bullets.',
  ].join('\n');

  const res = await runVisionForensics(previewPathOrB64, prompt);
  if (!res.ok) {
    return {
      ok: false,
      provider: res.provider,
      model: res.model,
      passed: false,
      report: '',
      error: res.error,
    };
  }
  return {
    ok: true,
    provider: res.provider,
    model: res.model,
    ...parseReviewVerdict(res.analysis),
    preview_sha256: res.preview_sha256,
    report: res.analysis,
  };
}

/**
 * Resolve a standalone Vercel AI SDK LanguageModel for direct /api/chat calls with engine="vercel-ai".
 */
export function buildDirectVercelModel(opts: {
  provider?: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
}): { model: LanguageModel; provider: string; modelId: string } {
  const provider = opts.provider || 'openai-compatible';
  if (provider === 'google' || provider === 'gemini') {
    const key =
      opts.apiKey ||
      getSecretValue('GOOGLE_GENERATIVE_AI_API_KEY') ||
      getSecretValue('GEMINI_API_KEY') ||
      getSecretValue('GOOGLE_API_KEY');
    if (!key) throw new Error('Missing Gemini API key (set GEMINI_API_KEY in PhotoCraftData/.env.local).');
    const google = createGoogleGenerativeAI({ apiKey: key });
    const modelId = opts.model || DEFAULT_ROUTER_MODELS.geminiFast;
    return { model: google(modelId), provider: 'google', modelId };
  }
  if (provider === 'anthropic') {
    const key = opts.apiKey || getSecretValue('ANTHROPIC_AUTH_TOKEN') || process.env.ANTHROPIC_API_KEY || '';
    if (!key) throw new Error('Missing Anthropic API key.');
    const anthropic = createAnthropic({
      apiKey: key,
      baseURL: opts.baseUrl ? opts.baseUrl.replace(/\/+$/, '') : undefined,
    });
    const modelId = opts.model || getSecretValue('ANTHROPIC_MODEL') || 'glm-5.3';
    return { model: anthropic(modelId), provider: 'anthropic', modelId };
  }
  const baseURL = opts.baseUrl || getSecretValue('JEV_BASE_URL') || 'https://openrouter.ai/api/v1';
  const key =
    opts.apiKey ||
    getSecretValue('OPENROUTER_API_KEY') ||
    getSecretValue('JEV_API_KEY') ||
    getSecretValue('OPENAI_API_KEY') ||
    (baseURL.includes('127.0.0.1') || baseURL.includes('localhost') ? 'local-key' : '');
  if (!key) {
    throw new Error('Missing API key for OpenAI-compatible provider.');
  }
  const openai = createOpenAI({ apiKey: key, baseURL });
  const modelId = opts.model || getSecretValue('DECISION_MODEL') || DEFAULT_ROUTER_MODELS.openrouterFast;
  return { model: openai.chat(modelId), provider, modelId };
}

export interface VercelSubagentsServerOptions {
  readonly researchService?: ResearchScoutService;
  readonly jobKey?: string;
  readonly projectSlug?: string;
}

/**
 * In-process SDK MCP server exposing Vercel AI SDK subagents and Research Scout tools to the Main Claude Brain.
 * Zero extra OS process overhead, zero web/shell/file tools exposed.
 */
export function createVercelSubagentsMcpServer(options: VercelSubagentsServerOptions = {}) {
  const { researchService, jobKey } = options;

  return createSdkMcpServer({
    name: 'vercel-subagents',
    version: '2.0.0',
    instructions:
      'Fast, low-cost Vercel AI SDK subagents for request routing, 8-axis vision forensics, visual QA review, and gated research scout/watchlist sync.',
    tools: [
      tool(
        'vercel_fast_router',
        'Classify a graphic design request into intent, recommended tool, and engine in <1s using fast/free providers (retry cap <= 2).',
        {
          prompt: z.string().describe('User design request to classify'),
          hasReferenceAnalysis: z.boolean().optional().describe('Whether reference analysis data is attached'),
        },
        async (args) => {
          const routed = await fastPreRoute(args.prompt, {
            hasReferenceAnalysis: args.hasReferenceAnalysis,
          });
          return {
            content: [{ type: 'text', text: JSON.stringify(routed, null, 2) }],
          };
        },
      ),
      tool(
        'vercel_vision_forensics',
        'Run 8-axis visual reference forensics via configured VL model (e.g. nvidia/nemotron-3.5-super-vl:free or gemini-3.5-flash-lite).',
        {
          imagePathOrBase64: z.string().describe('Path inside PHOTOCRAFT_ROOT or base64/data URL of the image'),
          instruction: z.string().optional().describe('Optional extra forensics instructions'),
        },
        async (args) => {
          const res = await runVisionForensics(args.imagePathOrBase64, args.instruction);
          return {
            isError: !res.ok,
            content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
          };
        },
      ),
      tool(
        'vercel_qa_reviewer',
        'Critically review a rendered preview PNG against the design brief, Arabic RTL safe zones, and 60/30/10 palette balance.',
        {
          previewPathOrBase64: z.string().describe('Path inside PHOTOCRAFT_ROOT or base64/data URL of preview PNG'),
          brief: z.string().describe('Design brief or goal to verify against'),
          candidate_id: z.string().regex(ID_REGEX).optional().describe('Locally adapted watchlist candidate used for this preview'),
        },
        async (args) => {
          const res = await runQaReviewer(args.previewPathOrBase64, args.brief);
          return {
            isError: !res.ok,
            content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
          };
        },
      ),
      tool(
        'research_scout',
        'Run gated visual inspiration scout (Pinterest -> Behance -> Google) only after trusted studio_preflight confirms a missing local technique.',
        {
          request_id: z.string().regex(ID_REGEX),
          project_slug: z.string().regex(ID_REGEX),
          task: z.string().min(1).max(240),
          need: z.enum(CANONICAL_TECHNIQUE_TAGS),
          brand_profile: z.string().regex(ID_REGEX),
          zone: z.enum(SAFE_ZONES),
        },
        async (args) => {
          if (!researchService) {
            const err = makeResearchError('UNAVAILABLE', 'Research scout service is not wired', null);
            return {
              isError: true,
              content: [{ type: 'text', text: JSON.stringify(err) }],
            };
          }
          if (jobKey && args.project_slug !== options.projectSlug) {
            const error = makeResearchError('DENIED', 'Research project does not match the active job');
            return { isError: true, content: [{ type: 'text', text: JSON.stringify(error) }] };
          }
          const res = await researchService.runScout(args, { jobKey });
          return {
            isError: !res.ok,
            content: [{ type: 'text', text: JSON.stringify(res) }],
          };
        },
      ),
      tool(
        'watchlist_sync',
        'Sync inert technique candidates from the reviewed 9-repository GitHub watchlist only after trusted studio_preflight confirms a gap.',
        {
          request_id: z.string().regex(ID_REGEX),
          project_slug: z.string().regex(ID_REGEX),
          task: z.string().min(1).max(240),
          need: z.enum(CANONICAL_TECHNIQUE_TAGS),
          repo: z.string().min(3).max(160).optional(),
        },
        async (args) => {
          if (!researchService) {
            const err = makeResearchError('UNAVAILABLE', 'Watchlist sync service is not wired', null);
            return {
              isError: true,
              content: [{ type: 'text', text: JSON.stringify(err) }],
            };
          }
          if (jobKey && args.project_slug !== options.projectSlug) {
            const error = makeResearchError('DENIED', 'Research project does not match the active job');
            return { isError: true, content: [{ type: 'text', text: JSON.stringify(error) }] };
          }
          const res = await researchService.runWatchlistSync(args, { jobKey });
          return {
            isError: !res.ok,
            content: [{ type: 'text', text: JSON.stringify(res) }],
          };
        },
      ),
    ],
  });
}
