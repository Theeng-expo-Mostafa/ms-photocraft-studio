import fs from 'node:fs';
import {
  query,
  type AgentDefinition,
  type HookCallback,
  type HookCallbackMatcher,
  type HookEvent,
  type McpServerConfig as SdkMcpServerConfig,
  type Options as ClaudeQueryOptions,
} from '@anthropic-ai/claude-agent-sdk';
import type { McpManager } from './mcpManager.js';
import {
  DATA_DIR,
  DESIGNER_AGENT_FILE,
  PHOTOCRAFT_ROOT,
  TOOL_LOG_FILE,
  isPathInsideRoot,
  isSensitivePath,
} from './paths.js';
import { getEnabledSdkPlugins } from './pluginsManager.js';
import { getSecretValue } from './secretsStore.js';
import { createVercelSubagentsMcpServer } from './vercelSubagents.js';

export type ClaudeProfileId = 'opencode-go' | 'opencode-console' | 'openrouter' | 'local-claude';

export interface ClaudeProfileConfig {
  id: ClaudeProfileId;
  label: string;
  baseUrl: string;
  usesLocalSettings: boolean;
  defaultModel: string;
  defaultOpus: string;
  defaultSonnet: string;
  defaultHaiku: string;
}

export const CLAUDE_PROVIDER_PROFILES: Record<ClaudeProfileId, ClaudeProfileConfig> = {
  'opencode-go': {
    id: 'opencode-go',
    label: 'OpenCode Go (Default)',
    baseUrl: 'https://opencode.ai/inference/go/anthropic',
    usesLocalSettings: false,
    defaultModel: 'glm-5.3',
    defaultOpus: 'glm-5.3',
    defaultSonnet: 'kimi-k3.1-pro',
    defaultHaiku: 'hy4-flash',
  },
  'opencode-console': {
    id: 'opencode-console',
    label: 'OpenCode Console',
    baseUrl: 'https://opencode.ai/inference/anthropic',
    usesLocalSettings: false,
    defaultModel: 'glm-5.3',
    defaultOpus: 'glm-5.3',
    defaultSonnet: 'kimi-k3.1-pro',
    defaultHaiku: 'hy4-flash',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter Anthropic API',
    baseUrl: 'https://openrouter.ai/api',
    usesLocalSettings: false,
    defaultModel: 'anthropic/claude-sonnet-4.5',
    defaultOpus: 'anthropic/claude-opus-4.5',
    defaultSonnet: 'anthropic/claude-sonnet-4.5',
    defaultHaiku: 'anthropic/claude-haiku-4.5',
  },
  'local-claude': {
    id: 'local-claude',
    label: 'Local Claude (~/.claude/settings.json)',
    baseUrl: '',
    usesLocalSettings: true,
    defaultModel: '',
    defaultOpus: '',
    defaultSonnet: '',
    defaultHaiku: '',
  },
};

export const DISALLOWED_CODING_TOOLS = ['Bash', 'Edit', 'Write', 'NotebookEdit'] as const;

export const DEFAULT_MAX_TURNS = 16;
export const DEFAULT_MAX_BUDGET_USD = 0.75;

const DESIGN_EDIT_TOOLS = new Set([
  'photocraft_call',
  'add_styled_text_layer',
  'run_recipe',
  'run_action',
  'insert_asset_layer',
  'remove_masked_object',
  'build_carousel_deck',
  'save_document',
]);

export interface LoggedToolStep {
  timestamp: string;
  tool: string;
  args: Record<string, unknown>;
  durationMs?: number;
}

export interface HarnessSessionState {
  preflightDone: boolean;
  previewReviewed: boolean;
  designEditsCount: number;
  loggedSteps: LoggedToolStep[];
}

export function createHarnessSessionState(): HarnessSessionState {
  return {
    preflightDone: false,
    previewReviewed: false,
    designEditsCount: 0,
    loggedSteps: [],
  };
}

let lastSuccessfulSequence: LoggedToolStep[] = [];

export function getLastSuccessfulSequence(): LoggedToolStep[] {
  return [...lastSuccessfulSequence];
}

export function resolveProfileId(raw?: string): ClaudeProfileId {
  const candidate = (raw || getSecretValue('CLAUDE_AGENT_PROFILE') || 'opencode-go').trim().toLowerCase();
  if (candidate === 'opencode-console') return 'opencode-console';
  if (candidate === 'openrouter') return 'openrouter';
  if (candidate === 'local-claude') return 'local-claude';
  return 'opencode-go';
}

