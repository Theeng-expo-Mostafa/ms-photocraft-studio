import fs from 'node:fs';
import path from 'node:path';
import { generateText, stepCountIs, tool, type ModelMessage } from 'ai';
import { z } from 'zod';
import { normalizeAssetItem, searchFreeAssetsFallback, type NormalizedAssetItem } from './assetsFallback.js';
import {
  CLAUDE_PROVIDER_PROFILES,
  getLastSuccessfulSequence,
  loadDesignerSystemPrompt,
  runClaudeHarnessChat,
  type LoggedToolStep,
} from './claudeHarness.js';
import type { McpManager } from './mcpManager.js';
import { PHOTOCRAFT_ROOT } from './paths.js';
import { snapshotFromRawPreflight, type PreflightSnapshot } from './researchPolicy.js';
import type { ResearchScoutService } from './researchScout.js';
import {
  buildDirectVercelModel,
  DEFAULT_ROUTER_MODELS,
  deterministicFastRoute,
  fastPreRoute,
  type FastRouteResult,
} from './vercelSubagents.js';

export type ChatEngineType = 'claude-agent' | 'vercel-ai' | 'local-studio';

export interface ProviderPreset {
  id: string;
  label: string;
  engine: ChatEngineType;
  provider: string;
  baseUrl: string;
  model: string;
  needsApiKey: boolean;
  note: string;
}

export const CHAT_PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'claude-opencode-go',
    label: 'Claude Harness — OpenCode Go (Default)',
    engine: 'claude-agent',
    provider: 'opencode-go',
    baseUrl: CLAUDE_PROVIDER_PROFILES['opencode-go'].baseUrl,
    model: CLAUDE_PROVIDER_PROFILES['opencode-go'].defaultModel,
    needsApiKey: true,
    note: 'Hybrid Claude Agent SDK main brain (glm-5.3 / kimi-k3.1-pro / hy4-flash) + Vercel AI subagents.',
  },
  {
    id: 'claude-opencode-console',
    label: 'Claude Harness — OpenCode Console',
    engine: 'claude-agent',
    provider: 'opencode-console',
    baseUrl: CLAUDE_PROVIDER_PROFILES['opencode-console'].baseUrl,
    model: CLAUDE_PROVIDER_PROFILES['opencode-console'].defaultModel,
    needsApiKey: true,
    note: 'Claude Agent SDK via OpenCode Console Anthropic-compatible endpoint.',
  },
  {
    id: 'claude-openrouter',
    label: 'Claude Harness — OpenRouter Anthropic',
    engine: 'claude-agent',
    provider: 'openrouter',
    baseUrl: CLAUDE_PROVIDER_PROFILES.openrouter.baseUrl,
    model: CLAUDE_PROVIDER_PROFILES.openrouter.defaultModel,
    needsApiKey: true,
    note: 'Claude Agent SDK via OpenRouter Anthropic endpoint (ANTHROPIC_API_KEY cleared).',
  },
  {
    id: 'claude-local',
    label: 'Claude Harness — Local (~/.claude)',
    engine: 'claude-agent',
    provider: 'local-claude',
    baseUrl: '',
    model: '',
    needsApiKey: false,
    note: 'Inherits ~/.claude/settings.json with user/project/local settingSources.',
  },
  {
    id: 'local-mcp',
    label: 'Local MCP (100% Free / Offline)',
    engine: 'local-studio',
    provider: 'local',
    baseUrl: '',
    model: 'deterministic-router',
    needsApiKey: false,
    note: 'Zero external keys: runs MCP tools, offline hybrid memory, and asset search directly.',
  },
  {
    id: 'openrouter-free-router',
    label: 'OpenRouter Free (Vercel AI)',
    engine: 'vercel-ai',
    provider: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: DEFAULT_ROUTER_MODELS.openrouterFast,
    needsApiKey: true,
    note: 'Fast low-cost Vercel AI SDK direct mode using OpenRouter free models.',
  },
  {
    id: 'gemini-free',
    label: 'Google Gemini Flash Lite (Vercel AI)',
    engine: 'vercel-ai',
    provider: 'google',
    baseUrl: '',
    model: DEFAULT_ROUTER_MODELS.geminiFast,
    needsApiKey: true,
    note: 'Uses GEMINI_API_KEY stored in PhotoCraftData/.env.local.',
  },
  {
    id: 'ollama-local',
    label: 'Ollama Local (Vercel AI)',
    engine: 'vercel-ai',
    provider: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
    needsApiKey: false,
    note: 'Connects to local Ollama server with no API key required.',
  },
];

