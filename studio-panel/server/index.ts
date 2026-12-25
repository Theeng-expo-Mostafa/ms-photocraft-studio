import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  buildFontsManifestText,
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
import { McpManager } from './mcpManager.js';
import {
  CLIENT_DIST_DIR,
  FONTS_DIR,
  PHOTOCRAFT_ROOT,
  UPLOADS_DIR,
  ensureInsideRoot,
  resolveWebRoot,
  sanitizeSlug,
} from './paths.js';

const PORT = Number(process.env.STUDIO_PANEL_PORT || process.env.PHOTOCRAFT_WEB_PORT || 8080);
const HOST = process.env.STUDIO_PANEL_HOST || '0.0.0.0';

const app = express();
const mcp = new McpManager();

app.use(express.json({ limit: '15mb' }));

// Mandatory isolation & security headers (same-origin iframe + SharedArrayBuffer/WASM ready).
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
  next();
});

// Serve dynamic font manifest and local Arabic fonts from ROOT/fonts/ at both /fonts and /photocraft/fonts.
const serveFontsManifest = (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(buildFontsManifestText());
};

const fontsStatic = express.static(FONTS_DIR, {
  setHeaders: (res, filePath) => {
    const low = filePath.toLowerCase();
    if (low.endsWith('.ttf')) res.setHeader('Content-Type', 'font/ttf');
    if (low.endsWith('.otf')) res.setHeader('Content-Type', 'font/otf');
  },
});

app.get('/fonts/manifest.txt', serveFontsManifest);
app.use('/fonts', fontsStatic);
app.get('/photocraft/fonts/manifest.txt', serveFontsManifest);
app.use('/photocraft/fonts', fontsStatic);

// Same-origin static mount for PhotoCraft Web WASM bundle at /photocraft/.
// Check exact path to avoid Express non-strict trailing-slash redirect loops (/photocraft/ -> /photocraft/).
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path === '/photocraft') {
    const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    res.redirect(301, `/photocraft/${query}`);
    return;
  }
  next();
});

