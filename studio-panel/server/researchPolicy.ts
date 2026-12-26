/**
 * Pure domain policies, immutable DTOs, and canonical vocabularies for Research Scout & Watchlist.
 *
 * Clean Architecture boundary:
 * - Zero I/O, zero Express/HTTP/SDK/filesystem imports.
 * - All external adapters depend inward on this module.
 */

export const ID_REGEX = /^[A-Za-z0-9_-]{1,80}$/;
export const HEX_REGEX = /^#[0-9A-Fa-f]{6}$/;
export const COMMIT_SHA_REGEX = /^[0-9a-f]{40}$/;
export const SAFE_ZONES = ['ig_3_4', 'ig_4_5', 'reel_9_16', 'yt_16_9'] as const;
export type SafeZone = (typeof SAFE_ZONES)[number];

export const CANONICAL_TECHNIQUE_TAGS = [
  'editorial-layout',
  'palette-inspiration',
  'frequency-separation',
  'text-fit',
  'object-extraction',
  'carousel-grid',
] as const;

export type TechniqueTag = (typeof CANONICAL_TECHNIQUE_TAGS)[number];

export const TECHNIQUE_SYNONYMS: Readonly<Record<TechniqueTag, readonly string[]>> = Object.freeze({
  'editorial-layout': ['editorial-layout', 'editorial', 'layout', 'magazine', 'poster-layout', 'social_arabic_card', 'yt_thumbnail_headline'],
  'palette-inspiration': ['palette-inspiration', 'palette', 'color-grade', 'cinematic_color_grade', 'brand_profiles'],
  'frequency-separation': ['frequency-separation', 'frequency_separation', 'skin-retouch', 'portrait_retouch_base', 'fs8-auto', 'frequency-separation.atn'],
  'text-fit': ['text-fit', 'fit_text_to_box', 'arabic-text', 'add_styled_text_layer', 'snap_to_safe_area'],
  'object-extraction': ['object-extraction', 'subject_cutout_offline', 'separate_subject_and_clean_bg', 'quick-object-extraction', 'remove_masked_object'],
  'carousel-grid': ['carousel-grid', 'build_carousel_deck', 'brand_carousel_slide_3_4', 'carousel'],
});

export type ScoutStage = 'pinterest' | 'behance' | 'google';

export type ResearchErrorCode =
  | 'INVALID_INPUT'
  | 'DENIED'
  | 'PREFLIGHT_REQUIRED'
  | 'LOCAL_MATCH'
  | 'CONFLICT'
  | 'NO_RESULT'
  | 'RATE_LIMIT'
  | 'UNAVAILABLE'
  | 'TIMEOUT'
  | 'INTERNAL';

export interface ResearchErrorEnvelope {
  readonly ok: false;
  readonly code: ResearchErrorCode;
  readonly message: string;
  readonly suggested_next_tool: string | null;
}

export interface ScoutRequest {
  readonly request_id: string;
  readonly project_slug: string;
  readonly task: string;
  readonly need: TechniqueTag;
  readonly brand_profile: string;
  readonly zone: SafeZone;
}

export interface WatchlistSyncRequest {
  readonly request_id: string;
  readonly project_slug: string;
  readonly task: string;
  readonly need: TechniqueTag;
  readonly repo?: string;
}

export interface BrandProfilePalette {
  readonly key: string;
  readonly canvas_background: string;
  readonly secondary_text: string;
  readonly accent: string;
}

export interface ScoutSuccess {
  readonly ok: true;
  readonly stage: ScoutStage;
  readonly sources: readonly [string];
  readonly composition: string;
  readonly palette: {
    readonly primary: string;
    readonly secondary: string;
    readonly accent: string;
  };
  readonly adaptation: {
    readonly palette: string;
    readonly assets: string;
    readonly layout: string;
  };
}

export interface SourceEvidence {
  readonly repo: string;
  readonly commit: string;
  readonly path: string;
  readonly content_sha256: string;
}

