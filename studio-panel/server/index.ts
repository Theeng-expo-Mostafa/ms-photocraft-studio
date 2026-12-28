import { writeChatResponse } from './chatResponse.js';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { normalizeAssetItem, searchFreeAssetsFallback } from './assetsFallback.js';
import {
  listActionFiles,
  listBrandProfiles,
  listLocalFonts,
  listProjects,
  listRecipes,
  readProjectChatHistory,
  readProjectDesignMd,
  writeProjectChatHistory,
  writeProjectDesignMd,
} from './brainReader.js';
import { CHAT_PROVIDER_PRESETS, runChat, type ChatRequest } from './chatEngine.js';
import {
  CLAUDE_PROVIDER_PROFILES,
  testClaudeAgentProfile,
} from './claudeHarness.js';
import { McpManager } from './mcpManager.js';
import {
  BRAIN_DIR,
  ensureInsideRoot,
  PHOTOCRAFT_ROOT,
  PROJECTS_DIR,
  sanitizeSlug,
  UPLOADS_DIR,
} from './paths.js';
import { listLocalPlugins, toggleLocalPlugin } from './pluginsManager.js';
import {
  hasDuplicateJsonKeys,
  isValidId,
  makeResearchError,
  RESEARCH_HTTP_STATUS,
  snapshotFromRawPreflight,
  type BrandProfilePalette,
  type PreflightSnapshot,
  type ResearchErrorEnvelope,
  type TechniqueTag,
} from './researchPolicy.js';
import { SubprocessPromotionWriter } from './researchPromotion.js';
import {
  defaultClock,
  ResearchScoutService,
  type ClockPort,
  type PreflightReader,
} from './researchScout.js';
import { createSearchProviderFromEnv } from './searchProvider.js';
import {
  ALLOWED_SECRET_KEYS,
  getMaskedSecretsSnapshot,
  getSecretValue,
  isLoopbackAddress,
  writeSecretsToEnvLocal,
} from './secretsStore.js';
import { GitHubWatchlistReader } from './watchlist.js';

const PORT = Number(process.env.STUDIO_PANEL_PORT || process.env.PHOTOCRAFT_WEB_PORT || 8080);
const HOST = process.env.STUDIO_PANEL_HOST || '127.0.0.1';
const RESEARCH_BODY_LIMIT_BYTES = 8 * 1024; // 8 KiB
const RESEARCH_RATE_LIMIT_PER_MIN = 6;
const RESEARCH_RATE_WINDOW_MS = 60_000;

export interface CreateAppOptions {
  readonly researchService?: ResearchScoutService;
  readonly researchBearerToken?: string;
  readonly clock?: ClockPort;
}

class McpPreflightReader implements PreflightReader {
  constructor(private readonly mcp: McpManager) {}

  async projectExists(projectSlug: string): Promise<boolean> {
    if (!isValidId(projectSlug)) return false;
    try {
      const target = ensureInsideRoot(path.join(PROJECTS_DIR, projectSlug));
      return fs.existsSync(target) && fs.statSync(target).isDirectory();
    } catch {
      return false;
    }
  }

  async getPreflight(projectSlug: string, task: string, need: TechniqueTag): Promise<PreflightSnapshot | null> {
    if (!this.mcp.hasTool('studio_preflight')) return null;
    try {
      const res = await this.mcp.callTool('studio_preflight', {
        task,
        project_slug: projectSlug,
      });
      if (!res.ok || !res.data || typeof res.data !== 'object' || Array.isArray(res.data)) {
        return null;
      }
      const raw = res.data as Record<string, unknown>;
      // Also query local memory directly by canonical tag if available.
      if (this.mcp.hasTool('memory_search_and_learn')) {
        try {
          const memRes = await this.mcp.callTool('memory_search_and_learn', {
            action: 'search',
            query_or_entry: need,
            project_slug: projectSlug,
            top_k: 5,
          });
          if (memRes.ok && memRes.data && typeof memRes.data === 'object') {
            const extraHits = (memRes.data as { results?: unknown[]; hits?: unknown[] }).results
              ?? (memRes.data as { hits?: unknown[] }).hits
              ?? null;
            if (!Array.isArray(extraHits) || (memRes.data as {ok?: boolean}).ok === false) return null;
            if (Array.isArray(extraHits) && extraHits.length > 0) {
              const existing = Array.isArray(raw.memory_hits) ? raw.memory_hits : [];
              raw.memory_hits = [...existing, ...extraHits];
            }
          } else return null;
        } catch {
          return null;
        }
      } else return null;
      return snapshotFromRawPreflight(raw, projectSlug, task, Date.now());
    } catch {
      return null;
    }
  }

