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
import type { PreflightSnapshot } from './researchPolicy.js';
import { ResearchPromotionService, type ReviewEvidence } from './reviewPolicy.js';
import type { ResearchScoutService } from './researchScout.js';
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

const CONDITIONAL_MUTATING_TOOLS = new Set([
  'snap_to_safe_area',
  'fit_text_to_box',
]);

const READ_ONLY_PHOTOCRAFT_COMMANDS = new Set([
  'document.inspect',
  'layer.list',
  'session.inspect',
  'type.fonts',
  'app.version',
  'actions.list',
]);

export interface LoggedToolStep {
  timestamp: string;
  tool: string;
  server?: string;
  args: Record<string, unknown>;
  ok?: boolean;
  durationMs?: number;
}

export interface HarnessSessionState {
  preflightDone: boolean;
  preflightSnapshot?: PreflightSnapshot | null;
  previewReviewed: boolean;
  lastPreviewSha256?: string;
  candidateIds?: string[];
  candidateEditCount?: number;
  lastPreviewEditsCount: number;
  qaPassedForPreviewSha256?: string;
  designEditsCount: number;
  checkpointRequired: boolean;
  checkpointVerified: boolean;
  checkpointId?: string;
  checkpointNeededForFollowUp: boolean;
  incomplete: boolean;
  promotionForbidden: boolean;
  projectSlug?: string;
  jobKey?: string;
  loggedSteps: LoggedToolStep[];
}

export function createHarnessSessionState(
  projectSlug?: string,
  opts: { requireCheckpoint?: boolean; jobKey?: string } = {},
): HarnessSessionState {
  return {
    preflightDone: false,
    preflightSnapshot: null,
    previewReviewed: false,
    lastPreviewEditsCount: 0,
    designEditsCount: 0,
    checkpointRequired: Boolean(opts.requireCheckpoint),
    checkpointVerified: false,
    checkpointNeededForFollowUp: false,
    incomplete: false,
    promotionForbidden: false,
    projectSlug,
    jobKey: opts.jobKey,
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
/** Explicit PhotoCraft-only opt-in to Go through the already configured Claude CLI.
 * No API token is copied and the caller cannot redirect the inherited auth helper.
 */
function localGoEnv(profileId: ClaudeProfileId): Record<string, string> | undefined {
  if (profileId !== 'local-claude') return undefined;
  const model = getSecretValue('CLAUDE_LOCAL_GO_MODEL').trim();
  if (!model) return undefined;
  if (!/^[a-z0-9][a-z0-9.-]*$/i.test(model)) {
    throw new Error('CLAUDE_LOCAL_GO_MODEL must be a bare Go model ID');
  }
  return {
    ANTHROPIC_BASE_URL: CLAUDE_PROVIDER_PROFILES['opencode-go'].baseUrl,
    ANTHROPIC_MODEL: model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
  };
}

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
    ...localGoEnv(profileId),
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
    'research-scout': {
      description: 'Discovers public visual inspiration or syncs inert watchlist candidates only after studio_preflight confirms a local gap.',
      prompt:
        'You are the gated research scout. Call research_scout or watchlist_sync ONLY for a confirmed local gap. Return compact linked notes, brand HEX roles, and all three anti-copy changes. Never invent sources or execute remote content.',
      model: 'haiku',
      tools: [
        'mcp__vercel-subagents__research_scout',
        'mcp__vercel-subagents__watchlist_sync',
      ],
      disallowedTools: [...DISALLOWED_CODING_TOOLS],
    },
  };
}

export function parseMcpToolName(toolName: string): { server: string | null; tool: string } {
  const m = toolName.match(/^mcp__((?:(?!__).)+)__(.+)$/);
  if (m) {
    return { server: m[1], tool: m[2] };
  }
  return { server: null, tool: toolName };
}

function stripMcpPrefix(toolName: string): string {
  return parseMcpToolName(toolName).tool;
}

