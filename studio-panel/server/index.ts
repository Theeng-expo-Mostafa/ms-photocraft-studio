import express, { type NextFunction, type Request, type Response } from 'express';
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
  getLastSuccessfulSequence,
  testClaudeAgentProfile,
} from './claudeHarness.js';
import { McpManager } from './mcpManager.js';
import {
  ensureInsideRoot,
  PHOTOCRAFT_ROOT,
  sanitizeSlug,
  UPLOADS_DIR,
} from './paths.js';
import { listLocalPlugins, toggleLocalPlugin } from './pluginsManager.js';
import {
  ALLOWED_SECRET_KEYS,
  getMaskedSecretsSnapshot,
  getSecretValue,
  isLoopbackAddress,
  writeSecretsToEnvLocal,
} from './secretsStore.js';

const PORT = Number(process.env.STUDIO_PANEL_PORT || process.env.PHOTOCRAFT_WEB_PORT || 8080);
const HOST = process.env.STUDIO_PANEL_HOST || '127.0.0.1';

export function createApp(mcp: McpManager) {
  const app = express();

  app.use(express.json({ limit: '15mb' }));

  // Minimal security headers for local JSON API backend.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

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

  app.get('/api/brain', (_req: Request, res: Response) => {
    const projectDetails = listProjects();
    res.json({
      ok: true,
      recipes: listRecipes(),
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
    try {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      const rawExt = path.extname(parsed.data.filename).toLowerCase();
      const ext = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif'].includes(rawExt) ? rawExt : '.png';
      const base = path.basename(parsed.data.filename, rawExt).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'ref';
      const fileName = `${Date.now()}-${base}${ext}`;
      const targetPath = ensureInsideRoot(path.join(UPLOADS_DIR, fileName));
      const cleanB64 = parsed.data.dataBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      fs.writeFileSync(targetPath, Buffer.from(cleanB64, 'base64'));
      const relPath = path.relative(PHOTOCRAFT_ROOT, targetPath).split(path.sep).join('/');

      const result = await mcp.callTool('analyze_reference_image', {
        image_path: relPath,
        n_colors: parsed.data.nColors,
        run_ocr: parsed.data.runOcr,
        ocr_langs: 'ara+eng',
      });
      res.json({ ...result, uploadedPath: relPath });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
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
    const steps =
      d.steps && d.steps.length > 0
        ? d.steps
        : getLastSuccessfulSequence().map((s) => ({ tool: s.tool, params: s.args }));

    if (steps.length === 0) {
      steps.push({ tool: 'get_state', params: {} });
    }

    const results: Record<string, unknown> = {};
    try {
      const saveRes = await mcp.callTool('save_learned_recipe', {
        name: d.recipeName,
        description: d.description,
        notes: d.notes,
        defaults: d.defaults,
        steps,
      });
      results.save_learned_recipe = saveRes.data;

      const lessonContent =
        d.lessonText.trim() || `Learned design taste '${d.recipeName}': ${d.description || d.notes}`.trim();
      const memRes = await mcp.callTool('memory_search_and_learn', {
        action: 'learn',
        kind: 'style',
        title: d.recipeName,
        key_slug: `taste:${d.recipeName}`,
        tags: d.tags,
        query_or_entry: lessonContent,
        metadata: { defaults: d.defaults, projectSlug: d.projectSlug },
      });
      results.memory_search_and_learn = memRes.data;

      const safeSlug = sanitizeSlug(d.projectSlug);
      const projPath = path.join(PHOTOCRAFT_ROOT, 'projects', safeSlug);
      if (!fs.existsSync(projPath)) {
        results.init_design_project = (
          await mcp.callTool('init_design_project', {
            slug: safeSlug,
            title: safeSlug,
            platform: d.platform,
            brand_profile: d.brandProfile,
          })
        ).data;
      }

      const syncRes = await mcp.callTool('sync_project_memory', {
        slug: safeSlug,
        summary: `Saved recipe '${d.recipeName}' and recorded style preference in hybrid memory.`,
        design_md_update: d.designMdUpdate,
        run_graphify: true,
      });
      results.sync_project_memory = syncRes.data;

      res.json({
        ok: true,
        recipe: d.recipeName,
        projectSlug: safeSlug,
        stepsCount: steps.length,
        results,
        recipes: listRecipes(),
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err), results });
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
    try {
      const out = await runChat(parsed.data as ChatRequest, mcp);
      res.json(out);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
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