export interface StagedCandidate {
  readonly candidate_id: string;
  readonly project_slug: string;
  readonly tag: TechniqueTag;
  readonly evidence: SourceEvidence;
  readonly license: string;
  readonly source_url: string;
  readonly summary: string;
  readonly kind: 'skill' | 'recipe';
  readonly staged_at_ms: number;
}

export interface WatchlistSyncSuccess {
  readonly ok: true;
  readonly scanned: number;
  readonly staged: number;
  readonly duplicates: number;
  readonly rejected: number;
  readonly candidate_ids: readonly string[];
}

export interface PreflightSnapshot {
  readonly ok: boolean;
  readonly project_slug: string;
  readonly task: string;
  readonly captured_at_ms: number;
  readonly project_exists: boolean;
  readonly capabilities_complete: boolean;
  readonly memory_warning: boolean;
  readonly recipes: readonly string[];
  readonly actions: readonly string[];
  readonly tools: readonly string[];
  readonly project_notes: string;
  readonly memory_titles: readonly string[];
  readonly memory_tags: readonly string[];
}

export interface SearchHit {
  readonly link: string;
  readonly title: string;
  readonly snippet: string;
}

export const RESEARCH_HTTP_STATUS: Readonly<Record<ResearchErrorCode, number>> = Object.freeze({
  INVALID_INPUT: 400,
  DENIED: 403,
  PREFLIGHT_REQUIRED: 409,
  LOCAL_MATCH: 409,
  CONFLICT: 409,
  NO_RESULT: 422,
  RATE_LIMIT: 429,
  UNAVAILABLE: 503,
  TIMEOUT: 504,
  INTERNAL: 500,
});

export function makeResearchError(
  code: ResearchErrorCode,
  message: string,
  suggestedNextTool: string | null = null,
): ResearchErrorEnvelope {
  return Object.freeze({
    ok: false,
    code,
    message: sanitizeText(message, 240),
    suggested_next_tool: suggestedNextTool,
  });
}

export function isValidId(value: unknown): value is string {
  return typeof value === 'string' && ID_REGEX.test(value);
}

export function isValidHex(value: unknown): value is string {
  return typeof value === 'string' && HEX_REGEX.test(value);
}

export function isSafeZone(value: unknown): value is SafeZone {
  return typeof value === 'string' && (SAFE_ZONES as readonly string[]).includes(value);
}

export function isTechniqueTag(value: unknown): value is TechniqueTag {
  return typeof value === 'string' && (CANONICAL_TECHNIQUE_TAGS as readonly string[]).includes(value);
}

export function sanitizeText(input: string, maxLen = 240): string {
  const cleaned = String(input ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen).trim() : cleaned;
}

export function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/**
 * Verify that the task text plausibly agrees with the canonical technique tag
 * (or at least is a nonempty bounded design task with no control/injection noise).
 */
export function validateTaskAndTag(task: unknown, need: unknown): { ok: true; task: string; need: TechniqueTag } | ResearchErrorEnvelope {
  if (typeof task !== 'string') {
    return makeResearchError('INVALID_INPUT', 'task must be a string (1..240 chars)', null);
  }
  const cleanTask = sanitizeText(task, 240);
  if (cleanTask.length < 1 || task.trim().length > 240) {
    return makeResearchError('INVALID_INPUT', 'task must be between 1 and 240 characters', null);
  }
  if (!isTechniqueTag(need)) {
    return makeResearchError(
      'INVALID_INPUT',
      `need must be a canonical technique tag (${CANONICAL_TECHNIQUE_TAGS.join(', ')})`,
      null,
    );
  }
  const terms: Record<TechniqueTag, RegExp> = {
    'editorial-layout': /editorial|layout|poster|magazine|deck|\u062a\u062e\u0637\u064a\u0637|\u062a\u0635\u0645\u064a\u0645/i,
    'palette-inspiration': /palette|colou?r|\u0623\u0644\u0648\u0627\u0646|\u0627\u0644\u0648\u0627\u0646/i,
    'frequency-separation': /frequency|retouch|\u062a\u0631\u062f\u062f|\u062a\u0646\u0642\u064a\u062d/i,
    'text-fit': /text|headline|typograph|font|\u0646\u0635|\u062e\u0637/i,
    'object-extraction': /extract|cutout|mask|background|\u0639\u0632\u0644|\u062e\u0644\u0641\u064a\u0629/i,
    'carousel-grid': /carousel|grid|slides|\u0634\u0628\u0643\u0629|\u0634\u0631\u0627\u0626\u062d/i,
  };
  if (!terms[need].test(cleanTask)) {
    return makeResearchError('INVALID_INPUT', 'Task does not identify the requested technique', null);
  }
  return { ok: true, task: cleanTask, need };
}

