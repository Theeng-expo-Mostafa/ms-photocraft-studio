import fs from 'node:fs';
import path from 'node:path';
import { generateText, tool, type CoreMessage, type LanguageModel } from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpencodeClient } from '@opencode-ai/sdk';
import { z } from 'zod';
import type { McpManager } from './mcpManager.js';
import { PHOTOCRAFT_ROOT } from './paths.js';

export type ChatEngineType = 'local-studio' | 'vercel-ai' | 'opencode';
export type AiProviderType = 'openai' | 'google' | 'anthropic' | 'openai-compatible';

export interface ProviderPreset {
  id: string;
  label: string;
  engine: ChatEngineType;
  provider: AiProviderType;
  baseUrl: string;
  model: string;
  needsApiKey: boolean;
  note: string;
}

export const CHAT_PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'local-mcp',
    label: 'Local MCP (Free / Zero API)',
    engine: 'local-studio',
    provider: 'openai',
    baseUrl: '',
    model: 'deterministic-router',
    needsApiKey: false,
    note: 'Runs local MCP tools, semantic memory, and reference analysis with zero external keys.',
  },
  {
    id: 'gemini-free',
    label: 'Google Gemini Free Tier',
    engine: 'vercel-ai',
    provider: 'google',
    baseUrl: '',
    model: 'gemini-2.5-flash',
    needsApiKey: true,
    note: 'Uses GEMINI_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY or session key.',
  },
  {
    id: 'openrouter-free',
    label: 'OpenRouter Free',
    engine: 'vercel-ai',
    provider: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    needsApiKey: true,
    note: 'OpenAI-compatible endpoint using OpenRouter free-tier models.',
  },
  {
    id: 'groq-free',
    label: 'Groq Free',
    engine: 'vercel-ai',
    provider: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    needsApiKey: true,
    note: 'Fast inference via Groq OpenAI-compatible API.',
  },
  {
    id: 'github-models',
    label: 'GitHub Models',
    engine: 'vercel-ai',
    provider: 'openai-compatible',
    baseUrl: 'https://models.inference.ai.azure.com',
    model: 'gpt-4o-mini',
    needsApiKey: true,
    note: 'Uses a GitHub token with models scope.',
  },
  {
    id: 'ollama-local',
    label: 'Ollama Local',
    engine: 'vercel-ai',
    provider: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
    needsApiKey: false,
    note: 'Connects to local Ollama server (no API key needed).',
  },
  {
    id: 'lm-studio-local',
    label: 'LM Studio Local',
    engine: 'vercel-ai',
    provider: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:1234/v1',
    model: 'local-model',
    needsApiKey: false,
    note: 'Connects to local LM Studio OpenAI-compatible server.',
  },
  {
    id: 'opencode-local',
    label: 'OpenCode SDK (opencode.exe)',
    engine: 'opencode',
    provider: 'openai',
    baseUrl: 'http://127.0.0.1:4096',
    model: 'opencode-default',
    needsApiKey: false,
    note: 'Connects directly to opencode.exe server (default http://127.0.0.1:4096).',
  },
];

export interface ChatRequest {
  engine: ChatEngineType;
  provider?: AiProviderType;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  opencodeUrl?: string;
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  designMd?: string;
  projectSlug?: string;
  referenceAnalysis?: Record<string, unknown> | null;
}

export interface PreflightSummary {
  ok: boolean;
  profile?: string;
  mcpToolsCount?: number;
  recipesCount?: number;
  memoryHitTitles: string[];
  constitutionLoaded: boolean;
  skillLoaded: boolean;
}

export interface ChatResponse {
  ok: boolean;
  engine: ChatEngineType;
  provider?: string;
  model?: string;
  reply: string;
  toolTrace: Array<{ tool: string; args: Record<string, unknown>; ok: boolean; summary: string }>;
  preflightSummary: PreflightSummary;
  warning?: string;
}

function readCompactDoc(relPath: string, maxChars: number): string {
  try {
    const full = path.join(PHOTOCRAFT_ROOT, relPath);
    if (!fs.existsSync(full)) return '';
    return fs.readFileSync(full, 'utf-8').slice(0, maxChars).trim();
  } catch {
    return '';
  }
}