/**
 * Normalize an Anthropic-compatible base URL: strip trailing slashes and NEVER append /v1/messages.
 */
export function normalizeAnthropicBaseUrl(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/v1\/messages$/i, '')
    .replace(/\/messages$/i, '')
    .replace(/\/+$/, '');
}

/**
 * Build the isolated options.env object for @anthropic-ai/claude-agent-sdk.
 * CRITICAL: ALWAYS spreads { ...process.env, ...profileEnv } and sets ANTHROPIC_API_KEY="" for proxy profiles.
 */
export function buildProfileEnv(
  profileId: ClaudeProfileId,
  overrides: { baseUrl?: string; authToken?: string; model?: string } = {},
): Record<string, string | undefined> {
  const profile = CLAUDE_PROVIDER_PROFILES[profileId];
  const profileEnv: Record<string, string> = {};

  if (!profile.usesLocalSettings) {
    const rawBase = overrides.baseUrl || getSecretValue('ANTHROPIC_BASE_URL') || profile.baseUrl;
    profileEnv.ANTHROPIC_BASE_URL = normalizeAnthropicBaseUrl(rawBase);

    const authToken = overrides.authToken || getSecretValue('ANTHROPIC_AUTH_TOKEN') || '';
    if (authToken) {
      profileEnv.ANTHROPIC_AUTH_TOKEN = authToken;
    }
    // Proxy profiles MUST blank ANTHROPIC_API_KEY so the SDK uses ANTHROPIC_AUTH_TOKEN cleanly.
    profileEnv.ANTHROPIC_API_KEY = '';

    const mainModel = overrides.model || getSecretValue('ANTHROPIC_MODEL') || profile.defaultModel;
    const opusModel = getSecretValue('ANTHROPIC_DEFAULT_OPUS_MODEL') || profile.defaultOpus;
    const sonnetModel = getSecretValue('ANTHROPIC_DEFAULT_SONNET_MODEL') || profile.defaultSonnet;
    const haikuModel = getSecretValue('ANTHROPIC_DEFAULT_HAIKU_MODEL') || profile.defaultHaiku;

    if (mainModel) profileEnv.ANTHROPIC_MODEL = mainModel;
    if (opusModel) profileEnv.ANTHROPIC_DEFAULT_OPUS_MODEL = opusModel;
    if (sonnetModel) profileEnv.ANTHROPIC_DEFAULT_SONNET_MODEL = sonnetModel;
    if (haikuModel) profileEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL = haikuModel;
  }

  return {
    ...process.env,
    ...profileEnv,
  };
}

export function loadDesignerSystemPrompt(extraContext: string[] = []): string {
  const fallback = [
    '# MS PhotoCraft Studio — Graphic Designer Agent Constitution',
    'You are a dedicated graphic designer operating inside PhotoCraft through MCP tools ONLY.',
    'Program-only mindset: NEVER attempt to run shell commands, edit source files, or write scripts.',
    'Workflow: (1) Call studio_preflight first, (2) Apply 60/30/10 brand harmony, 1-2 fonts max, platform safe zones, and Arabic RTL typography, (3) Visually verify via get_preview before finishing.',
    '3 Entry Modes: Brief Handoff, 8-Axis Reference Forensics (with 3-point anti-copy rule), or From-Zero creation.',
  ].join('\n');

  let constitution = fallback;
  if (fs.existsSync(DESIGNER_AGENT_FILE)) {
    try {
      const content = fs.readFileSync(DESIGNER_AGENT_FILE, 'utf-8').trim();
      if (content.length > 0) constitution = content.slice(0, 6000);
    } catch {
      constitution = fallback;
    }
  }

  return [
    constitution,
    'Communication: Reply concisely to the owner in clear Arabic / Egyptian Arabic while keeping tool IDs, hex codes, and filenames exact.',
    ...extraContext.filter((s) => s.trim().length > 0),
  ].join('\n\n');
}