/**
 * Evaluate trusted preflight evidence for local matches or missing/stale prerequisites.
 * Fail-closed: any missing/stale/warning preflight returns PREFLIGHT_REQUIRED.
 */
export function evaluatePreflightGate(
  snapshot: PreflightSnapshot | null,
  projectSlug: string,
  task: string,
  need: TechniqueTag,
  nowMs: number,
  maxAgeMs = 60_000,
): { allowed: true } | { allowed: false; error: ResearchErrorEnvelope; matchedBy?: string } {
  if (!snapshot || !snapshot.ok) {
    return {
      allowed: false,
      error: makeResearchError('PREFLIGHT_REQUIRED', 'Fresh studio_preflight evidence is required before research', 'studio_preflight'),
    };
  }
  if (!snapshot.project_exists) {
    return {
      allowed: false,
      error: makeResearchError('PREFLIGHT_REQUIRED', 'Target project must exist in verified preflight state', 'init_design_project'),
    };
  }
  if (!snapshot.capabilities_complete || snapshot.memory_warning) {
    return {
      allowed: false,
      error: makeResearchError('PREFLIGHT_REQUIRED', 'Incomplete capabilities or memory warning in preflight; resolve locally first', 'studio_preflight'),
    };
  }
  if (snapshot.project_slug !== projectSlug) {
    return {
      allowed: false,
      error: makeResearchError('PREFLIGHT_REQUIRED', 'Preflight project_slug does not match requested project', 'studio_preflight'),
    };
  }
  if (sanitizeText(snapshot.task, 240).toLowerCase() !== sanitizeText(task, 240).toLowerCase()) {
    return {
      allowed: false,
      error: makeResearchError('PREFLIGHT_REQUIRED', 'Preflight task does not match requested task', 'studio_preflight'),
    };
  }
  if (nowMs - snapshot.captured_at_ms > maxAgeMs || nowMs < snapshot.captured_at_ms - 5_000) {
    return {
      allowed: false,
      error: makeResearchError('PREFLIGHT_REQUIRED', 'Preflight evidence is stale; rerun studio_preflight', 'studio_preflight'),
    };
  }

  const synonyms = TECHNIQUE_SYNONYMS[need].map(normalizeToken);
  const haystack: Array<{ label: string; normalized: string }> = [
    ...snapshot.recipes.map((r) => ({ label: `recipe:${r}`, normalized: normalizeToken(r) })),
    ...snapshot.actions.map((a) => ({ label: `action:${a}`, normalized: normalizeToken(a) })),
    ...snapshot.tools.map((t) => ({ label: `tool:${t}`, normalized: normalizeToken(t) })),
    ...snapshot.memory_titles.map((m) => ({ label: `memory:${m}`, normalized: normalizeToken(m) })),
    ...snapshot.memory_tags.map((t) => ({ label: `tag:${t}`, normalized: normalizeToken(t) })),
  ];

  const normalizedNotes = normalizeToken(snapshot.project_notes || '');
  for (const syn of synonyms) {
    if (!syn) continue;
    for (const item of haystack) {
      if (item.normalized === syn || item.normalized.includes(syn)) {
        return {
          allowed: false,
          matchedBy: item.label,
          error: makeResearchError('LOCAL_MATCH', `Local studio capability already covers '${need}' (${item.label})`, 'memory_search_and_learn'),
        };
      }
    }
    if (normalizedNotes && normalizedNotes.includes(syn)) {
      return {
        allowed: false,
        matchedBy: `project_notes:${syn}`,
        error: makeResearchError('LOCAL_MATCH', `Project notes already cover '${need}'`, 'studio_preflight'),
      };
    }
  }

  return { allowed: true };
}