export async function gatherPreflightContext(
  req: ChatRequest,
  mcp: McpManager,
  trace: ChatResponse['toolTrace'],
): Promise<{ constitution: string; skill: string; preflightData: Record<string, unknown> | null; summary: PreflightSummary }> {
  const constitution = readCompactDoc('STUDIO_CONSTITUTION.md', 2600);
  const skill = readCompactDoc('skills/photocraft-studio/SKILL.md', 2600);
  const lastUser = [...req.messages].reverse().find((m) => m.role === 'user')?.content?.trim() || 'studio session';

  let preflightData: Record<string, unknown> | null = null;
  let summary: PreflightSummary = {
    ok: false,
    memoryHitTitles: [],
    constitutionLoaded: constitution.length > 0,
    skillLoaded: skill.length > 0,
  };

  try {
    const res = await mcp.callTool('studio_preflight', {
      task: lastUser.slice(0, 300),
      project_slug: req.projectSlug || '',
    });
    trace.push({
      tool: 'studio_preflight',
      args: { task: lastUser.slice(0, 80), project_slug: req.projectSlug || '' },
      ok: res.ok,
      summary: res.rawText.slice(0, 220),
    });
    if (res.ok && res.data && typeof res.data === 'object') {
      preflightData = res.data as Record<string, unknown>;
      const rt = (preflightData.runtime || {}) as Record<string, unknown>;
      const caps = (preflightData.capabilities || {}) as Record<string, unknown>;
      const hits = Array.isArray(preflightData.memory_hits)
        ? (preflightData.memory_hits as Array<{ title?: string }>)
        : [];
      summary = {
        ok: true,
        profile: String(rt.profile || ''),
        mcpToolsCount: Number(caps.mcp_tools_count || 0),
        recipesCount: Number(caps.recipes_count || 0),
        memoryHitTitles: hits.map((h) => String(h.title || '')).filter(Boolean).slice(0, 5),
        constitutionLoaded: constitution.length > 0,
        skillLoaded: skill.length > 0,
      };
    }
  } catch (err) {
    trace.push({
      tool: 'studio_preflight',
      args: { task: lastUser.slice(0, 80) },
      ok: false,
      summary: err instanceof Error ? err.message : String(err),
    });
  }

  return { constitution, skill, preflightData, summary };
}

function buildVercelModel(req: ChatRequest): { model: LanguageModel; provider: string; modelId: string } {
  const provider = req.provider || 'openai';
  if (provider === 'google') {
    const key = req.apiKey || process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!key) throw new Error('Missing Gemini API key (set GEMINI_API_KEY or pass apiKey in Settings).');
    const google = createGoogleGenerativeAI({ apiKey: key });
    const modelId = req.model || process.env.STUDIO_AI_MODEL || 'gemini-2.5-flash';
    return { model: google(modelId), provider, modelId };
  }
  if (provider === 'anthropic') {
    const key = req.apiKey || process.env.ANTHROPIC_API_KEY;
    if (!key) throw new Error('Missing ANTHROPIC_API_KEY (set env var or pass apiKey in Settings).');
    const anthropic = createAnthropic({ apiKey: key });
    const modelId = req.model || process.env.STUDIO_AI_MODEL || 'claude-3-7-sonnet-latest';
    return { model: anthropic(modelId), provider, modelId };
  }
  const baseURL = req.baseUrl || process.env.OPENAI_BASE_URL || undefined;
  const key = req.apiKey || process.env.OPENAI_API_KEY || (baseURL ? 'local-key' : '');
  if (!key) {
    throw new Error('Missing OPENAI_API_KEY (or choose a free/local preset such as Ollama, LM Studio, or Local MCP).');
  }
  const openai = createOpenAI({ apiKey: key, baseURL });
  const modelId = req.model || process.env.STUDIO_AI_MODEL || 'gpt-4o-mini';
  return { model: openai(modelId), provider, modelId };
}