export function buildNativeSubagents(): Record<string, AgentDefinition> {
  return {
    'canvas-ops': {
      description: 'Executes atomic PhotoCraft layer, text, color grade, and recipe operations via photocraft MCP.',
      prompt:
        'You are the canvas operations specialist. Execute precise non-destructive PhotoCraft commands and recipes, respecting Arabic RTL typography and safe zones. Return a concise JSON-friendly summary of changed layers.',
      model: 'haiku',
      tools: ['mcp__photocraft__*'],
      disallowedTools: [...DISALLOWED_CODING_TOOLS],
    },
    'assets-hunter': {
      description: 'Searches free Iconify/Openverse/Pexels/Pixabay assets, checks licensing, and inserts assets cleanly as layers.',
      prompt:
        'You are the visual assets curator. Search free licensed icons/photos via search_free_assets, match the 60/30/10 palette, and insert selected items via insert_asset_layer (with auto_cutout when requested).',
      model: 'haiku',
      tools: ['mcp__photocraft__*'],
      disallowedTools: [...DISALLOWED_CODING_TOOLS],
    },
    'qa-auditor': {
      description: 'Audits canvas previews for visual quality, contrast, Arabic RTL alignment, safe zones, and cutout cleanliness.',
      prompt:
        'You are the visual QA auditor. Call get_preview and vercel_qa_reviewer to inspect the design strictly before sign-off. Report PASS or NEEDS_REVISION with specific layer fixes.',
      model: 'haiku',
      tools: ['mcp__photocraft__get_preview', 'mcp__photocraft__get_state', 'mcp__vercel-subagents__vercel_qa_reviewer'],
      disallowedTools: [...DISALLOWED_CODING_TOOLS],
    },
  };
}

function stripMcpPrefix(toolName: string): string {
  const m = toolName.match(/^mcp__(?:(?!__).)+__(.+)$/);
  return m ? m[1] : toolName;
}

function extractPathStrings(value: unknown, out: string[] = []): string[] {
  if (!value || typeof value !== 'object') return out;
  const obj = value as Record<string, unknown>;
  for (const [key, v] of Object.entries(obj)) {
    if (typeof v === 'string' && /path|file|dir|output|image|mask|source/i.test(key)) {
      if (v.trim() && !v.startsWith('http://') && !v.startsWith('https://') && !v.startsWith('data:')) {
        out.push(v.trim());
      }
    } else if (v && typeof v === 'object') {
      extractPathStrings(v, out);
    }
  }
  return out;
}

function denyPreToolUse(reason: string) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse' as const,
      permissionDecision: 'deny' as const,
      permissionDecisionReason: reason,
    },
  };
}

function persistToolLog(entry: LoggedToolStep): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(TOOL_LOG_FILE, `${JSON.stringify(entry)}\n`, 'utf-8');
  } catch {
    // Non-fatal logging failure.
  }
}

export function buildHarnessHooks(
  session: HarnessSessionState,
  rootDir: string = PHOTOCRAFT_ROOT,
): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  const preToolUse: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const toolName = input.tool_name || '';
    const shortName = stripMcpPrefix(toolName);

    // 1. Block reading/writing sensitive secret paths.
    const paths = extractPathStrings(input.tool_input);
    for (const p of paths) {
      if (isSensitivePath(p)) {
        return denyPreToolUse(`Blocked access to sensitive secret path: ${p}`);
      }
      if (!isPathInsideRoot(p, rootDir)) {
        return denyPreToolUse(`Blocked path outside PHOTOCRAFT_ROOT (${rootDir}): ${p}`);
      }
    }

    // 2. Enforce studio_preflight before design edit tools.
    if (DESIGN_EDIT_TOOLS.has(shortName) && !session.preflightDone) {
      return denyPreToolUse(
        `studio_preflight is mandatory before calling '${shortName}'. Call studio_preflight first.`,
      );
    }

    return {};
  };

  const postToolUse: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PostToolUse') return {};
    const shortName = stripMcpPrefix(input.tool_name || '');
    const args =
      input.tool_input && typeof input.tool_input === 'object'
        ? (input.tool_input as Record<string, unknown>)
        : {};

    if (shortName === 'studio_preflight') {
      session.preflightDone = true;
    }
    if (shortName === 'get_preview' || shortName === 'vercel_qa_reviewer') {
      session.previewReviewed = true;
    }
    if (DESIGN_EDIT_TOOLS.has(shortName)) {
      session.designEditsCount += 1;
    }

    const step: LoggedToolStep = {
      timestamp: new Date().toISOString(),
      tool: shortName,
      args,
      durationMs: input.duration_ms,
    };
    session.loggedSteps.push(step);
    lastSuccessfulSequence = [...session.loggedSteps];
    persistToolLog(step);
    return {};
  };

  const stopHook: HookCallback = async (input) => {
    if (input.hook_event_name !== 'Stop') return {};
    // Avoid infinite loops if the stop hook already prompted once.
    if (input.stop_hook_active) return {};
    if (session.designEditsCount >= 2 && !session.previewReviewed) {
      return {
        decision: 'block' as const,
        reason:
          'Visual QA required before finishing multi-step design edits: call get_preview and verify the result first.',
      };
    }
    return {};
  };

  return {
    PreToolUse: [{ hooks: [preToolUse] }],
    PostToolUse: [{ hooks: [postToolUse] }],
    Stop: [{ hooks: [stopHook] }],
  };
}