export interface ChatRequest {
  engine?: string;
  provider?: string;
  providerProfile?: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  designMd?: string;
  projectSlug?: string;
  referenceAnalysis?: Record<string, unknown> | null;
}

export interface PreflightInfo {
  ok: boolean;
  profile?: string;
  mcpToolsCount?: number;
  recipesCount?: number;
  memoryHitTitles: string[];
  designerConstitutionLoaded: boolean;
  skillLoaded: boolean;
}

export interface ToolTraceItem {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
}

export interface ChatResponse {
  ok: boolean;
  engine: ChatEngineType;
  provider: string;
  model: string;
  router: string;
  routeDecision: FastRouteResult;
  reply: string;
  toolTrace: ToolTraceItem[];
  assets: NormalizedAssetItem[];
  /** String matching Rust panel http_worker.rs (preflightSummary.as_str()). */
  preflightSummary: string;
  /** Structured metadata for API consumers. */
  preflight: PreflightInfo;
  loggedSequence: LoggedToolStep[];
  costUsd?: number;
  warning?: string;
  error?: string;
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

function formatPreflightSummaryString(info: PreflightInfo): string {
  const parts: string[] = [];
  if (info.profile) parts.push(`mode=${info.profile}`);
  if (info.mcpToolsCount !== undefined) parts.push(`tools=${info.mcpToolsCount}`);
  if (info.recipesCount !== undefined) parts.push(`recipes=${info.recipesCount}`);
  if (info.memoryHitTitles.length > 0) parts.push(`memory=${info.memoryHitTitles.slice(0, 3).join(', ')}`);
  return parts.length > 0 ? parts.join(' | ') : info.ok ? 'preflight ok' : 'preflight unavailable';
}

export async function gatherPreflightContext(
  req: ChatRequest,
  mcp: McpManager,
  trace: ToolTraceItem[],
): Promise<{ preflightData: Record<string, unknown> | null; info: PreflightInfo; summaryText: string }> {
  const designerDoc = readCompactDoc('studio-brain/DESIGNER_AGENT.md', 400);
  const skillDoc = readCompactDoc('skills/photocraft-studio/SKILL.md', 400);
  const lastUser = [...req.messages].reverse().find((m) => m.role === 'user')?.content?.trim() || 'studio session';

  let preflightData: Record<string, unknown> | null = null;
  let info: PreflightInfo = {
    ok: false,
    memoryHitTitles: [],
    designerConstitutionLoaded: designerDoc.length > 0,
    skillLoaded: skillDoc.length > 0,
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
      info = {
        ok: true,
        profile: String(rt.effective_mode || rt.profile || 'auto'),
        mcpToolsCount: Number(caps.mcp_tools_count || mcp.listAllTools().length || 0),
        recipesCount: Number(caps.recipes_count || 0),
        memoryHitTitles: hits.map((h) => String(h.title || '')).filter(Boolean).slice(0, 5),
        designerConstitutionLoaded: designerDoc.length > 0,
        skillLoaded: skillDoc.length > 0,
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

  return { preflightData, info, summaryText: formatPreflightSummaryString(info) };
}

function buildContextBlocks(
  req: ChatRequest,
  preflightData: Record<string, unknown> | null,
  routeDecision: FastRouteResult,
): string[] {
  const blocks: string[] = [];
  blocks.push(`Fast pre-router classification: ${JSON.stringify(routeDecision)}`);
  if (preflightData) {
    blocks.push(`Live studio_preflight output:\n${JSON.stringify(preflightData).slice(0, 3200)}`);
  }
  if (req.projectSlug?.trim()) {
    blocks.push(`Active project slug: ${req.projectSlug.trim()}`);
  }
  if (req.designMd?.trim()) {
    blocks.push(`Active DESIGN.md:\n${req.designMd.slice(0, 3500)}`);
  }
  if (req.referenceAnalysis) {
    blocks.push(`Attached reference forensics:\n${JSON.stringify(req.referenceAnalysis).slice(0, 2200)}`);
  }
  return blocks;
}

function buildVercelTools(mcp: McpManager, trace: ToolTraceItem[], collectedAssets: NormalizedAssetItem[]) {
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
      description: 'Mandatory preflight check returning runtime, memory hits, and live capabilities.',
      inputSchema: z.object({
        task: z.string(),
        project_slug: z.string().default(''),
        include_commands_filter: z.string().default(''),
      }),
      execute: async (args) => run('studio_preflight', args),
    }),
    get_state: tool({
      description: 'Inspect active PhotoCraft session, dimensions, layers, and fonts.',
      inputSchema: z.object({}),
      execute: async () => run('get_state', {}),
    }),
    search_fonts: tool({
      description: 'Search local CRAFT_FONT_STORE and Google Arabic fonts.',
      inputSchema: z.object({
        query: z.string().default(''),
        source: z.enum(['all', 'local', 'google']).default('all'),
      }),
      execute: async (args) => run('search_fonts', args),
    }),
    search_free_assets: tool({
      description: 'Search free licensed icons/photos (Iconify, Openverse, optional Pexels/Pixabay).',
      inputSchema: z.object({
        query: z.string(),
        category: z.string().default(''),
        source: z.string().default('all'),
        limit: z.number().int().min(1).max(20).default(8),
      }),
      execute: async (args) => {
        if (mcp.hasTool('search_free_assets')) {
          const data = await run('search_free_assets', args);
          const rawList =
            Array.isArray(data)
              ? data
              : ((data as Record<string, unknown>)?.assets as unknown[]) ||
                ((data as Record<string, unknown>)?.results as unknown[]) ||
                [];
          for (const item of rawList) {
            if (item && typeof item === 'object') {
              collectedAssets.push(normalizeAssetItem(item as Record<string, unknown>, args.category));
            }
          }
          return data;
        }
        const items = await searchFreeAssetsFallback(args);
        collectedAssets.push(...items);
        trace.push({ tool: 'search_free_assets', args, ok: true, summary: `fallback: ${items.length} items` });
        return { ok: true, assets: items };
      },
    }),
    run_recipe: tool({
      description: 'Run a reusable recipe from studio-brain/learned_recipes.json.',
      inputSchema: z.object({
        recipe_name: z.string(),
        params: z.record(z.string(), z.unknown()).default({}),
      }),
      execute: async (args) => run('run_recipe', args),
    }),
    memory_search_and_learn: tool({
      description: 'Search or learn from studio-brain hybrid semantic memory.',
      inputSchema: z.object({
        action: z.enum(['search', 'learn', 'list', 'stats', 'reindex_recipes']),
        query_or_entry: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
        kind: z.string().optional(),
        top_k: z.number().int().min(1).max(30).default(5),
      }),
      execute: async (args) => run('memory_search_and_learn', args),
    }),
  };
}