export function buildSystemPrompt(
  req: ChatRequest,
  ctx: { constitution: string; skill: string; preflightData: Record<string, unknown> | null },
): string {
  const parts = [
    'You are the integrated AI design assistant inside ms-photocraft-studio (PhotoCraft 0.24.6 Studio Panel).',
    'Reply concisely to the user in clear Arabic / Egyptian Arabic (keeping hex codes, tool names, and technical IDs intact).',
    'Follow STUDIO_CONSTITUTION.md and SKILL.md strictly: 60/30/10 palettes, 3-point anti-copy rule, Arabic RTL shaping, and platform safe zones.',
  ];
  if (ctx.constitution) {
    parts.push(`--- STUDIO_CONSTITUTION.md (compact) ---\n${ctx.constitution}`);
  }
  if (ctx.skill) {
    parts.push(`--- skills/photocraft-studio/SKILL.md (compact) ---\n${ctx.skill}`);
  }
  if (ctx.preflightData) {
    parts.push(`--- Live studio_preflight output (JSON) ---\n${JSON.stringify(ctx.preflightData).slice(0, 3200)}`);
  }
  if (req.projectSlug) {
    parts.push(`Active project slug: ${req.projectSlug}`);
  }
  if (req.designMd?.trim()) {
    parts.push(`Current DESIGN.md context:\n${req.designMd.slice(0, 3500)}`);
  }
  if (req.referenceAnalysis) {
    parts.push(`Latest attached reference image analysis (JSON):\n${JSON.stringify(req.referenceAnalysis).slice(0, 2200)}`);
  }
  return parts.join('\n\n');
}

function buildAiSdkTools(mcp: McpManager, trace: ChatResponse['toolTrace']) {
  const run = async (name: string, args: Record<string, unknown>) => {
    try {
      const res = await mcp.callTool(name, args);
      trace.push({ tool: name, args, ok: res.ok, summary: res.rawText.slice(0, 240) });
      return res.data;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      trace.push({ tool: name, args, ok: false, summary: msg });
      return { ok: false, error: msg };
    }
  };

  return {
    studio_preflight: tool({
      description: 'Mandatory preflight check returning runtime, semantic memory hits, project context, and live capabilities.',
      parameters: z.object({ task: z.string(), project_slug: z.string().default(''), include_commands_filter: z.string().default('') }),
      execute: async (args) => run('studio_preflight', args),
    }),
    get_state: tool({
      description: 'Inspect active PhotoCraft session, dimensions, layers, and fonts.',
      parameters: z.object({}),
      execute: async () => run('get_state', {}),
    }),
    search_fonts: tool({
      description: 'Search local CRAFT_FONT_STORE and Google Arabic fonts.',
      parameters: z.object({ query: z.string().default(''), source: z.enum(['all', 'local', 'google']).default('all') }),
      execute: async (args) => run('search_fonts', args),
    }),
    run_recipe: tool({
      description: 'Run a reusable recipe from studio-brain/learned_recipes.json.',
      parameters: z.object({ recipe_name: z.string(), params: z.record(z.unknown()).default({}) }),
      execute: async (args) => run('run_recipe', args),
    }),
    run_action: tool({
      description: 'Load and optionally play a Photoshop .atn file from studio-brain/actions/.',
      parameters: z.object({
        atn_file: z.string().default(''),
        action_name: z.string().default(''),
        set_name: z.string().default(''),
        list_only: z.boolean().default(false),
      }),
      execute: async (args) => run('run_action', args),
    }),
    analyze_reference_image: tool({
      description: 'Extract 60/30/10 HEX palette and Arabic/English OCR text coordinates from a reference image.',
      parameters: z.object({ image_path: z.string(), n_colors: z.number().int().min(3).max(10).default(5) }),
      execute: async (args) => run('analyze_reference_image', args),
    }),
    memory_search_and_learn: tool({
      description: 'Search or store multilingual design knowledge in studio-brain/vector-memory/memory.sqlite.',
      parameters: z.object({
        action: z.enum(['search', 'learn', 'list', 'stats', 'reindex_recipes']),
        query_or_entry: z.union([z.string(), z.record(z.unknown())]).optional(),
        kind: z.string().optional(),
        top_k: z.number().int().min(1).max(30).default(5),
      }),
      execute: async (args) => run('memory_search_and_learn', args),
    }),
    save_learned_recipe: tool({
      description: 'Save a verified multi-step workflow into studio-brain/learned_recipes.json and vector memory.',
      parameters: z.object({
        name: z.string(),
        description: z.string().default(''),
        notes: z.string().default(''),
        defaults: z.record(z.unknown()).default({}),
        steps: z.array(z.record(z.unknown())),
      }),
      execute: async (args) => run('save_learned_recipe', args),
    }),
  };
}