/**
 * Build public-only search query (never includes client briefs or project slugs).
 */
export function buildStageQuery(stage: ScoutStage, need: TechniqueTag, zone: SafeZone): string {
  const publicTerms = `${need.replace(/-/g, ' ')} graphic design ${zone.replace(/_/g, ' ')}`;
  if (stage === 'pinterest') return `site:pinterest.com ${publicTerms}`;
  if (stage === 'behance') return `site:behance.net ${publicTerms}`;
  return publicTerms;
}

const PRIVATE_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|\[?::1\]?|0\.0\.0\.0|\[?fc[0-9a-f]{2}:.*|\[?fd[0-9a-f]{2}:.*|\[?fe80:.*|\[?::ffff:.*\]?)$/i;

const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

const SCRIPT_OR_INJECTION_RE = /<\s*script|javascript:|data:|vbscript:|ignore\s+(?:all\s+)?previous\s+instructions|system\s*prompt|override\s+system/i;

export function isAllowedPublicHttpsUrl(rawUrl: string, stage: ScoutStage): boolean {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 2048) return false;
  if (/[\u0000-\u001F\u007F]/.test(rawUrl) || SCRIPT_OR_INJECTION_RE.test(rawUrl)) return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    if (
      !host ||
      PRIVATE_HOST_RE.test(host) ||
      IPV4_LITERAL_RE.test(host) ||
      host.startsWith('[') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    if (stage === 'pinterest') {
      return host === 'pinterest.com' || host.endsWith('.pinterest.com');
    }
    if (stage === 'behance') {
      return host === 'behance.net' || host.endsWith('.behance.net');
    }
    return host.includes('.');
  } catch {
    return false;
  }
}

export function extractUsableHit(hits: readonly SearchHit[], stage: ScoutStage): { link: string; composition: string } | null {
  for (const hit of hits) {
    if (!hit || typeof hit.link !== 'string') continue;
    if (!isAllowedPublicHttpsUrl(hit.link, stage)) continue;
    const rawComp = `${typeof hit.title === 'string' ? hit.title : ''} — ${typeof hit.snippet === 'string' ? hit.snippet : ''}`;
    if (SCRIPT_OR_INJECTION_RE.test(rawComp)) continue;
    const composition = sanitizeText(rawComp, 220);
    if (composition.length < 8) continue;
    return { link: hit.link.trim(), composition };
  }
  return null;
}

export function buildScoutSuccess(
  stage: ScoutStage,
  sourceUrl: string,
  composition: string,
  profile: BrandProfilePalette,
  zone: SafeZone,
): ScoutSuccess | ResearchErrorEnvelope {
  if (!isValidHex(profile.canvas_background) || !isValidHex(profile.secondary_text) || !isValidHex(profile.accent)) {
    return makeResearchError('INVALID_INPUT', 'Brand profile palette must contain valid 6-digit HEX colors', null);
  }
  const payload: ScoutSuccess = Object.freeze({
    ok: true,
    stage,
    sources: Object.freeze([sourceUrl]) as readonly [string],
    composition: sanitizeText(composition, 240),
    palette: Object.freeze({
      primary: profile.canvas_background.toUpperCase(),
      secondary: profile.secondary_text.toUpperCase(),
      accent: profile.accent.toUpperCase(),
    }),
    adaptation: Object.freeze({
      palette: sanitizeText(
        `Remap colors strictly to ${profile.key} at 60/30/10 (${profile.canvas_background.toUpperCase()} / ${profile.secondary_text.toUpperCase()} / ${profile.accent.toUpperCase()})`,
        240,
      ),
      assets: sanitizeText('Replace all reference imagery with owner-supplied original photography, cutouts, or verified studio assets', 240),
      layout: sanitizeText(`Reposition headline, visual focal point, and CTA inside ${zone} safe margins without copying source framing`, 240),
    }),
  });

  if (
    !payload.composition ||
    !payload.adaptation.palette ||
    !payload.adaptation.assets ||
    !payload.adaptation.layout ||
    new Set([payload.adaptation.palette, payload.adaptation.assets, payload.adaptation.layout]).size !== 3
  ) {
    return makeResearchError('INTERNAL', 'Scout adaptation notes must be three distinct nonempty values', null);
  }

  const encodedBytes = new TextEncoder().encode(JSON.stringify(payload)).length;
  if (encodedBytes > 4096) {
    return makeResearchError('INTERNAL', 'Scout payload exceeded 4096 UTF-8 byte ceiling', null);
  }
  return payload;
}

/**
 * Pure RFC 8259 duplicate-key detector for strict JSON validation without external dependencies.
 */
export function hasDuplicateJsonKeys(raw: string): boolean {
  let i = 0;
  const len = raw.length;

  const skipWs = () => {
    while (i < len && (raw[i] === ' ' || raw[i] === '\t' || raw[i] === '\r' || raw[i] === '\n')) i += 1;
  };

  const readString = (): string | null => {
    if (raw[i] !== '"') return null;
    const start = i;
    i += 1;
    while (i < len) {
      const ch = raw[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '"') {
        i += 1;
        try {
          return JSON.parse(raw.slice(start, i)) as string;
        } catch {
          return null;
        }
      }
      i += 1;
    }
    return null;
  };

  let duplicate = false;
  const parseValueChecked = (): void => {
    skipWs();
    if (i >= len || duplicate) return;
    const ch = raw[i];
    if (ch === '{') {
      i += 1;
      skipWs();
      const seen = new Set<string>();
      if (raw[i] === '}') {
        i += 1;
        return;
      }
      while (i < len && !duplicate) {
        skipWs();
        const key = readString();
        if (key === null) return;
        if (seen.has(key)) {
          duplicate = true;
          return;
        }
        seen.add(key);
        skipWs();
        if (raw[i] !== ':') return;
        i += 1;
        parseValueChecked();
        skipWs();
        if (raw[i] === ',') {
          i += 1;
          continue;
        }
        if (raw[i] === '}') {
          i += 1;
          return;
        }
        return;
      }
      return;
    }
    if (ch === '[') {
      i += 1;
      skipWs();
      if (raw[i] === ']') {
        i += 1;
        return;
      }
      while (i < len && !duplicate) {
        parseValueChecked();
        skipWs();
        if (raw[i] === ',') {
          i += 1;
          continue;
        }
        if (raw[i] === ']') {
          i += 1;
          return;
        }
        return;
      }
      return;
    }
    if (ch === '"') {
      readString();
      return;
    }
    while (i < len && !',}] \t\r\n'.includes(raw[i])) i += 1;
  };

  parseValueChecked();
  return duplicate;
}

export function isValidSha256Hex(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

/**
 * Validate a relative repository path for safe GitHub watchlist ingestion.
 */
const ALLOWED_EXT_RE = /\.(md|json|atn)$/;
const FORBIDDEN_COMPOUND_EXT_RE = /\.(sh|bat|cmd|ps1|exe|dll|js|mjs|cjs|ts|py|rb|php|pl|jsx|tsx)\.(md|json|atn)$/i;

export function isSafeWatchlistPath(relPath: string): boolean {
  if (typeof relPath !== 'string' || relPath.length === 0 || relPath.length > 260) return false;
  if (relPath.startsWith('/') || relPath.startsWith('\\') || relPath.includes('\\')) return false;
  if (relPath.includes('%') || relPath.includes(':') || /[\u0000-\u001F\u007F]/.test(relPath)) return false;
  if (!ALLOWED_EXT_RE.test(relPath)) return false;
  if (FORBIDDEN_COMPOUND_EXT_RE.test(relPath)) return false;
  const segments = relPath.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || seg.startsWith('.') || seg.endsWith('.')) return false;
    if (!/^[\x20-\x7E]+$/.test(seg)) return false;
  }
  return true;
}