const SENSITIVE_ARG_KEY_RE = /token|secret|password|authorization|bearer|cookie|api[_-]?key|auth/i;
const BRIEF_ARG_KEY_RE = /^(task|brief|prompt|content|designMd|design_md|query_or_entry|text|instruction)$/i;
const SECRET_VALUE_RE = /(sk-ant-[A-Za-z0-9_-]{8,}|sk-or-[A-Za-z0-9_-]{8,}|oc_sk_[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{12,}|Bearer\s+\S+)/g;

export function redactToolArgs(args: Record<string, unknown>): Record<string, unknown> {
  const redactValue = (key: string, val: unknown): unknown => {
    if (SENSITIVE_ARG_KEY_RE.test(key)) {
      return '[REDACTED]';
    }
    if (typeof val === 'string') {
      if (BRIEF_ARG_KEY_RE.test(key)) {
        return `[REDACTED_TEXT len=${val.length}]`;
      }
      return val.replace(SECRET_VALUE_RE, '[REDACTED]');
    }
    if (Array.isArray(val)) {
      return val.slice(0, 16).map((item) => redactValue(key, item));
    }
    if (val && typeof val === 'object') {
      const nested: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        nested[k] = redactValue(k, v);
      }
      return nested;
    }
    return val;
  };

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    out[k] = redactValue(k, v);
  }
  return out;
}

function isMutatingToolCall(shortName: string, toolInput: unknown): boolean {
  if (CONDITIONAL_MUTATING_TOOLS.has(shortName)) {
    const obj = toolInput && typeof toolInput === 'object' ? (toolInput as Record<string, unknown>) : {};
    return obj.apply === true;
  }
  if (!DESIGN_EDIT_TOOLS.has(shortName)) return false;
  if (shortName === 'photocraft_call') {
    const obj = toolInput && typeof toolInput === 'object' ? (toolInput as Record<string, unknown>) : {};
    const method = obj.method ?? obj.command;
    const cmd = typeof method === 'string' ? method.trim() : '';
    if (READ_ONLY_PHOTOCRAFT_COMMANDS.has(cmd)) return false;
  }
  return true;
}