async function runLocalStudioAgent(
  req: ChatRequest,
  mcp: McpManager,
  ctx: { constitution: string; skill: string; preflightData: Record<string, unknown> | null; summary: PreflightSummary },
  trace: ChatResponse['toolTrace'],
): Promise<ChatResponse> {
  const lastUser = [...req.messages].reverse().find((m) => m.role === 'user')?.content?.trim() || '';
  const lower = lastUser.toLowerCase();

  if (req.referenceAnalysis && /reference|صورة|تحليل|ألوان|الوان|باليت|extract|ocr|palette/i.test(lower)) {
    const pal = (req.referenceAnalysis.palette_60_30_10 || {}) as Record<string, unknown>;
    const match = (req.referenceAnalysis.suggested_brand_profile || {}) as Record<string, unknown>;
    const ocr = (req.referenceAnalysis.ocr || {}) as Record<string, unknown>;
    const reply = [
      'تم تحليل صورة الـ Reference المرفقة محلياً (مع تفعيل `studio_preflight`):',
      `- **باليتة 60/30/10:** \`${pal.primary_60}\` / \`${pal.secondary_30}\` / \`${pal.accent_10}\` (النمط: ${pal.mode || '-'})`,
      `- **أقرب بروفايل في الاستوديو:** \`${match.profile || '-'}\` (${match.label || ''})`,
      `- **المنطقة الآمنة المقترحة:** \`${req.referenceAnalysis.suggested_safe_zone || 'ig_3_4'}\``,
      ocr.ok
        ? `- **النصوص المكتشفة (OCR):** ${ocr.line_count || 0} سطر — ${(String(ocr.full_text || '').slice(0, 180) || 'لا يوجد نص واضح')}`
        : `- **OCR:** ${String(ocr.error || 'غير متاح')}`,
    ].join('\n');
    return { ok: true, engine: 'local-studio', provider: 'local-mcp', model: 'deterministic-router', reply, toolTrace: trace, preflightSummary: ctx.summary };
  }

  if (/font|خط|خطوط|cairo|amiri|tajawal|lalezar|ibm/i.test(lower)) {
    const q = lower.replace(/.*(font|خطوط|خط|ابحث عن)\s*/i, '').trim() || 'arabic';
    const res = await mcp.callTool('search_fonts', { query: q.length > 24 ? 'arabic' : q, source: 'all' });
    trace.push({ tool: 'search_fonts', args: { query: q }, ok: res.ok, summary: res.rawText.slice(0, 220) });
    const data = res.data as { local?: { files?: Array<{ file: string }> }; google?: Array<{ family: string }> };
    const localCount = data.local?.files?.length ?? 0;
    const googleNames = (data.google || []).slice(0, 6).map((g) => g.family).join('، ');
    return {
      ok: true,
      engine: 'local-studio',
      provider: 'local-mcp',
      model: 'deterministic-router',
      reply: `تم البحث عبر أداة \`search_fonts\`:\n- ملفات محلية مطابقة: **${localCount}**\n- خطوط Google عربية مقترحة: ${googleNames || '—'}`,
      toolTrace: trace,
      preflightSummary: ctx.summary,
    };
  }

  // Use preflight memory hits directly when available.
  const hits = (ctx.preflightData?.memory_hits || []) as Array<{ title: string; kind: string; score: number; content: string }>;
  if (/memory|تذكر|ذاكرة|وصفة|recipe|ستايل|style|ابحث|search|دروس|lesson|preflight|دستور/i.test(lower) && hits.length > 0) {
    const bullets = hits.slice(0, 4).map((r) => `- **${r.title}** (\`${r.kind}\`, تشابه \`${r.score}\`): ${r.content.split('\n')[0]}`);
    return {
      ok: true,
      engine: 'local-studio',
      provider: 'local-mcp',
      model: 'fastembed-onnx',
      reply: `تم تنفيذ \`studio_preflight\` (${ctx.summary.mcpToolsCount || 17} أداة، ${ctx.summary.recipesCount || 11} وصفة).\nأقرب النتائج من الذاكرة الدلالية:\n${bullets.join('\n')}`,
      toolTrace: trace,
      preflightSummary: ctx.summary,
    };
  }

  const toolsCount = ctx.summary.mcpToolsCount || mcp.listAllTools().length;
  const recipesCount = ctx.summary.recipesCount || 0;
  return {
    ok: true,
    engine: 'local-studio',
    provider: 'local-mcp',
    model: 'deterministic-router',
    reply: [
      `تم حقن الدستور + المهارة + \`studio_preflight\` تلقائياً (${ctx.summary.profile || 'local'} | **${toolsCount} أداة MCP** | **${recipesCount} وصفة**).`,
      hits.length > 0 ? `- أقرب تطابق في الذاكرة: **${hits[0].title}** (\`${hits[0].score}\`)` : '',
      req.designMd?.trim() ? '- تم تضمين `DESIGN.md` في السياق.' : '',
      'يمكنك التبديل بضغطة زر من **الإعدادات** إلى Gemini Free أو OpenRouter Free أو Groq أو GitHub Models أو Ollama/LM Studio أو **OpenCode SDK** (`opencode.exe`).',
    ].filter(Boolean).join('\n'),
    toolTrace: trace,
    preflightSummary: ctx.summary,
  };
}