/**
 * Pure Markdown/JSON candidate extractor: strips front matter, fenced code, links,
 * rejects active HTML / prompt injection, and maps recognized terms to canonical TechniqueTag[].
 */
const ACTIVE_HTML_OR_INJECTION_RE =
  /<\s*(script|iframe|object|embed|svg|form|img\s+[^>]*onerror)|javascript:|ignore\s+(?:all\s+)?previous\s+instructions|override\s+system|execute\s+shell|run\s+command/i;

export function extractInertMarkdownTags(rawUtf8: string): { ok: true; tags: TechniqueTag[]; summary: string } | { ok: false; reason: string } {
  if (ACTIVE_HTML_OR_INJECTION_RE.test(rawUtf8)) {
    return { ok: false, reason: 'Active HTML or prompt-injection directive detected' };
  }
  // Strip YAML front matter, fenced code blocks, and markdown links
  let text = rawUtf8.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  text = text.replace(/```[\s\S]*?```/g, ' ');
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');

  const normalized = normalizeToken(text);
  const matched: TechniqueTag[] = [];
  for (const tag of CANONICAL_TECHNIQUE_TAGS) {
    const syns = TECHNIQUE_SYNONYMS[tag].map(normalizeToken);
    if (syns.some((s) => s && normalized.includes(s))) {
      matched.push(tag);
    }
  }
  if (matched.length === 0) {
    return { ok: false, reason: 'No recognized canonical technique tags found' };
  }
  return {
    ok: true,
    tags: matched,
    summary: sanitizeText(`Extracted inert technique tags: ${matched.join(', ')}`, 200),
  };
}