const webRoot = resolveWebRoot();
if (webRoot) {
  // Work around photocraft-web 0.24.6 packaging quirk: app/photocraft-web.js imports ./snippets/...
  app.use('/photocraft/app/snippets', express.static(path.join(webRoot, 'snippets')));
  app.use(
    '/photocraft',
    express.static(webRoot, {
      index: 'index.html',
      setHeaders: (res, filePath) => {
        const low = filePath.toLowerCase();
        if (low.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (low.endsWith('.js')) {
          res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
          if (low.endsWith('photocraft-web.js')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        } else if (low.endsWith('index.html') || low.endsWith('parts.txt')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );
} else {
  app.use('/photocraft', (_req: Request, res: Response) => {
    res.status(503).send('photocraft-web bundle not found in .local-web/. Run scripts/setup-remote-linux.sh first.');
  });
}

app.get('/favicon.ico', (_req: Request, res: Response) => {
  res.status(204).end();
});

// --------------------------------------------------------------------------- REST API

app.get('/api/health', (_req: Request, res: Response) => {
  const mem = process.memoryUsage();
  res.json({
    ok: true,
    root: PHOTOCRAFT_ROOT,
    webRoot,
    webAvailable: Boolean(webRoot),
    mode: process.env.PHOTOCRAFT_MODE || 'headless',
    memory: {
      rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
      heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
    },
    providersAvailable: {
      openai: Boolean(process.env.OPENAI_API_KEY),
      google: Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
      anthropic: Boolean(process.env.ANTHROPIC_API_KEY),
      opencode: Boolean(process.env.OPENCODE_SERVER_URL),
    },
    mcpServers: mcp.getStatuses(),
    toolCount: mcp.listAllTools().length,
  });
});

app.get('/api/brain', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    recipes: listRecipes(),
    actions: listActionFiles(),
    brandProfiles: listBrandProfiles(),
    fonts: listLocalFonts(),
    projects: listProjects(),
  });
});

app.get('/api/mcp/tools', (_req: Request, res: Response) => {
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
    command: z.string().min(1),
    args: z.array(z.string()).default([]),
    env: z.record(z.string()).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: parsed.error.message });
    return;
  }
  try {
    const status = await mcp.addServer(parsed.data);
    res.json({ ok: true, server: status, tools: mcp.listAllTools() });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/mcp/call', async (req: Request, res: Response) => {
  const schema = z.object({
    tool: z.string().min(1),
    serverId: z.string().default('photocraft'),
    args: z.record(z.unknown()).default({}),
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

app.get('/api/chat/presets', (_req: Request, res: Response) => {
  res.json({ ok: true, presets: CHAT_PROVIDER_PRESETS });
});

app.get('/api/projects/:slug/chat', (req: Request, res: Response) => {
  try {
    res.json({ ok: true, ...readProjectChatHistory(String(req.params.slug || '')) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.put('/api/projects/:slug/chat', (req: Request, res: Response) => {
  const schema = z.object({ messages: z.array(z.record(z.unknown())) });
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

// Composite action: save_learned_recipe + memory_search_and_learn + sync_project_memory
app.post('/api/taste/learn', async (req: Request, res: Response) => {
  const schema = z.object({
    recipeName: z.string().regex(/^[a-zA-Z0-9_-]{2,80}$/),
    description: z.string().default(''),
    notes: z.string().default(''),
    defaults: z.record(z.unknown()).default({}),
    steps: z.array(z.record(z.unknown())).min(1),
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
  const results: Record<string, unknown> = {};
  try {
    const saveRes = await mcp.callTool('save_learned_recipe', {
      name: d.recipeName,
      description: d.description,
      notes: d.notes,
      defaults: d.defaults,
      steps: d.steps,
    });
    results.save_learned_recipe = saveRes.data;

    const lessonContent =
      d.lessonText.trim() ||
      `Learned design taste '${d.recipeName}': ${d.description || d.notes}`.trim();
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
      summary: `Saved recipe '${d.recipeName}' and recorded style preference in semantic memory.`,
      design_md_update: d.designMdUpdate,
      run_graphify: true,
    });
    results.sync_project_memory = syncRes.data;

    res.json({
      ok: true,
      recipe: d.recipeName,
      projectSlug: safeSlug,
      results,
      recipes: listRecipes(),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err), results });
  }
});

app.post('/api/chat', async (req: Request, res: Response) => {
  const schema = z.object({
    engine: z.enum(['local-studio', 'vercel-ai', 'opencode']).default('local-studio'),
    provider: z.enum(['openai', 'google', 'anthropic', 'openai-compatible']).optional(),
    model: z.string().optional(),
    baseUrl: z.string().optional(),
    apiKey: z.string().optional(),
    opencodeUrl: z.string().optional(),
    messages: z.array(z.object({ role: z.enum(['user', 'assistant', 'system']), content: z.string() })).min(1),
    designMd: z.string().optional(),
    projectSlug: z.string().optional(),
    referenceAnalysis: z.record(z.unknown()).nullable().optional(),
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

// Serve built React SPA client.
if (fs.existsSync(CLIENT_DIST_DIR)) {
  app.use(
    express.static(CLIENT_DIST_DIR, {
      setHeaders: (res, filePath) => {
        if (filePath.toLowerCase().endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-store');
        }
      },
    }),
  );
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/photocraft') || req.path.startsWith('/fonts/')) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(CLIENT_DIST_DIR, 'index.html'));
  });
} else {
  app.get('/', (_req: Request, res: Response) => {
    res.status(200).send('studio-panel client not built yet. Run npm run build in studio-panel/.');
  });
}

async function start() {
  await mcp.loadAndConnect();
  const server = app.listen(PORT, HOST, () => {
    console.log(`[studio-panel] Listening on http://${HOST}:${PORT} (root=${PHOTOCRAFT_ROOT}, photocraft=${webRoot || 'missing'})`);
  });

  const shutdown = async () => {
    await mcp.closeAll();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('[studio-panel] Fatal startup error:', err);
  process.exit(1);
});