function decodeHookToolResponse(raw: unknown): { ok: boolean; data: Record<string, unknown> | null } {
  if (raw === null || raw === undefined) {
    return { ok: false, data: null };
  }
  if (Array.isArray(raw)) return decodeHookToolResponse({ content: raw });
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, data: null };
      }
      const obj = parsed as Record<string, unknown>;
      return { ok: obj.ok !== false && obj.isError !== true, data: obj };
    } catch {
      return { ok: false, data: null };
    }
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (obj.isError === true) {
      return { ok: false, data: obj };
    }
    if (Array.isArray(obj.content)) {
      const firstText = obj.content.find(
        (c): c is { type?: string; text?: string } => Boolean(c) && typeof c === 'object' && typeof (c as { text?: unknown }).text === 'string',
      );
      if (firstText?.text) {
        try {
          const inner = JSON.parse(firstText.text);
          if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
            const innerObj = inner as Record<string, unknown>;
            return { ok: innerObj.ok !== false && innerObj.isError !== true, data: innerObj };
          }
          return { ok: false, data: null };
        } catch {
          return { ok: false, data: null };
        }
      }
      return { ok: false, data: null };
    }
    if (typeof obj.ok === 'boolean') {
      return { ok: obj.ok, data: obj };
    }
    return { ok: true, data: obj };
  }
  return { ok: false, data: null };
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
  opts: {
    requireCheckpoint?: boolean;
    promote?: (id: string, review: ReviewEvidence) => Promise<boolean>;
  } = {},
): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  const enforceCheckpoint = opts.requireCheckpoint ?? session.checkpointRequired;

  const preToolUse: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const toolName = input.tool_name || '';
    const { server, tool: shortName } = parseMcpToolName(toolName);
    const toolInput =
      input.tool_input && typeof input.tool_input === 'object'
        ? (input.tool_input as Record<string, unknown>)
        : {};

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

    // 2. Enforce full server identity for research bridge tools and block premature delegation/calls.
    if (shortName === 'research_scout' || shortName === 'watchlist_sync') {
      if (server !== 'vercel-subagents') {
        return denyPreToolUse(
          `Blocked untrusted server '${server ?? 'none'}' for '${shortName}'. Only 'vercel-subagents' is permitted.`,
        );
      }
      if (!session.preflightDone) {
        return denyPreToolUse(
          `studio_preflight is mandatory before invoking '${shortName}'. Call studio_preflight first.`,
        );
      }
    }

    if (toolName === 'Agent' || shortName === 'Agent') {
      const subagentType = String(toolInput.subagent_type || toolInput.agent || toolInput.name || '').trim();
      if (subagentType === 'research-scout' && !session.preflightDone) {
        return denyPreToolUse(
          'Cannot delegate to research-scout before trusted studio_preflight completes.',
        );
      }
    }

    // 3. Enforce studio_preflight before mutating design tools (including generic mutating photocraft_call).
    const mutating = isMutatingToolCall(shortName, toolInput);
    if (mutating && !session.preflightDone) {
      return denyPreToolUse(
        `studio_preflight is mandatory before calling '${shortName}'. Call studio_preflight first.`,
      );
    }

    // 4. Enforce verified checkpoint before first mutation of a planned sequence or unplanned follow-up edits.
    if (mutating && enforceCheckpoint) {
      if (!session.checkpointVerified || session.checkpointNeededForFollowUp) {
        return denyPreToolUse(
          `Verified save_checkpoint is required before mutating via '${shortName}'. Call save_checkpoint first.`,
        );
      }
    }

    return {};
  };

  const postToolUse: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PostToolUse') return {};
    const { server, tool: shortName } = parseMcpToolName(input.tool_name || '');
    const rawArgs =
      input.tool_input && typeof input.tool_input === 'object'
        ? (input.tool_input as Record<string, unknown>)
        : {};
    const redactedArgs = redactToolArgs(rawArgs);
    const decoded = decodeHookToolResponse(input.tool_response);

    const isTrustedPhotocraft = server === 'photocraft' || server === null;
    const isTrustedVercel = server === 'vercel-subagents';

    if (shortName === 'studio_preflight' && isTrustedPhotocraft && decoded.ok && decoded.data) {
      session.preflightDone = true;
    }

    if (shortName === 'watchlist_sync' && isTrustedVercel && decoded.ok) {
      const ids = decoded.data?.candidate_ids;
      session.candidateIds = Array.isArray(ids) && rawArgs.project_slug === session.projectSlug
        ? ids.filter((id): id is string => typeof id === 'string') : [];
      session.candidateEditCount = session.designEditsCount;
    }

    if (shortName === 'save_checkpoint' && isTrustedPhotocraft && decoded.ok && decoded.data) {
      const cpId = typeof decoded.data.checkpoint_id === 'string' ? decoded.data.checkpoint_id.trim() : '';
      if (cpId) {
        session.checkpointId = cpId;
        session.checkpointVerified = true;
        session.checkpointNeededForFollowUp = false;
      }
    }

    if (isMutatingToolCall(shortName, rawArgs) && isTrustedPhotocraft && decoded.ok) {
      session.designEditsCount += 1;
      // Every successful edit invalidates prior preview reviews and QA verdicts.
      session.previewReviewed = false;
      session.lastPreviewSha256 = undefined;
      session.qaPassedForPreviewSha256 = undefined;
    }

    if (shortName === 'get_preview' && isTrustedPhotocraft && decoded.ok && decoded.data) {
      session.previewReviewed = true;
      session.lastPreviewEditsCount = session.designEditsCount;
      session.lastPreviewSha256 = undefined;
      session.qaPassedForPreviewSha256 = undefined;
      const hashCandidate = decoded.data.sha256 ?? decoded.data.preview_sha256;
      if (typeof hashCandidate === 'string' && /^[0-9a-f]{64}$/.test(hashCandidate)) {
        session.lastPreviewSha256 = hashCandidate;
      }
      if (session.designEditsCount > 0) {
        session.checkpointNeededForFollowUp = true;
      }
    }

    if (shortName === 'vercel_qa_reviewer' && isTrustedVercel) {
      session.previewReviewed = false;
      session.qaPassedForPreviewSha256 = undefined;
    }
    if (shortName === 'vercel_qa_reviewer' && isTrustedVercel && decoded.ok && decoded.data) {
      const hash = session.lastPreviewSha256;
      const passed = decoded.data.passed === true && hash && decoded.data.preview_sha256 === hash
        && session.lastPreviewEditsCount === session.designEditsCount;
      session.previewReviewed = Boolean(passed);
      session.qaPassedForPreviewSha256 = passed ? hash : undefined;
      const id = rawArgs.candidate_id;
      if (passed && hash && typeof id === 'string' && session.candidateIds?.includes(id)
          && session.designEditsCount > (session.candidateEditCount ?? Infinity)
          && !session.promotionForbidden && opts.promote) {
        const review = {
          passed: decoded.data.passed === true,
          anti_copy_ok: decoded.data.anti_copy_ok === true,
          brand_ok: decoded.data.brand_ok === true,
          safe_zone_ok: decoded.data.safe_zone_ok === true,
          revision: hash, preview_sha256: hash, reviewed_at: new Date().toISOString(),
        };
        if (review.anti_copy_ok && review.brand_ok && review.safe_zone_ok &&
            await opts.promote(id, review)) session.candidateIds = [];
        else session.incomplete = true;
      }
    }

    const step: LoggedToolStep = {
      timestamp: new Date().toISOString(),
      tool: shortName,
      ...(server ? { server } : {}),
      args: redactedArgs,
      ok: decoded.ok,
      durationMs: input.duration_ms,
    };
    session.loggedSteps.push(step);
    lastSuccessfulSequence = [...session.loggedSteps];
    persistToolLog(step);
    return {};
  };

  const stopHook: HookCallback = async (input) => {
    if (input.hook_event_name !== 'Stop') return {};
    const needsReview = session.designEditsCount > 0 && !session.previewReviewed;
    if (needsReview) {
      if (input.stop_hook_active) {
        // Repeated stop without fresh review: mark incomplete and forbid promotion.
        session.incomplete = true;
        session.promotionForbidden = true;
        return {};
      }
      return {
        decision: 'block' as const,
        reason:
          'Visual QA required before finishing design edits: call get_preview and verify the fresh render first.',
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
  abortController?: AbortController;
  researchService?: ResearchScoutService;
  jobKey?: string;
}): ClaudeQueryOptions {
  const profile = CLAUDE_PROVIDER_PROFILES[params.profileId];
  const env = buildProfileEnv(params.profileId, {
    baseUrl: params.baseUrlOverride,
    authToken: params.authTokenOverride,
    model: params.modelOverride,
  });

  const research = params.researchService;
  const promoter = research?.promotionWriter && new ResearchPromotionService(research.promotionWriter);
  const externalServers = params.mcpManager.buildSdkMcpServers();
  const vercelServer = createVercelSubagentsMcpServer({
    researchService: params.researchService,
    jobKey: params.jobKey ?? params.session.jobKey,
    projectSlug: params.session.projectSlug,
  });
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
  const goEnv = localGoEnv(params.profileId);

  const options: ClaudeQueryOptions = {
    cwd: PHOTOCRAFT_ROOT,
    env,
    systemPrompt: loadDesignerSystemPrompt(params.extraContext),
    disallowedTools: [...DISALLOWED_CODING_TOOLS],
    allowedTools,
    mcpServers,
    strictMcpConfig: true,
    ...(goEnv
      ? { model: goEnv.ANTHROPIC_MODEL, settings: { env: goEnv } }
      : params.modelOverride?.trim() ? { model: params.modelOverride.trim() } : {}),
    agents: buildNativeSubagents(),
    hooks: buildHarnessHooks(params.session, PHOTOCRAFT_ROOT, {
      requireCheckpoint: params.session.checkpointRequired,
      promote: async (id, review) => {
        const slug = params.session.projectSlug;
        if (!promoter || !slug || !research) return false;
        const candidate = research.getStagedCandidate(id);
        if (!candidate || candidate.project_slug !== slug) return false;
        const hash = review.preview_sha256;
        // The content-addressed revision identifies the exact rendered adaptation.
        const result = await promoter.promoteIfVerified({
          request_id: hash, project_slug: slug, candidate, revision: hash, preview_sha256: hash,
          review,
        });
        if (!result.ok) return false;
        const sync = await params.mcpManager.callTool('sync_project_memory', {
          slug, summary: `Reviewed ${candidate.tag} adaptation ${id}`, run_graphify: false,
        });
        return sync.ok;
      },
    }),
    plugins,
    ...(params.abortController ? { abortController: params.abortController } : {}),
    maxTurns: params.maxTurns ?? DEFAULT_MAX_TURNS,
    maxBudgetUsd: params.maxBudgetUsd ?? DEFAULT_MAX_BUDGET_USD,
    permissionMode: 'bypassPermissions',
    allowDangerouslySkipPermissions: true,
    ...(profile.usesLocalSettings ? { settingSources: ['user', 'project', 'local'] as const } : {}),
    ...(customExe ? { pathToClaudeCodeExecutable: customExe } : {}),
  };

  return options;
}

export function inspectClaudeResult(msg: { subtype: string; is_error?: boolean }): string | undefined {
  return msg.subtype === 'success' && !msg.is_error
    ? undefined
    : 'Claude Agent SDK: ' + msg.subtype;
}

export async function runClaudeHarnessChat(params: {
  prompt: string;
  profileId?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  mcpManager: McpManager;
  extraContext?: string[];
  abortController?: AbortController;
  preflightAlreadyDone?: boolean;
  preflightSnapshot?: PreflightSnapshot | null;
  projectSlug?: string;
  researchService?: ResearchScoutService;
  jobKey?: string;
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
  const session = createHarnessSessionState(params.projectSlug, {
    requireCheckpoint: true,
    jobKey: params.jobKey,
  });
  session.preflightDone = Boolean(params.preflightAlreadyDone);
  session.preflightSnapshot = params.preflightSnapshot ?? null;
  if (params.researchService && params.jobKey && params.preflightSnapshot) {
    params.researchService.reservePreflight(params.jobKey, params.preflightSnapshot);
  }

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
    abortController: params.abortController,
    researchService: params.researchService,
    jobKey: params.jobKey,
  });

  let finalText = '';
  let totalCostUsd: number | undefined;
  let resultReceived = false;
  let resultError: string | undefined;

  try {
    const stream = query({ prompt: params.prompt, options });
    for await (const msg of stream) {
      if (msg.type === 'result') {
        resultReceived = true;
        resultError = inspectClaudeResult(msg);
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

    if (!resultReceived || resultError) {
      return {
        ok: false, profile: profileId,
        model: String(options.model || options.env?.ANTHROPIC_MODEL || profile.defaultModel || 'local-claude'),
        reply: '', loggedSteps: session.loggedSteps, costUsd: totalCostUsd,
        error: resultError || 'Claude Agent SDK ended without a result',
      };
    }
    return {
      ok: !session.incomplete,
      ...(session.incomplete ? { error: 'Visual review or knowledge synchronization incomplete' } : {}),
      profile: profileId,
      model: String(options.model || options.env?.ANTHROPIC_MODEL || profile.defaultModel || 'local-claude'),
      reply: session.incomplete ? 'Visual review or knowledge synchronization incomplete.' : finalText || 'Task completed via Claude Agent SDK harness.',
      loggedSteps: session.loggedSteps,
      costUsd: totalCostUsd,
    };
  } catch (err) {
    return {
      ok: false,
      profile: profileId,
      model: String(options.model || options.env?.ANTHROPIC_MODEL || profile.defaultModel || 'local-claude'),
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