export function extractInertJsonTags(rawUtf8: string): { ok: true; tags: TechniqueTag[]; summary: string } | { ok: false; reason: string } {
  if (hasDuplicateJsonKeys(rawUtf8)) {
    return { ok: false, reason: 'Duplicate JSON keys are forbidden' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawUtf8);
  } catch {
    return { ok: false, reason: 'Malformed JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'JSON payload must be an object with {techniques: ID[]}' };
  }
  const obj = parsed as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length !== 1 || keys[0] !== 'techniques' || !Array.isArray(obj.techniques)) {
    return { ok: false, reason: 'JSON payload must contain only {techniques: ID[]}' };
  }
  const tags: TechniqueTag[] = [];
  for (const item of obj.techniques) {
    if (!isTechniqueTag(item)) {
      return { ok: false, reason: `Unsupported technique tag in JSON: ${String(item)}` };
    }
    if (!tags.includes(item)) tags.push(item);
  }
  if (tags.length === 0) {
    return { ok: false, reason: 'Empty techniques array' };
  }
  return {
    ok: true,
    tags,
    summary: sanitizeText(`Extracted JSON techniques: ${tags.join(', ')}`, 200),
  };
}

/**
 * Safe locally authored command subset permitted for automatic research promotion.
 * Rejects file paths, scripts, arbitrary calls, nested recipes, and action playback.
 */
export const ALLOWED_PROMOTION_COMMANDS: readonly string[] = Object.freeze([
  'layer.new',
  'layer.set_opacity',
  'layer.set_blend_mode',
  'layer.rename',
  'layer.move',
  'layer.set_fill',
  'text.set_style',
  'color.adjust',
  'add_styled_text_layer',
  'snap_to_safe_area',
  'fit_text_to_box',
]);

const ALLOWED_PROMOTION_COMMAND_SET = new Set<string>(ALLOWED_PROMOTION_COMMANDS);
const FORBIDDEN_STEP_PARAM_KEY_RE = /path|file|dir|url|script|exec|cmd|shell|command|action|recipe|token|secret|password|base64/i;