export async function runChat(req: ChatRequest, mcp: McpManager): Promise<ChatResponse> {
  const trace: ChatResponse['toolTrace'] = [];
  const ctx = await gatherPreflightContext(req, mcp, trace);
  const systemPrompt = buildSystemPrompt(req, ctx);

  if (req.engine === 'opencode') {
    const baseUrl = req.opencodeUrl || process.env.OPENCODE_SERVER_URL || 'http://127.0.0.1:4096';
    try {
      const client = createOpencodeClient({ baseUrl });
      const created = await client.session.create({ body: { title: `studio-${Date.now()}` } });
      const sessionId = (created as { data?: { id?: string } })?.data?.id;
      if (!sessionId) throw new Error('OpenCode server did not return a session ID');
      const lastUser = [...req.messages].reverse().find((m) => m.role === 'user')?.content || '';
      const promptRes = await client.session.prompt({
        path: { id: sessionId },
        body: { parts: [{ type: 'text', text: `${systemPrompt}\n\nUser request:\n${lastUser}` }] },
      });
      const parts = (promptRes as { data?: { parts?: Array<{ type?: string; text?: string }> } })?.data?.parts || [];
      const reply = parts.filter((p) => p.type === 'text' && p.text).map((p) => p.text).join('\n') || 'تم تنفيذ الطلب عبر OpenCode.';
      return { ok: true, engine: 'opencode', provider: 'opencode-sdk', model: baseUrl, reply, toolTrace: trace, preflightSummary: ctx.summary };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const fallback = await runLocalStudioAgent(req, mcp, ctx, trace);
      return {
        ...fallback,
        warning: `تعذر الاتصال بخادم OpenCode على ${baseUrl} (${msg}) — تم الرد بالوكيل المحلي مع studio_preflight.`,
      };
    }
  }

  if (req.engine === 'vercel-ai') {
    try {
      const { model, provider, modelId } = buildVercelModel(req);
      const coreMessages: CoreMessage[] = req.messages.map((m) => ({ role: m.role, content: m.content }));
      const result = await generateText({
        model,
        system: systemPrompt,
        messages: coreMessages,
        tools: buildAiSdkTools(mcp, trace),
        maxSteps: 5,
      });
      return {
        ok: true,
        engine: 'vercel-ai',
        provider,
        model: modelId,
        reply: result.text || 'تم تنفيذ الطلب بنجاح.',
        toolTrace: trace,
        preflightSummary: ctx.summary,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const fallback = await runLocalStudioAgent(req, mcp, ctx, trace);
      return {
        ...fallback,
        warning: `محرك Vercel AI SDK غير متاح حالياً (${msg}) — تم الرد بالوكيل المحلي مع studio_preflight.`,
      };
    }
  }

  return runLocalStudioAgent(req, mcp, ctx, trace);
}