export function buildClaudeQueryOptions(params: {
  profileId: ClaudeProfileId;
  mcpManager: McpManager;
  session: HarnessSessionState;
  extraContext?: string[];
  baseUrlOverride?: string;
  authTokenOverride?: string;
  modelOverride?: string;
  maxTurns?: number;
  maxBudgetUsd?: number;
}): ClaudeQueryOptions {
  const profile = CLAUDE_PROVIDER_PROFILES[params.profileId];
  const env = buildProfileEnv(params.profileId, {
    baseUrl: params.baseUrlOverride,
    authToken: params.authTokenOverride,
    model: params.modelOverride,
  });

  const externalServers = params.mcpManager.buildSdkMcpServers();
  const vercelServer = createVercelSubagentsMcpServer();
  const mcpServers: Record<string, SdkMcpServerConfig> = {
    ...externalServers,
    'vercel-subagents': vercelServer,
  };

  const allowedTools = [
    'Agent',
    ...Object.keys(mcpServers).map((name) => `mcp__${name}__*`),
  ];

  const plugins = getEnabledSdkPlugins();
  const customExe = getSecretValue('CLAUDE_CODE_EXECUTABLE').trim();

  const options: ClaudeQueryOptions = {
    cwd: PHOTOCRAFT_ROOT,
    env,
    systemPrompt: loadDesignerSystemPrompt(params.extraContext),
    disallowedTools: [...DISALLOWED_CODING_TOOLS],
    allowedTools,
    mcpServers,
    agents: buildNativeSubagents(),
    hooks: buildHarnessHooks(params.session, PHOTOCRAFT_ROOT),
    plugins,
    maxTurns: params.maxTurns ?? DEFAULT_MAX_TURNS,
    maxBudgetUsd: params.maxBudgetUsd ?? DEFAULT_MAX_BUDGET_USD,
    permissionMode: 'bypassPermissions',
    allowDangerouslySkipPermissions: true,
    ...(profile.usesLocalSettings ? { settingSources: ['user', 'project', 'local'] as const } : {}),
    ...(customExe ? { pathToClaudeCodeExecutable: customExe } : {}),
  };

  return options;
}