function failedProviderChat(params: {
  engine: ChatEngineType;
  provider: string;
  model: string;
  error: string;
  routeDecision: FastRouteResult;
  info: PreflightInfo;
  summaryText: string;
  trace: ToolTraceItem[];
  loggedSequence?: LoggedToolStep[];
}): ChatResponse {
  const { engine, provider, model, error, routeDecision, info, summaryText, trace, loggedSequence } = params;
  return {
    ok: false, engine, provider, model, router: engine + ':' + provider,
    routeDecision, error, reply: error, toolTrace: trace, assets: [],
    preflightSummary: summaryText, preflight: info, loggedSequence: loggedSequence ?? [],
  };
}

async function runLocalStudioRouter(params: {
  req: ChatRequest;
  mcp: McpManager;
  routeDecision: FastRouteResult;
  preflightData: Record<string, unknown> | null;
  info: PreflightInfo;
  summaryText: string;
  trace: ToolTraceItem[];
  warning?: string;
}): Promise<ChatResponse> {
  const { req, mcp, routeDecision, preflightData, info, summaryText, trace, warning } = params;
  const lastUser = [...req.messages].reverse().find((m) => m.role === 'user')?.content?.trim() || '';
  const assets: NormalizedAssetItem[] = [];

  if (routeDecision.intent === 'reference_forensics' && req.referenceAnalysis) {
    const pal = (req.referenceAnalysis.palette_60_30_10 || {}) as Record<string, unknown>;
    const match = (req.referenceAnalysis.suggested_brand_profile || {}) as Record<string, unknown>;
    const reply = [
      'Reference forensics summary (with `studio_preflight`):',
      `- 60/30/10 palette: ${String(pal.primary_60 || '-')} / ${String(pal.secondary_30 || '-')} / ${String(pal.accent_10 || '-')}`,
      `- Nearest brand profile: ${String(match.profile || '-')} (${String(match.label || '')})`,
      `- Suggested safe zone: ${String(req.referenceAnalysis.suggested_safe_zone || 'ig_3_4')}`,
    ].join('\n');
    return {
      ok: true,
      engine: 'local-studio',
      provider: 'local-mcp',
      model: 'deterministic-router',
      router: `${routeDecision.provider}:${routeDecision.model}`,
      routeDecision,
      reply,
      toolTrace: trace,
      assets,
      preflightSummary: summaryText,
      preflight: info,
      loggedSequence: getLastSuccessfulSequence(),
      warning,
    };
  }

  if (routeDecision.intent === 'asset_search') {
    const q = routeDecision.query || lastUser;
    if (mcp.hasTool('search_free_assets')) {
      try {
        const res = await mcp.callTool('search_free_assets', { query: q, category: '', source: 'all', limit: 8 });
        trace.push({ tool: 'search_free_assets', args: { query: q }, ok: res.ok, summary: res.rawText.slice(0, 200) });
        const d = (res.data || {}) as Record<string, unknown>;
        const raw = Array.isArray(d) ? d : ((d.assets || d.results || []) as unknown[]);
        for (const item of raw) {
          if (item && typeof item === 'object') assets.push(normalizeAssetItem(item as Record<string, unknown>));
        }
      } catch (err) {
        trace.push({
          tool: 'search_free_assets',
          args: { query: q },
          ok: false,
          summary: err instanceof Error ? err.message : String(err),
        });
      }
    }
    if (assets.length === 0) {
      const fallbackItems = await searchFreeAssetsFallback({ query: q, limit: 8 });
      assets.push(...fallbackItems);
    }
    return {
      ok: true,
      engine: 'local-studio',
      provider: 'local-mcp',
      model: 'deterministic-router',
      router: `${routeDecision.provider}:${routeDecision.model}`,
      routeDecision,
      reply:
        assets.length > 0
          ? `Found ${assets.length} free licensed assets for "${q}". Click Insert as Layer to add any asset.`
          : `No free assets found for "${q}". Try a shorter English keyword or add Pexels/Pixabay keys in Settings.`,
      toolTrace: trace,
      assets,
      preflightSummary: summaryText,
      preflight: info,
      loggedSequence: getLastSuccessfulSequence(),
      warning,
    };
  }

  if (routeDecision.intent === 'font_search') {
    const q = (routeDecision.query || 'arabic').slice(0, 24);
    try {
      const res = await mcp.callTool('search_fonts', { query: q, source: 'all' });
      trace.push({ tool: 'search_fonts', args: { query: q }, ok: res.ok, summary: res.rawText.slice(0, 200) });
      const data = res.data as { local?: { files?: Array<{ file: string }> }; google?: Array<{ family: string }> };
      const localCount = data?.local?.files?.length ?? 0;
      const googleNames = (data?.google || []).slice(0, 6).map((g) => g.family).join(', ');
      return {
        ok: true,
        engine: 'local-studio',
        provider: 'local-mcp',
        model: 'deterministic-router',
        router: `${routeDecision.provider}:${routeDecision.model}`,
        routeDecision,
        reply: `Font search (${q}): ${localCount} local files | Google Arabic suggestions: ${googleNames || 'none'}`,
        toolTrace: trace,
        assets,
        preflightSummary: summaryText,
        preflight: info,
        loggedSequence: getLastSuccessfulSequence(),
        warning,
      };
    } catch (err) {
      trace.push({
        tool: 'search_fonts',
        args: { query: q },
        ok: false,
        summary: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const hits = ((preflightData?.memory_hits || []) as Array<{ title?: string; kind?: string; score?: number }>);
  const toolsCount = info.mcpToolsCount || mcp.listAllTools().length;
  const lines = [
    `Local Studio router ready (${info.profile || 'auto'} | ${toolsCount} MCP tools | ${info.recipesCount || 0} recipes).`,
    hits.length > 0
      ? `Top memory matches: ${hits.slice(0, 3).map((h) => `${h.title || '-'} (${h.score ?? '-'})`).join(', ')}`
      : '',
    req.designMd?.trim() ? 'DESIGN.md context attached.' : '',
    'Switch to Claude Agent SDK (opencode-go default) in Settings for full multi-step hybrid orchestration.',
  ].filter(Boolean);

  return {
    ok: true,
    engine: 'local-studio',
    provider: 'local-mcp',
    model: 'deterministic-router',
    router: `${routeDecision.provider}:${routeDecision.model}`,
    routeDecision,
    reply: lines.join('\n'),
    toolTrace: trace,
    assets,
    preflightSummary: summaryText,
    preflight: info,
    loggedSequence: getLastSuccessfulSequence(),
    warning,
  };
}

function normalizeEngine(raw?: string): ChatEngineType {
  if (raw === 'claude-agent') return 'claude-agent';
  if (raw === 'vercel-ai') return 'vercel-ai';
  return 'local-studio';
}

export async function runChat(
  req: ChatRequest,
  mcp: McpManager,
  opts: { researchService?: ResearchScoutService; jobKey?: string; abortController?: AbortController } = {},
): Promise<ChatResponse> {
  const trace: ToolTraceItem[] = [];
  const lastUser = [...req.messages].reverse().find((m) => m.role === 'user')?.content?.trim() || '';
  const projectSlug = (req.projectSlug || '').trim();
  const jobKey = opts.jobKey ?? `chat:${projectSlug || 'default'}:${crypto.randomUUID()}`;

  const requestedEngine = normalizeEngine(req.engine);
  // Local Studio is explicitly selected: never send its prompt to a cloud pre-router.
  const [routeDecision, preflight] = await Promise.all([
    requestedEngine === 'local-studio'
      ? deterministicFastRoute(lastUser, Boolean(req.referenceAnalysis))
      : fastPreRoute(lastUser, { hasReferenceAnalysis: Boolean(req.referenceAnalysis) }),
    gatherPreflightContext(req, mcp, trace),
  ]);

  // Decode trusted snapshot ONLY from raw preflightData (never from summaryText).
  const preflightSnapshot: PreflightSnapshot | null = snapshotFromRawPreflight(
    preflight.preflightData,
    projectSlug,
    lastUser.slice(0, 240),
    Date.now(),
  );

  const extraContext = buildContextBlocks(req, preflight.preflightData, routeDecision);

  if (requestedEngine === 'claude-agent') {
    const profileId =
      req.providerProfile ||
      (req.provider && req.provider in CLAUDE_PROVIDER_PROFILES ? req.provider : undefined);
    const harnessRes = await runClaudeHarnessChat({
      prompt: lastUser || 'Inspect the active canvas and report readiness.',
      profileId,
      baseUrl: req.baseUrl,
      apiKey: req.apiKey,
      model: req.model,
      mcpManager: mcp,
      extraContext,
      abortController: opts.abortController,
      preflightAlreadyDone: preflight.info.ok,
      preflightSnapshot,
      projectSlug: projectSlug || undefined,
      researchService: opts.researchService,
      jobKey,
    });

    for (const step of harnessRes.loggedSteps) {
      trace.push({
        tool: step.tool,
        args: step.args,
        ok: step.ok !== false,
        summary: step.durationMs !== undefined ? `${step.durationMs}ms` : 'ok',
      });
    }

    if (harnessRes.ok) {
      return {
        ok: true,
        engine: 'claude-agent',
        provider: harnessRes.profile,
        model: harnessRes.model,
        router: `claude-agent:${harnessRes.profile}`,
        routeDecision,
        reply: harnessRes.reply,
        toolTrace: trace,
        assets: [],
        preflightSummary: preflight.summaryText,
        preflight: preflight.info,
        loggedSequence: harnessRes.loggedSteps,
        costUsd: harnessRes.costUsd,
      };
    }

    return failedProviderChat({
      engine: 'claude-agent',
      provider: harnessRes.profile,
      model: harnessRes.model,
      error: 'Claude Agent SDK unavailable: ' + harnessRes.error,
      routeDecision, info: preflight.info, summaryText: preflight.summaryText, trace,
      loggedSequence: harnessRes.loggedSteps,
    });
  }

  if (requestedEngine === 'vercel-ai') {
    const collectedAssets: NormalizedAssetItem[] = [];
    try {
      const { model, provider, modelId } = buildDirectVercelModel({
        provider: req.provider,
        model: req.model,
        baseUrl: req.baseUrl,
        apiKey: req.apiKey,
      });
      const system = loadDesignerSystemPrompt(extraContext);
      const messages: ModelMessage[] = req.messages.map((m) => ({
        role: m.role,
        content: m.content,
      }));
      const result = await generateText({
        model,
        system,
        messages,
        tools: buildVercelTools(mcp, trace, collectedAssets),
        stopWhen: stepCountIs(5),
      });
      return {
        ok: true,
        engine: 'vercel-ai',
        provider,
        model: modelId,
        router: `vercel-ai:${provider}`,
        routeDecision,
        reply: result.text || 'Completed request via Vercel AI SDK.',
        toolTrace: trace,
        assets: collectedAssets,
        preflightSummary: preflight.summaryText,
        preflight: preflight.info,
        loggedSequence: getLastSuccessfulSequence(),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return failedProviderChat({
        engine: 'vercel-ai',
        provider: req.provider || 'openai-compatible',
        model: req.model || '',
        error: 'Vercel AI SDK unavailable: ' + msg,
        routeDecision, info: preflight.info, summaryText: preflight.summaryText, trace,
      });
    }
  }

  return runLocalStudioRouter({
    req,
    mcp,
    routeDecision,
    preflightData: preflight.preflightData,
    info: preflight.info,
    summaryText: preflight.summaryText,
    trace,
  });
}