export function validatePromotionSteps(
  steps: unknown,
): { ok: true; steps: readonly Record<string, unknown>[] } | { ok: false; error: ResearchErrorEnvelope } {
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > 32) {
    return {
      ok: false,
      error: makeResearchError('INVALID_INPUT', 'Promotion steps must be a nonempty array (1..32 steps)', null),
    };
  }
  const clean: Record<string, unknown>[] = [];
  for (const step of steps) {
    if (!step || typeof step !== 'object' || Array.isArray(step)) {
      return {
        ok: false,
        error: makeResearchError('INVALID_INPUT', 'Each promotion step must be an object', null),
      };
    }
    const obj = step as Record<string, unknown>;
    const tool = typeof obj.tool === 'string' ? obj.tool.trim() : '';
    if (!ALLOWED_PROMOTION_COMMAND_SET.has(tool)) {
      return {
        ok: false,
        error: makeResearchError('DENIED', `Promotion step command '${tool || '(empty)'}' is not in the safe subset`, null),
      };
    }
    const params = obj.params ?? {};
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      return {
        ok: false,
        error: makeResearchError('INVALID_INPUT', 'Promotion step params must be an object', null),
      };
    }
    for (const key of Object.keys(params as Record<string, unknown>)) {
      if (FORBIDDEN_STEP_PARAM_KEY_RE.test(key)) {
        return {
          ok: false,
          error: makeResearchError('DENIED', `Promotion step param '${key}' is forbidden`, null),
        };
      }
      const val = (params as Record<string, unknown>)[key];
      if (typeof val === 'number' && !Number.isFinite(val)) {
        return {
          ok: false,
          error: makeResearchError('INVALID_INPUT', `Promotion step param '${key}' must be finite`, null),
        };
      }
      if (typeof val === 'string' && (/^https?:\/\//i.test(val) || val.includes('..') || val.includes('\\') || SCRIPT_OR_INJECTION_RE.test(val))) {
        return {
          ok: false,
          error: makeResearchError('DENIED', `Promotion step param '${key}' contains unsafe value`, null),
        };
      }
    }
    clean.push(Object.freeze({ tool, params: Object.freeze({ ...(params as Record<string, unknown>) }) }));
  }
  return { ok: true, steps: Object.freeze(clean) };
}

/**
 * Decode a raw studio_preflight MCP response into a trusted PreflightSnapshot.
 * Never reads formatted summaryText; returns null if incomplete or invalid.
 */
export function snapshotFromRawPreflight(
  raw: Record<string, unknown> | null,
  projectSlug: string,
  task: string,
  capturedAtMs: number,
): PreflightSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.ok !== true || raw.task !== task || !Array.isArray(raw.memory_hits)) return null;

  const caps = (raw.capabilities && typeof raw.capabilities === 'object'
    ? raw.capabilities
    : null) as Record<string, unknown> | null;
  if (!caps) return null;

  const recipes = Array.isArray(caps.recipes)
    ? caps.recipes.filter((x): x is string => typeof x === 'string')
    : [];
  const actions = Array.isArray(caps.actions)
    ? caps.actions.filter((x): x is string => typeof x === 'string')
    : [];
  const registered = caps.mcp_tools ?? caps.tools;
  const tools = Array.isArray(registered)
    ? registered.filter((x): x is string => typeof x === 'string')
    : [];

  const memHits = Array.isArray(raw.memory_hits) ? raw.memory_hits : [];
  const memoryTitles: string[] = [];
  const memoryTags: string[] = [];
  for (const hit of memHits) {
    if (!hit || typeof hit !== 'object') continue;
    const h = hit as Record<string, unknown>;
    if (typeof h.title === 'string' && h.title.trim()) memoryTitles.push(h.title.trim());
    if (Array.isArray(h.tags)) {
      for (const t of h.tags) {
        if (typeof t === 'string' && t.trim()) memoryTags.push(t.trim());
      }
    }
  }

  const projectCtx = (raw.project_context && typeof raw.project_context === 'object'
    ? raw.project_context
    : null) as Record<string, unknown> | null;
  if (!projectCtx || projectCtx.slug !== projectSlug || projectCtx.error) return null;
  const projectExists = projectCtx.exists === true;
  const projectNotes = [projectCtx.notes, projectCtx.design_md, projectCtx.project_memory_tail]
    .filter((v): v is string => typeof v === 'string').join('\n');

  const memoryWarning = Boolean(raw.memory_warning) || Boolean(raw.warnings && Array.isArray(raw.warnings) && raw.warnings.length > 0);
  const capabilitiesComplete =
    caps.complete !== false && tools.length > 0 &&
    [registered, caps.recipes, caps.actions].every(list =>
      Array.isArray(list) && list.every(item => typeof item === 'string' && item.trim()));

  return Object.freeze({
    ok: true,
    project_slug: projectSlug,
    task: sanitizeText(task, 240),
    captured_at_ms: capturedAtMs,
    project_exists: projectExists,
    capabilities_complete: capabilitiesComplete,
    memory_warning: memoryWarning,
    recipes: Object.freeze(recipes),
    actions: Object.freeze(actions),
    tools: Object.freeze(tools),
    project_notes: projectNotes,
    memory_titles: Object.freeze(memoryTitles),
    memory_tags: Object.freeze(memoryTags),
  });
}