export async function runClaudeHarnessChat(params: {
  prompt: string;
  profileId?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  mcpManager: McpManager;
  extraContext?: string[];
  preflightAlreadyDone?: boolean;
}): Promise<{
  ok: boolean;
  profile: ClaudeProfileId;
  model: string;
  reply: string;
  loggedSteps: LoggedToolStep[];
  costUsd?: number;
  error?: string;
}> {
  const profileId = resolveProfileId(params.profileId);
  const profile = CLAUDE_PROVIDER_PROFILES[profileId];
  const session = createHarnessSessionState();
  session.preflightDone = Boolean(params.preflightAlreadyDone);

  if (!profile.usesLocalSettings) {
    const token = params.apiKey || getSecretValue('ANTHROPIC_AUTH_TOKEN');
    if (!token) {
      return {
        ok: false,
        profile: profileId,
        model: profile.defaultModel,
        reply: '',
        loggedSteps: [],
        error: `Missing ANTHROPIC_AUTH_TOKEN for profile '${profileId}'. Save it in Settings -> PhotoCraftData/.env.local.`,
      };
    }
  }

  const options = buildClaudeQueryOptions({
    profileId,
    mcpManager: params.mcpManager,
    session,
    extraContext: params.extraContext,
    baseUrlOverride: params.baseUrl,
    authTokenOverride: params.apiKey,
    modelOverride: params.model,
  });

  let finalText = '';
  let totalCostUsd: number | undefined;

  try {
    const stream = query({ prompt: params.prompt, options });
    for await (const msg of stream) {
      if (msg.type === 'result') {
        if ('result' in msg && typeof msg.result === 'string' && msg.result.trim()) {
          finalText = msg.result.trim();
        }
        if ('total_cost_usd' in msg && typeof msg.total_cost_usd === 'number') {
          totalCostUsd = msg.total_cost_usd;
        }
      } else if (msg.type === 'assistant' && msg.message?.content) {
        const chunks = Array.isArray(msg.message.content) ? msg.message.content : [];
        const text = chunks
          .map((b) => (b.type === 'text' && 'text' in b && typeof b.text === 'string' ? b.text : ''))
          .filter(Boolean)
          .join('\n')
          .trim();
        if (text) finalText = text;
      }
    }

    return {
      ok: true,
      profile: profileId,
      model: String(options.env?.ANTHROPIC_MODEL || profile.defaultModel || 'local-claude'),
      reply: finalText || 'Task completed via Claude Agent SDK harness.',
      loggedSteps: session.loggedSteps,
      costUsd: totalCostUsd,
    };
  } catch (err) {
    return {
      ok: false,
      profile: profileId,
      model: String(options.env?.ANTHROPIC_MODEL || profile.defaultModel || 'local-claude'),
      reply: '',
      loggedSteps: session.loggedSteps,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function testClaudeAgentProfile(input: {
  profile?: string;
  baseUrl?: string;
}): Promise<{
  ok: boolean;
  profile: ClaudeProfileId;
  baseUrl: string;
  modelAliases: { model: string; opus: string; sonnet: string; haiku: string };
  hasAuthToken: boolean;
  anthropicApiKeyCleared: boolean;
  endpointReachable?: boolean;
  message: string;
  error?: string;
}> {
  const profileId = resolveProfileId(input.profile);
  const profile = CLAUDE_PROVIDER_PROFILES[profileId];
  const env = buildProfileEnv(profileId, { baseUrl: input.baseUrl });
  const baseUrl = String(env.ANTHROPIC_BASE_URL || '');
  const hasAuthToken = Boolean(env.ANTHROPIC_AUTH_TOKEN?.trim());
  const anthropicApiKeyCleared = profile.usesLocalSettings ? true : env.ANTHROPIC_API_KEY === '';

  const modelAliases = {
    model: String(env.ANTHROPIC_MODEL || profile.defaultModel || ''),
    opus: String(env.ANTHROPIC_DEFAULT_OPUS_MODEL || profile.defaultOpus || ''),
    sonnet: String(env.ANTHROPIC_DEFAULT_SONNET_MODEL || profile.defaultSonnet || ''),
    haiku: String(env.ANTHROPIC_DEFAULT_HAIKU_MODEL || profile.defaultHaiku || ''),
  };

  if (profile.usesLocalSettings) {
    const customExe = getSecretValue('CLAUDE_CODE_EXECUTABLE').trim();
    const exeExists = !customExe || fs.existsSync(customExe);
    return {
      ok: exeExists,
      profile: profileId,
      baseUrl: '(inherits ~/.claude/settings.json)',
      modelAliases,
      hasAuthToken: true,
      anthropicApiKeyCleared: true,
      message: exeExists
        ? 'Local Claude profile configured to inherit ~/.claude/settings.json.'
        : `Configured CLAUDE_CODE_EXECUTABLE not found: ${customExe}`,
      error: exeExists ? undefined : `Missing executable: ${customExe}`,
    };
  }

  if (!hasAuthToken) {
    return {
      ok: false,
      profile: profileId,
      baseUrl,
      modelAliases,
      hasAuthToken: false,
      anthropicApiKeyCleared,
      message: `Profile '${profileId}' requires ANTHROPIC_AUTH_TOKEN in PhotoCraftData/.env.local.`,
      error: 'Missing ANTHROPIC_AUTH_TOKEN',
    };
  }

  let endpointReachable = false;
  try {
    const probe = await fetch(baseUrl, {
      method: 'HEAD',
      signal: AbortSignal.timeout(4000),
    });
    // Any HTTP response (including 401/404/405) proves network reachability to the proxy host.
    endpointReachable = probe.status > 0 && probe.status < 500;
  } catch {
    endpointReachable = false;
  }

  return {
    ok: endpointReachable,
    profile: profileId,
    baseUrl,
    modelAliases,
    hasAuthToken,
    anthropicApiKeyCleared,
    endpointReachable,
    message: endpointReachable
      ? `Profile '${profileId}' ready (${baseUrl}, ANTHROPIC_API_KEY cleared).`
      : `Profile '${profileId}' credentials found, but endpoint was unreachable (${baseUrl}).`,
    error: endpointReachable ? undefined : `Unreachable endpoint: ${baseUrl}`,
  };
}