  async getBrandProfile(profileKey: string): Promise<BrandProfilePalette | null> {
    const found = listBrandProfiles().find((p) => p.key === profileKey);
    if (!found) return null;
    return {
      key: found.key,
      canvas_background: found.canvasBackground,
      secondary_text: found.secondaryText,
      accent: found.accent,
    };
  }
}

function isLoopbackHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed) return false;
  const match = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::([0-9]{1,5}))?$/.exec(trimmed);
  return !!match && (!match[1] || Number(match[1]) <= 65535);
}

function isTrustedLoopbackOrigin(originHeader: string | undefined): boolean {
  if (originHeader === undefined) return true; // Non-browser local client.
  try {
    const parsed = new URL(originHeader.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.origin !== originHeader) return false;
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

function constantTimeTokenMatch(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function sendResearchError(res: Response, err: ResearchErrorEnvelope): void {
  const status = RESEARCH_HTTP_STATUS[err.code] ?? 500;
  res.status(status).json(err);
}

async function readStrictJsonBody(
  req: Request,
  maxBytes: number,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; error: ResearchErrorEnvelope }> {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (contentType.split(';')[0].trim() !== 'application/json') {
    return {
      ok: false,
      error: makeResearchError('INVALID_INPUT', 'Content-Type must be application/json', null),
    };
  }
  const contentLength = req.headers['content-length'];
  if (contentLength) {
    const parsedLen = Number(contentLength);
    if (!Number.isFinite(parsedLen) || parsedLen < 0 || parsedLen > maxBytes) {
      return {
        ok: false,
        error: makeResearchError('INVALID_INPUT', `Request body must not exceed ${maxBytes} bytes`, null),
      };
    }
  }

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;

    const fail = (msg: string) => {
      if (done) return;
      done = true;
      resolve({ ok: false, error: makeResearchError('INVALID_INPUT', msg, null) });
    };

    req.on('data', (chunk: Buffer) => {
      if (done) return;
      total += chunk.byteLength;
      if (total > maxBytes) {
        req.resume();
        fail(`Request body exceeded ${maxBytes} bytes`);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      let rawText: string;
      try {
        rawText = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
      } catch {
        resolve({ ok: false, error: makeResearchError('INVALID_INPUT', 'Request body must be valid UTF-8', null) });
        return;
      }
      if (!rawText.trim()) {
        resolve({ ok: false, error: makeResearchError('INVALID_INPUT', 'Request body is required', null) });
        return;
      }
      if (hasDuplicateJsonKeys(rawText)) {
        resolve({ ok: false, error: makeResearchError('INVALID_INPUT', 'Duplicate JSON keys are not allowed', null) });
        return;
      }
      try {
        const parsed = JSON.parse(rawText);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          resolve({ ok: false, error: makeResearchError('INVALID_INPUT', 'Request body must be a JSON object', null) });
          return;
        }
        resolve({ ok: true, body: parsed as Record<string, unknown> });
      } catch {
        resolve({ ok: false, error: makeResearchError('INVALID_INPUT', 'Malformed JSON body', null) });
      }
    });
    req.on('error', () => {
      fail('Failed reading request body');
    });
  });
}

export function createApp(mcp: McpManager, options: CreateAppOptions = {}) {
  const app = express();
  const clock = options.clock ?? defaultClock;
  const researchBearerToken = options.researchBearerToken ?? process.env.STUDIO_RESEARCH_BEARER_TOKEN ?? '';
  const researchService =
    options.researchService ??
    new ResearchScoutService({
      preflightReader: new McpPreflightReader(mcp),
      searchPort: createSearchProviderFromEnv(clock),
      watchlistReader: new GitHubWatchlistReader({
        watchlistFilePath: path.join(BRAIN_DIR, 'github_watchlist.json'),
        clock,
      }),
      promotionWriter: new SubprocessPromotionWriter(),
      clock,
    });
  const sessionRateBuckets = new Map<string, number[]>();

  // Minimal security headers for local JSON API backend.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  // ------------------------------------------------------------------------- Gated Research Routes (before 15mb JSON parser)

  const handleResearchRoute = async (
    req: Request,
    res: Response,
    kind: 'scout' | 'watchlist',
  ): Promise<void> => {
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      sendResearchError(res, makeResearchError('DENIED', 'Research routes are restricted to loopback peers', null));
      return;
    }
    if (!isLoopbackHostHeader(req.headers.host)) {
      sendResearchError(res, makeResearchError('DENIED', 'Untrusted Host header', null));
      return;
    }
    if (!isTrustedLoopbackOrigin(req.headers.origin)) {
      sendResearchError(res, makeResearchError('DENIED', 'Untrusted Origin header', null));
      return;
    }
    if (
      req.query.token !== undefined ||
      req.query.bearer !== undefined ||
      req.query.auth !== undefined ||
      req.query.access_token !== undefined
    ) {
      sendResearchError(res, makeResearchError('DENIED', 'Query string tokens are forbidden', null));
      return;
    }
    if (!researchBearerToken) {
      sendResearchError(res, makeResearchError('DENIED', 'Research bearer token is not provisioned', null));
      return;
    }
    const authHeader = String(req.headers.authorization || '');
    if (!authHeader.startsWith('Bearer ')) {
      sendResearchError(res, makeResearchError('DENIED', 'Missing Bearer Authorization header', null));
      return;
    }
    const providedToken = authHeader.slice('Bearer '.length).trim();
    if (!constantTimeTokenMatch(providedToken, researchBearerToken)) {
      sendResearchError(res, makeResearchError('DENIED', 'Invalid Bearer token', null));
      return;
    }

    // Per-session sliding window rate limit: 6 requests/minute.
    const sessionKey = crypto.createHash('sha256').update(providedToken, 'utf8').digest('hex').slice(0, 16);
    const nowMono = clock.monotonicMs();
    const recent = (sessionRateBuckets.get(sessionKey) ?? []).filter((ts) => nowMono - ts < RESEARCH_RATE_WINDOW_MS);
    if (recent.length >= RESEARCH_RATE_LIMIT_PER_MIN) {
      sendResearchError(res, makeResearchError('RATE_LIMIT', 'Research rate limit exceeded (6/min per session)', null));
      return;
    }
    recent.push(nowMono);
    sessionRateBuckets.set(sessionKey, recent);

    const parsedBody = await readStrictJsonBody(req, RESEARCH_BODY_LIMIT_BYTES);
    if (!parsedBody.ok) {
      sendResearchError(res, parsedBody.error);
      return;
    }

    const ac = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) ac.abort();
    };
    req.on('close', onClose);

    try {
      const result =
        kind === 'scout'
          ? await researchService.runScout(parsedBody.body, { signal: ac.signal })
          : await researchService.runWatchlistSync(parsedBody.body, { signal: ac.signal });
      if (result.ok) {
        res.status(200).json(result);
      } else {
        sendResearchError(res, result);
      }
    } catch {
      sendResearchError(res, makeResearchError('INTERNAL', 'Internal research route failure', null));
    } finally {
      req.off('close', onClose);
    }
  };

  app.post('/api/research/scout', (req: Request, res: Response) => {
    void handleResearchRoute(req, res, 'scout');
  });

  app.post('/api/research/watchlist/sync', (req: Request, res: Response) => {
    void handleResearchRoute(req, res, 'watchlist');
  });

  // Legacy JSON parser for existing routes (e.g. /api/reference/analyze base64 uploads).
  app.use('/api/reference/analyze', express.json({ limit: '17mb' }));
  app.use(express.json({ limit: '15mb' }));

  // Minimal JSON status endpoint (no legacy React/Vite UI or PhotoCraft Web iframe).
  app.get('/', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'ms-photocraft-studio-backend',
      architecture: 'rust-first-claude-harness',
      version: '2.0.0',
      ui: 'native-rust-ms-studio-panel',
      endpoints: [
        '/api/health',
        '/api/brain',
        '/api/chat/presets',
        '/api/chat',
        '/api/assets/search',
        '/api/assets/insert',
        '/api/tools/remove-object',
        '/api/memory/match-ref',
        '/api/reference/analyze',
        '/api/preview',
        '/api/taste/learn',
        '/api/projects/:slug/design',
        '/api/projects/:slug/chat',
        '/api/mcp/tools',
        '/api/mcp/servers',
        '/api/mcp/call',
        '/api/settings/secrets',
        '/api/claude-agent/test',
        '/api/plugins',
      ],
    });
  });

  app.get('/favicon.ico', (_req: Request, res: Response) => {
    res.status(204).end();
  });

  // ------------------------------------------------------------------------- Health & Brain

  app.get('/api/health', (_req: Request, res: Response) => {
    const mem = process.memoryUsage();
    const servers = mcp.getStatuses();
    const plugins = listLocalPlugins();
    res.json({
      ok: true,
      version: '2.0.0',
      architecture: 'rust-first-claude-harness',
      root: PHOTOCRAFT_ROOT,
      mode: process.env.PHOTOCRAFT_MODE || 'auto',
      defaultProfile: 'opencode-go',
      claudeAgentProfiles: Object.keys(CLAUDE_PROVIDER_PROFILES),
      memory: {
        rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
        heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
      },
      providersAvailable: {
        claudeAgent: Boolean(getSecretValue('ANTHROPIC_AUTH_TOKEN')),
        openrouter: Boolean(getSecretValue('OPENROUTER_API_KEY')),
        google: Boolean(
          getSecretValue('GOOGLE_GENERATIVE_AI_API_KEY') ||
            getSecretValue('GEMINI_API_KEY') ||
            getSecretValue('GOOGLE_API_KEY'),
        ),
        openai: Boolean(getSecretValue('OPENAI_API_KEY')),
        jev: Boolean(getSecretValue('JEV_API_KEY') && getSecretValue('JEV_BASE_URL')),
        pexels: Boolean(getSecretValue('PEXELS_API_KEY')),
        pixabay: Boolean(getSecretValue('PIXABAY_API_KEY')),
      },
      mcpServers: servers,
      pluginsCount: plugins.length,
      toolCount: mcp.listAllTools().length,
    });
  });

  app.get('/api/brain', (req: Request, res: Response) => {
    const projectDetails = listProjects();
    const projectFilter = typeof req.query.project === 'string' && isValidId(req.query.project)
      ? req.query.project
      : undefined;
    res.json({
      ok: true,
      recipes: listRecipes(projectFilter),
      actions: listActionFiles(),
      brandProfiles: listBrandProfiles(),
      fonts: listLocalFonts(),
      // Rust BrainData expects `projects: Vec<String>` (slugs).
      projects: projectDetails.map((p) => p.slug),
      projectDetails,
    });
  });

  // ------------------------------------------------------------------------- MCP Registry & Calls

  app.get('/api/mcp/tools', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      servers: mcp.getStatuses(),
      tools: mcp.listAllTools(),
    });
  });

  app.get('/api/mcp/servers', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      servers: mcp.getStatuses(),
      tools: mcp.listAllTools(),
    });
  });

  app.post('/api/mcp/servers', async (req: Request, res: Response) => {
    const schema = z.object({
      id: z.string().min(1).max(60),
      label: z.string().optional(),
      transport: z.enum(['stdio', 'http']).optional(),
      command: z.string().optional(),
      args: z.array(z.string()).optional(),
      url: z.string().optional(),
      headers: z.record(z.string(), z.string()).optional(),
      env: z.record(z.string(), z.string()).optional(),
      enabled: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.message });
      return;
    }
    try {
      const server = await mcp.upsertServer(parsed.data);
      res.json({ ok: true, server, servers: mcp.getStatuses(), tools: mcp.listAllTools() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/mcp/servers/:id/toggle', async (req: Request, res: Response) => {
    const schema = z.object({ enabled: z.boolean() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.message });
      return;
    }
    try {
      const server = await mcp.upsertServer({
        id: String(req.params.id || ''),
        enabled: parsed.data.enabled,
      });
      res.json({ ok: true, server, servers: mcp.getStatuses() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/mcp/servers/:id', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || '');
      const deleted = await mcp.deleteServer(id);
      if (!deleted) {
        res.status(404).json({ ok: false, error: `MCP server '${id}' not found` });
        return;
      }
      res.json({ ok: true, deleted: id, servers: mcp.getStatuses(), tools: mcp.listAllTools() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/mcp/call', async (req: Request, res: Response) => {
    const schema = z.object({
      tool: z.string().min(1),
      serverId: z.string().default('photocraft'),
      args: z.record(z.string(), z.unknown()).default({}),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.message });
      return;
    }
    try {
      const result = await mcp.callTool(parsed.data.tool, parsed.data.args, parsed.data.serverId);
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ------------------------------------------------------------------------- Preview & Forensics

  app.get('/api/preview', async (_req: Request, res: Response) => {
    try {
      const result = await mcp.callTool('get_preview', {
        mode: 'canvas',
        include_base64: true,
        output_path: 'PhotoCraftData/panel_preview.png',
      });
      res.json(result);
    } catch (err) {
      res.status(200).json({
        ok: false,
        isError: true,
        data: {
          error: err instanceof Error ? err.message : String(err),
          hint: 'Ensure PhotoCraft control server is running (live mode) or a document is open in headless CLI mode.',
        },
      });
    }
  });

  app.post('/api/reference/analyze', async (req: Request, res: Response) => {
    const schema = z.object({
      filename: z.string().min(1).max(160),
      dataBase64: z.string().min(1),
      nColors: z.number().int().min(3).max(10).default(5),
      runOcr: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.message });
      return;
    }
    const { filename, dataBase64, nColors, runOcr } = parsed.data;
    const ext = path.extname(filename).toLowerCase();
    const encoded = dataBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
    if (!['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif'].includes(ext)
        || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) {
      res.status(400).json({ ok: false, error: 'Choose a supported image with valid base64 data' });
      return;
    }
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length === 0 || bytes.length > 12 * 1024 * 1024) {
      res.status(413).json({ ok: false, error: 'Reference file exceeds 12 MiB or is empty' });
      return;
    }
    let uploaded: string | undefined;
    try {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      const target = ensureInsideRoot(path.join(UPLOADS_DIR, `${crypto.randomUUID()}${ext}`));
      fs.writeFileSync(target, bytes, { flag: 'wx' });
      uploaded = target;
      const relPath = path.relative(PHOTOCRAFT_ROOT, target).split(path.sep).join('/');
      const result = await mcp.callTool('analyze_reference_image', {
        image_path: relPath, n_colors: nColors, run_ocr: runOcr, ocr_langs: 'ara+eng',
      });
      const analysis = result.data as { ok?: boolean; width?: number; height?: number } | null;
      if (!result.ok || analysis?.ok !== true || !Number.isInteger(analysis.width) || !Number.isInteger(analysis.height)
          || (analysis.width ?? 0) <= 0 || (analysis.height ?? 0) <= 0) {
        res.json({ ok: false, error: 'Reference analysis failed or returned invalid dimensions' });
        return;
      }
      res.json({ ok: true, data: analysis, uploadedPath: relPath });
      uploaded = undefined; // The successful reference remains available within the Studio root.
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    } finally {
      if (uploaded) {
        try {
          fs.unlinkSync(uploaded);
        } catch (error) {
          console.warn('[studio-panel] A failed reference upload could not be removed:', (error as NodeJS.ErrnoException).code);
        }
      }
    }
  });

  // ------------------------------------------------------------------------- Assets & Tools (Rust Panel v2)

  app.get('/api/assets/search', async (req: Request, res: Response) => {
    const query = String(req.query.q || req.query.query || '').trim();
    const category = String(req.query.category || '').trim();
    const source = String(req.query.source || 'all').trim();
    const limit = Math.min(Math.max(Number(req.query.limit || 12) || 12, 1), 30);

    if (!query) {
      res.json({ ok: true, assets: [], total: 0, source: 'empty-query' });
      return;
    }

    try {
      if (mcp.hasTool('search_free_assets')) {
        const mcpRes = await mcp.callTool('search_free_assets', { query, category, source, limit });
        if (mcpRes.ok) {
          const payload = mcpRes.data as Record<string, unknown> | unknown[];
          const rawList = Array.isArray(payload)
            ? payload
            : ((payload?.assets || payload?.results || payload?.items || []) as unknown[]);
          const assets = rawList
            .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
            .map((item) => normalizeAssetItem(item, category));
          res.json({ ok: true, assets, total: assets.length, source: 'mcp' });
          return;
        }
      }
      const assets = await searchFreeAssetsFallback({ query, category, source, limit });
      res.json({ ok: true, assets, total: assets.length, source: 'backend-fallback' });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err), assets: [] });
    }
  });

  app.post('/api/assets/insert', async (req: Request, res: Response) => {
    const schema = z.object({
      asset: z.record(z.string(), z.unknown()).optional(),
      assetId: z.string().optional(),
      urlOrPath: z.string().optional(),
      layerName: z.string().optional(),
      removeBackground: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.message });
      return;
    }
    const asset = parsed.data.asset || {};
    const urlOrPath = String(
      parsed.data.urlOrPath || asset.path || asset.imageUrl || asset.assetUrl || asset.url || '',
    ).trim();
    const layerName = String(
      parsed.data.layerName || asset.name || asset.title || parsed.data.assetId || 'studio_asset',
    ).trim();

    if (!urlOrPath) {
      res.status(400).json({ ok: false, error: 'Asset URL or local path is required' });
      return;
    }

    try {
      const result = await mcp.callTool('insert_asset_layer', {
        url_or_path: urlOrPath,
        layer_name: layerName,
        auto_cutout: parsed.data.removeBackground,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/tools/remove-object', async (req: Request, res: Response) => {
    const schema = z.object({
      imagePath: z.string().optional(),
      image_path: z.string().optional(),
      maskPath: z.string().optional(),
      mask_path: z.string().optional(),
      mode: z.enum(['auto', 'lama-onnx', 'fast-inpaint']).default('auto'),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.message });
      return;
    }
    try {
      const result = await mcp.callTool('remove_masked_object', {
        image_path: parsed.data.image_path ?? parsed.data.imagePath ?? null,
        mask_path: parsed.data.mask_path ?? parsed.data.maskPath ?? null,
        mode: parsed.data.mode,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/memory/match-ref', async (req: Request, res: Response) => {
    const schema = z.object({
      imagePath: z.string().optional(),
      dataBase64: z.string().optional(),
      image_path_or_b64: z.string().optional(),
      topK: z.number().int().min(1).max(20).optional(),
      top_k: z.number().int().min(1).max(20).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.message });
      return;
    }
    const target = (
      parsed.data.image_path_or_b64 ||
      parsed.data.imagePath ||
      parsed.data.dataBase64 ||
      ''
    ).trim();
    if (!target) {
      res.status(400).json({ ok: false, error: 'imagePath, dataBase64, or image_path_or_b64 is required' });
      return;
    }
    try {
      const result = await mcp.callTool('match_reference_memory', {
        image_path_or_b64: target,
        top_k: parsed.data.top_k ?? parsed.data.topK ?? 3,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ------------------------------------------------------------------------- Projects & Taste Learning

  app.get('/api/projects/:slug/design', (req: Request, res: Response) => {
    try {
      res.json({ ok: true, ...readProjectDesignMd(String(req.params.slug || '')) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.put('/api/projects/:slug/design', (req: Request, res: Response) => {
    const schema = z.object({ content: z.string() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.message });
      return;
    }
    try {
      const out = writeProjectDesignMd(String(req.params.slug || ''), parsed.data.content);
      res.json({ ok: true, ...out });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/projects/:slug/chat', (req: Request, res: Response) => {
    try {
      res.json({ ok: true, ...readProjectChatHistory(String(req.params.slug || '')) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.put('/api/projects/:slug/chat', (req: Request, res: Response) => {
    const schema = z.object({ messages: z.array(z.record(z.string(), z.unknown())) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.message });
      return;
    }
    try {
      const out = writeProjectChatHistory(String(req.params.slug || ''), parsed.data.messages);
      res.json({ ok: true, ...out });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/taste/learn', async (req: Request, res: Response) => {
    const schema = z.object({
      recipeName: z.string().regex(/^[a-zA-Z0-9_-]{2,80}$/),
      description: z.string().default(''),
      notes: z.string().default(''),
      defaults: z.record(z.string(), z.unknown()).default({}),
      steps: z.array(z.record(z.string(), z.unknown())).optional(),
      lessonText: z.string().default(''),
      tags: z.array(z.string()).default(['taste', 'studio-panel']),
      projectSlug: z.string().default('studio_workspace'),
      designMdUpdate: z.string().default(''),
      brandProfile: z.string().default('dark_emerald_neon'),
      platform: z.enum(['ig_3_4', 'ig_4_5', 'reel_9_16', 'yt_16_9']).default('ig_3_4'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.message });
      return;
    }
    const d = parsed.data;
    const steps = d.steps ?? [];
    const results: Record<string, unknown> = {};
    let recipeSaved = false;
    let tasteSaved = false;
    let projectSynced = false;
    let recipeIndexed = true;
    try {
      const safeSlug = sanitizeSlug(d.projectSlug);
      const lessonContent = d.lessonText.trim() || d.description.trim() || d.notes.trim();
      if (!lessonContent) {
        res.status(400).json({ ok: false, error: 'Enter a taste or lesson to save' });
        return;
      }
      // Only explicit recipe steps belong here; a global previous tool trace is not a recipe.
      if (steps.length > 0) {
        const saved = await mcp.callTool('save_learned_recipe', {
          name: d.recipeName, description: d.description, notes: d.notes,
          defaults: d.defaults, steps, project_slug: safeSlug,
        });
        results.save_learned_recipe = saved.data;
        const receipt = saved.data as { saved?: boolean; memory_indexed?: boolean } | null;
        recipeSaved = saved.ok && receipt?.saved === true;
        if (!recipeSaved) throw new Error('Recipe was not saved');
        recipeIndexed = receipt?.memory_indexed === true;
      }
      const memRes = await mcp.callTool('memory_search_and_learn', {
        action: 'learn', kind: 'style', title: d.recipeName,
        key_slug: `taste:${safeSlug}:${d.recipeName}`, tags: d.tags,
        query_or_entry: lessonContent, project_slug: safeSlug,
        metadata: { defaults: d.defaults, project: safeSlug },
      });
      results.memory_search_and_learn = memRes.data;
      tasteSaved = memRes.ok && (memRes.data as { ok?: boolean } | null)?.ok === true;
      if (!tasteSaved) throw new Error('Style memory was not saved');
      const projPath = path.join(PHOTOCRAFT_ROOT, 'projects', safeSlug);
      if (!fs.existsSync(projPath)) {
        const init = await mcp.callTool('init_design_project', {
          slug: safeSlug, title: safeSlug, platform: d.platform, brand_profile: d.brandProfile,
        });
        results.init_design_project = init.data;
        if (!init.ok || (init.data as { ok?: boolean } | null)?.ok !== true) throw new Error('Project initialization failed');
      }
      const sync = await mcp.callTool('sync_project_memory', {
        slug: safeSlug,
        summary: recipeSaved ? `Saved recipe '${d.recipeName}' and style preference.` : `Saved style preference '${d.recipeName}'.`,
        design_md_update: d.designMdUpdate,
        run_graphify: true,
      });
      results.sync_project_memory = sync.data;
      projectSynced = sync.ok && (sync.data as { ok?: boolean } | null)?.ok === true;
      const ok = tasteSaved && projectSynced && recipeIndexed;
      res.json({
        ok, tasteSaved, recipeSaved, projectSynced, recipeIndexed,
        message: ok
          ? recipeSaved ? 'Taste and recipe saved' : 'Taste saved; no explicit recipe steps supplied'
          : 'Taste saved, but recipe indexing or project synchronization was incomplete',
        recipe: recipeSaved ? d.recipeName : null, projectSlug: safeSlug, stepsCount: steps.length, results,
      });
    } catch (err) {
      res.json({
        ok: false, tasteSaved, recipeSaved, projectSynced, recipeIndexed,
        error: err instanceof Error ? err.message : String(err),
        message: `Incomplete save — taste: ${tasteSaved ? 'saved' : 'not confirmed'}; recipe: ${recipeSaved ? 'saved' : 'not confirmed'}; project sync: ${projectSynced ? 'complete' : 'not confirmed'}`,
        results,
      });
    }
  });

  // ------------------------------------------------------------------------- Secrets & Claude Harness

  app.get('/api/settings/secrets', (req: Request, res: Response) => {
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      res.status(403).json({ ok: false, error: 'Secrets endpoint is restricted to loopback connections.' });
      return;
    }
    const snapshot = getMaskedSecretsSnapshot();
    res.json({
      ok: true,
      ...snapshot,
      allowedKeys: [...ALLOWED_SECRET_KEYS],
    });
  });

  app.post('/api/settings/secrets', (req: Request, res: Response) => {
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      res.status(403).json({ ok: false, error: 'Secrets endpoint is restricted to loopback connections.' });
      return;
    }
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ ok: false, error: 'Expected JSON object of secret key-value pairs.' });
      return;
    }
    try {
      const updates: Record<string, string | undefined> = {};
      for (const [k, v] of Object.entries(req.body as Record<string, unknown>)) {
        if (typeof v === 'string') {
          updates[k] = v;
        }
      }
      const { updated } = writeSecretsToEnvLocal(updates);
      res.json({
        ok: true,
        updated,
        ...getMaskedSecretsSnapshot(),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/claude-agent/test', async (req: Request, res: Response) => {
    const schema = z.object({
      profile: z.string().optional(),
      baseUrl: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.message });
      return;
    }
    try {
      const result = await testClaudeAgentProfile(parsed.data);
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ------------------------------------------------------------------------- Local Plugins

  app.get('/api/plugins', (_req: Request, res: Response) => {
    const plugins = listLocalPlugins();
    res.json({
      ok: true,
      pluginsDir: path.join(PHOTOCRAFT_ROOT, 'plugins'),
      plugins,
    });
  });

  app.post('/api/plugins/toggle', (req: Request, res: Response) => {
    const schema = z.object({ id: z.string().min(1), enabled: z.boolean() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.message });
      return;
    }
    try {
      const plugins = toggleLocalPlugin(parsed.data.id, parsed.data.enabled);
      res.json({ ok: true, plugins });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/plugins', (req: Request, res: Response) => {
    const schema = z.object({ id: z.string().min(1), enabled: z.boolean() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.message });
      return;
    }
    try {
      const plugins = toggleLocalPlugin(parsed.data.id, parsed.data.enabled);
      res.json({ ok: true, plugins });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ------------------------------------------------------------------------- Chat Presets & Orchestrator

  app.get('/api/chat/presets', (_req: Request, res: Response) => {
    res.json({ ok: true, presets: CHAT_PROVIDER_PRESETS });
  });

  app.post('/api/chat', async (req: Request, res: Response) => {
    const schema = z.object({
      engine: z.string().default('local-studio'),
      provider: z.string().optional(),
      providerProfile: z.string().optional(),
      model: z.string().optional(),
      baseUrl: z.string().optional(),
      apiKey: z.string().optional(),
      messages: z.array(z.object({ role: z.enum(['user', 'assistant', 'system']), content: z.string() })).min(1),
      designMd: z.string().optional(),
      projectSlug: z.string().optional(),
      referenceAnalysis: z.record(z.string(), z.unknown()).nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.message });
      return;
    }
    await writeChatResponse(res, (abortController) =>
      runChat(parsed.data as ChatRequest, mcp, { researchService, abortController }),
    );
  });

  return app;
}

const isMainModule = (() => {
  try {
    return path.resolve(process.argv[1] || '') === path.resolve(new URL(import.meta.url).pathname);
  } catch {
    return false;
  }
})();

async function start() {
  const mcp = new McpManager();
  await mcp.loadAndConnect();
  const app = createApp(mcp);
  const server = app.listen(PORT, HOST, () => {
    console.log(`[studio-panel] Rust-first backend listening on http://${HOST}:${PORT} (root=${PHOTOCRAFT_ROOT})`);
  });

  const shutdown = async () => {
    await mcp.closeAll();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (isMainModule) {
  start().catch((err) => {
    console.error('[studio-panel] Fatal startup error:', err);
    process.exit(1);
  });
}