export interface WatchlistRepoEntryV1 {
  readonly repo: string;
  readonly license: string;
  readonly paths: readonly string[];
  readonly [unknownKey: string]: unknown;
}

export interface WatchlistConfigV1 {
  readonly version: 1;
  readonly repositories: readonly WatchlistRepoEntryV1[];
  readonly [unknownKey: string]: unknown;
}

/**
 * Pure schema-v1 validator for github_watchlist.json.
 * Rejects missing or unsupported versions; round-trips unknown fields at every level
 * without granting them authority.
 */
export function validateWatchlistConfigV1(
  rawText: string,
): { ok: true; config: WatchlistConfigV1 } | { ok: false; error: ResearchErrorEnvelope } {
  if (hasDuplicateJsonKeys(rawText)) {
    return {
      ok: false,
      error: makeResearchError('INVALID_INPUT', 'github_watchlist.json contains duplicate JSON keys', null),
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: makeResearchError('INVALID_INPUT', 'github_watchlist.json is malformed JSON', null),
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      error: makeResearchError('INVALID_INPUT', 'github_watchlist.json root must be an object', null),
    };
  }
  const root = parsed as Record<string, unknown>;
  if (root.version !== 1 || !Number.isInteger(root.version)) {
    return {
      ok: false,
      error: makeResearchError('INVALID_INPUT', `Unsupported github_watchlist.json version: ${String(root.version)}`, null),
    };
  }
  if (!Array.isArray(root.repositories)) {
    return {
      ok: false,
      error: makeResearchError('INVALID_INPUT', 'github_watchlist.json repositories must be an array', null),
    };
  }
  const repos: WatchlistRepoEntryV1[] = [];
  for (const item of root.repositories) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return {
        ok: false,
        error: makeResearchError('INVALID_INPUT', 'Each watchlist repository entry must be an object', null),
      };
    }
    const entry = item as Record<string, unknown>;
    if (typeof entry.repo !== 'string' || !entry.repo.includes('/')) {
      return {
        ok: false,
        error: makeResearchError('INVALID_INPUT', 'Watchlist repository entry must specify owner/repo string', null),
      };
    }
    if (typeof entry.license !== 'string' || !entry.license.trim()) {
      return {
        ok: false,
        error: makeResearchError('INVALID_INPUT', `Watchlist repository '${entry.repo}' must specify license`, null),
      };
    }
    const paths = entry.paths === undefined ? [] : entry.paths;
    if (!Array.isArray(paths) || paths.some((p) => typeof p !== 'string')) {
      return {
        ok: false,
        error: makeResearchError('INVALID_INPUT', `Watchlist repository '${entry.repo}' paths must be string[]`, null),
      };
    }
    // Preserve unknown nested fields for forward-compatible round-trip without granting authority.
    repos.push(
      Object.freeze({
        ...entry,
        repo: entry.repo.trim(),
        license: entry.license.trim(),
        paths: Object.freeze([...paths]),
      }),
    );
  }
  // Preserve unknown root fields for forward-compatible round-trip without granting authority.
  return {
    ok: true,
    config: Object.freeze({
      ...root,
      version: 1 as const,
      repositories: Object.freeze(repos),
    }),
  };
}
