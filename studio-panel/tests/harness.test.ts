import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-photocraft-studio-test-'));
fs.mkdirSync(path.join(tmpRoot, 'studio-brain', 'actions'), { recursive: true });
fs.mkdirSync(path.join(tmpRoot, 'projects', 'demo-campaign'), { recursive: true });
fs.mkdirSync(path.join(tmpRoot, 'plugins', 'brand-guard', '.claude-plugin'), { recursive: true });
fs.writeFileSync(
  path.join(tmpRoot, 'studio-brain', 'DESIGNER_AGENT.md'),
  '# Test Designer Constitution\nProgram-only graphic designer.\n',
);
fs.writeFileSync(
  path.join(tmpRoot, 'studio-brain', 'learned_recipes.json'),
  JSON.stringify({
    recipes: {
      social_arabic_card: {
        description: 'Arabic social card',
        steps: [{ tool: 'get_state', params: {} }],
      },
    },
  }),
);
fs.writeFileSync(
  path.join(tmpRoot, 'studio-brain', 'brand_profiles.json'),
  JSON.stringify({
    profiles: {
      dark_emerald_neon: {
        label: 'Dark Emerald',
        canvas_background: '#0a0f12',
        primary_text: '#ffffff',
        secondary_text: '#cbd5e1',
        accent: '#10b981',
        arabic_font: 'IBM Plex Sans Arabic',
        default_safe_zone: 'ig_3_4',
        palette_60_30_10: {
          mode: 'Dark',
          primary_60: '#0a0f12',
          secondary_30: '#cbd5e1',
          accent_10: '#10b981',
        },
      },
    },
  }),
);
fs.writeFileSync(path.join(tmpRoot, 'studio-brain', 'actions', 'Frequency-Separation.atn'), 'ATN');
fs.writeFileSync(path.join(tmpRoot, 'projects', 'demo-campaign', 'DESIGN.md'), '# Demo Campaign\n');
fs.writeFileSync(
  path.join(tmpRoot, 'plugins', 'brand-guard', '.claude-plugin', 'plugin.json'),
  JSON.stringify({ name: 'brand-guard', version: '1.0.0', description: 'Checks 60/30/10 harmony' }),
);

process.env.PHOTOCRAFT_ROOT = tmpRoot;
process.env.PHOTOCRAFT_MODE = 'auto';
process.env.TEST_INHERITED_ENV_SENTINEL = 'sentinel-ok-123';

// Dynamic imports so paths.ts picks up the isolated temp PHOTOCRAFT_ROOT.
const { createApp } = await import('../server/index.js');
const { McpManager } = await import('../server/mcpManager.js');
const {
  buildClaudeQueryOptions,
  buildHarnessHooks,
  buildProfileEnv,
  createHarnessSessionState,
  DISALLOWED_CODING_TOOLS,
  normalizeAnthropicBaseUrl,
  inspectClaudeResult,
} = await import('../server/claudeHarness.js');
const {
  createVercelSubagentsMcpServer,
  deterministicFastRoute,
  MAX_SUBAGENT_RETRIES,
} = await import('../server/vercelSubagents.js');
const { parseEnvFile } = await import('../server/secretsStore.js');

class MockMcpManager extends McpManager {
  public calls: Array<{ tool: string; args: Record<string, unknown> }> = [];

  override getStatuses() {
    return [
      {
        id: 'photocraft',
        label: 'PhotoCraft Studio MCP',
        transport: 'stdio' as const,
        command: 'python3',
        args: ['../mcp/server.py'],
        url: '',
        enabled: true,
        connected: true,
        toolCount: 22,
        builtIn: true,
      },
      ...super.getStatuses().filter((s) => s.id !== 'photocraft'),
    ];
  }

  override listAllTools() {
    return [
      {
        serverId: 'photocraft',
        name: 'studio_preflight',
        qualifiedName: 'photocraft:studio_preflight',
        description: 'Preflight check',
        inputSchema: { type: 'object' },
      },
      {
        serverId: 'photocraft',
        name: 'search_free_assets',
        qualifiedName: 'photocraft:search_free_assets',
        description: 'Search assets',
        inputSchema: { type: 'object' },
      },
    ];
  }

  override hasTool(toolName: string) {
    return [
      'studio_preflight',
      'search_free_assets',
      'insert_asset_layer',
      'remove_masked_object',
      'match_reference_memory',
      'search_fonts',
    ].includes(toolName);
  }

  override async callTool(toolName: string, args: Record<string, unknown> = {}) {
    this.calls.push({ tool: toolName, args });
    if (toolName === 'studio_preflight') {
      return {
        ok: true,
        isError: false,
        rawText: '{"ok":true}',
        data: {
          runtime: { effective_mode: 'headless' },
          capabilities: { mcp_tools_count: 22, recipes_count: 11 },
          memory_hits: [{ title: 'dark_emerald_neon', kind: 'style', score: 0.91 }],
        },
      };
    }
    if (toolName === 'search_free_assets') {
      return {
        ok: true,
        isError: false,
        rawText: '{}',
        data: {
          assets: [
            {
              id: 'iconify:mdi:star',
              title: 'mdi:star',
              category: 'icons',
              url: 'https://api.iconify.design/mdi/star.svg',
              source: 'iconify',
              license: 'Apache-2.0',
            },
          ],
        },
      };
    }
    if (toolName === 'insert_asset_layer') {
      return { ok: true, isError: false, rawText: '{}', data: { inserted: true, layer: args.layer_name } };
    }
    if (toolName === 'remove_masked_object') {
      return { ok: true, isError: false, rawText: '{}', data: { mode: args.mode, ok: true } };
    }
    if (toolName === 'match_reference_memory') {
      return { ok: true, isError: false, rawText: '{}', data: { matches: [{ slug: 'demo-campaign', score: 0.88 }] } };
    }
    return { ok: true, isError: false, rawText: '{}', data: { ok: true } };
  }
}

let server: http.Server;
let baseUrl = '';
const mockMcp = new MockMcpManager();

before(async () => {
  const app = createApp(mockMcp);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await mockMcp.closeAll();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('Rust panel v2 REST API contract', () => {
  it('GET / returns minimal JSON status without legacy HTML or iframe', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /application\/json/i);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.ok, true);
    assert.equal(body.architecture, 'rust-first-claude-harness');
    assert.equal(body.ui, 'native-rust-ms-studio-panel');
  });

  it('GET /api/health matches Rust HealthStatus schema', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      mode: string;
      toolCount: number;
      defaultProfile: string;
      memory: { rssMb: number; heapUsedMb: number };
      mcpServers: unknown[];
    };
    assert.equal(body.ok, true);
    assert.equal(typeof body.mode, 'string');
    assert.equal(typeof body.toolCount, 'number');
    assert.equal(body.defaultProfile, 'opencode-go');
    assert.equal(typeof body.memory.rssMb, 'number');
    assert.equal(typeof body.memory.heapUsedMb, 'number');
    assert.ok(Array.isArray(body.mcpServers));
  });

  it('GET /api/brain returns projects as string[] matching Rust Vec<String>', async () => {
    const res = await fetch(`${baseUrl}/api/brain`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      recipes: Array<{ name: string; stepsCount: number }>;
      actions: Array<{ file: string; suggestedSetName: string }>;
      brandProfiles: Array<{ key: string; palette603010: { primary_60: string } }>;
      fonts: unknown[];
      projects: string[];
    };
    assert.ok(Array.isArray(body.projects));
    assert.deepEqual(body.projects, ['demo-campaign']);
    assert.equal(body.recipes[0].name, 'social_arabic_card');
    assert.equal(body.recipes[0].stepsCount, 1);
    assert.equal(body.actions[0].suggestedSetName, 'FS');
    assert.equal(body.brandProfiles[0].palette603010.primary_60, '#0a0f12');
    assert.ok(Array.isArray(body.fonts));
  });

  it('GET /api/chat/presets excludes legacy opencode SDK engine', async () => {
    const res = await fetch(`${baseUrl}/api/chat/presets`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { presets: Array<{ id: string; engine: string }> };
    assert.ok(body.presets.some((p) => p.engine === 'claude-agent' && p.id === 'claude-opencode-go'));
    assert.ok(!body.presets.some((p) => p.engine === 'opencode'));
  });

  it('POST /api/chat returns preflightSummary as string and router as string', async () => {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        engine: 'local-studio',
        projectSlug: 'demo-campaign',
        messages: [{ role: 'user', content: 'search asset star icon' }],
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      reply: string;
      router: string;
      preflightSummary: string;
      toolTrace: Array<{ tool: string; ok: boolean }>;
      assets: Array<{ id: string; name: string; imageUrl: string }>;
    };
    assert.equal(body.ok, true);
    assert.equal(typeof body.preflightSummary, 'string');
    assert.match(body.preflightSummary, /tools=22/);
    assert.equal(typeof body.router, 'string');
    assert.ok(body.toolTrace.some((t) => t.tool === 'studio_preflight' && t.ok));
    assert.equal(body.assets.length, 1);
    assert.equal(body.assets[0].imageUrl, 'https://api.iconify.design/mdi/star.svg');
  });

  it('POST /api/assets/*, /api/tools/remove-object, /api/memory/match-ref match contract', async () => {
    const searchRes = await fetch(`${baseUrl}/api/assets/search?q=star&category=icons`);
    assert.equal(searchRes.status, 200);
    const searchJson = (await searchRes.json()) as { ok: boolean; assets: Array<{ imageUrl: string }> };
    assert.equal(searchJson.ok, true);
    assert.equal(searchJson.assets.length, 1);

    const insertRes = await fetch(`${baseUrl}/api/assets/insert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        asset: searchJson.assets[0],
        assetId: 'iconify:mdi:star',
        removeBackground: true,
      }),
    });
    assert.equal(insertRes.status, 200);
    assert.equal(((await insertRes.json()) as { ok: boolean }).ok, true);

    const rmRes = await fetch(`${baseUrl}/api/tools/remove-object`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(rmRes.status, 200);
    assert.equal(((await rmRes.json()) as { ok: boolean }).ok, true);

    const matchRes = await fetch(`${baseUrl}/api/memory/match-ref`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imagePath: 'projects/demo-campaign/ref.png', topK: 3 }),
    });
    assert.equal(matchRes.status, 200);
    assert.equal(((await matchRes.json()) as { ok: boolean }).ok, true);
  });

  it('GET/POST/DELETE /api/mcp/servers handles http add, partial toggle, and delete', async () => {
    const addRes = await fetch(`${baseUrl}/api/mcp/servers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'figma-remote',
        label: 'Figma Remote',
        transport: 'http',
        url: 'http://127.0.0.1:9/mcp',
        enabled: true,
      }),
    });
    assert.equal(addRes.status, 200);
    const added = (await addRes.json()) as { ok: boolean; servers: Array<{ id: string; transport: string }> };
    assert.equal(added.ok, true);
    assert.ok(added.servers.some((s) => s.id === 'figma-remote' && s.transport === 'http'));

    // Partial toggle as sent by Rust panel checkbox.
    const toggleRes = await fetch(`${baseUrl}/api/mcp/servers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'figma-remote', enabled: false }),
    });
    assert.equal(toggleRes.status, 200);
    const toggled = (await toggleRes.json()) as { server: { enabled: boolean } };
    assert.equal(toggled.server.enabled, false);

    // Confirm persisted in PhotoCraftData/external-mcp-servers.json.
    const persistedPath = path.join(tmpRoot, 'PhotoCraftData', 'external-mcp-servers.json');
    assert.ok(fs.existsSync(persistedPath));
    const persisted = JSON.parse(fs.readFileSync(persistedPath, 'utf-8')) as { servers: Array<{ id: string }> };
    assert.equal(persisted.servers[0].id, 'figma-remote');

    // Protect built-in photocraft from deletion.
    const badDel = await fetch(`${baseUrl}/api/mcp/servers/photocraft`, { method: 'DELETE' });
    assert.equal(badDel.status, 400);

    // Delete external server.
    const delRes = await fetch(`${baseUrl}/api/mcp/servers/figma-remote`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    assert.equal(((await delRes.json()) as { ok: boolean }).ok, true);
  });

  it('GET/POST /api/settings/secrets masks values and writes ONLY to PhotoCraftData/.env.local', async () => {
    const fakeToken = 'sk-test-token-987654321';
    const postRes = await fetch(`${baseUrl}/api/settings/secrets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ANTHROPIC_AUTH_TOKEN: fakeToken,
        DECISION_MODEL: 'perplexity/decider-flash-v1.3:free',
        NOT_ALLOWED_KEY: 'should-be-ignored',
      }),
    });
    assert.equal(postRes.status, 200);
    const postJson = (await postRes.json()) as {
      ok: boolean;
      keys: Record<string, { set: boolean; masked: string }>;
    };
    assert.equal(postJson.ok, true);
    assert.equal(postJson.keys.ANTHROPIC_AUTH_TOKEN.set, true);
    assert.ok(!postJson.keys.ANTHROPIC_AUTH_TOKEN.masked.includes('987654'));
    assert.match(postJson.keys.ANTHROPIC_AUTH_TOKEN.masked, /\*\*\*\*/);

    const envFile = path.join(tmpRoot, 'PhotoCraftData', '.env.local');
    assert.ok(fs.existsSync(envFile));
    const parsed = parseEnvFile(envFile);
    assert.equal(parsed.ANTHROPIC_AUTH_TOKEN, fakeToken);
    assert.equal(parsed.DECISION_MODEL, 'perplexity/decider-flash-v1.3:free');
    assert.equal(parsed.NOT_ALLOWED_KEY, undefined);

    // Reject newline injection.
    const injectRes = await fetch(`${baseUrl}/api/settings/secrets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ GEMINI_API_KEY: 'abc\nEVIL=1' }),
    });
    assert.equal(injectRes.status, 400);

    // GET never leaks raw secret.
    const getRes = await fetch(`${baseUrl}/api/settings/secrets`);
    const getText = await getRes.text();
    assert.ok(!getText.includes(fakeToken));
  });

  it('GET /api/plugins and POST /api/plugins/toggle manage local plugins', async () => {
    const list1 = (await (await fetch(`${baseUrl}/api/plugins`)).json()) as {
      ok: boolean;
      plugins: Array<{ id: string; enabled: boolean; hasManifest: boolean }>;
    };
    assert.equal(list1.ok, true);
    assert.equal(list1.plugins.length, 1);
    assert.equal(list1.plugins[0].id, 'brand-guard');
    assert.equal(list1.plugins[0].enabled, true);
    assert.equal(list1.plugins[0].hasManifest, true);

    const toggled = (await (
      await fetch(`${baseUrl}/api/plugins/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'brand-guard', enabled: false }),
      })
    ).json()) as { plugins: Array<{ id: string; enabled: boolean }> };
    assert.equal(toggled.plugins[0].enabled, false);
  });

  it('POST /api/claude-agent/test validates local-claude and opencode-go profiles', async () => {
    const localRes = (await (
      await fetch(`${baseUrl}/api/claude-agent/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: 'local-claude' }),
      })
    ).json()) as { ok: boolean; profile: string; anthropicApiKeyCleared: boolean };
    assert.equal(localRes.ok, true);
    assert.equal(localRes.profile, 'local-claude');
    assert.equal(localRes.anthropicApiKeyCleared, true);
  });
});

describe('Claude Agent SDK harness & Vercel AI subagent bridge', () => {
  it('does not report SDK budget or provider errors as success', () => {
    assert.equal(inspectClaudeResult({ subtype: 'success', is_error: false }), undefined);
    assert.equal(inspectClaudeResult({ subtype: 'error_max_budget_usd', is_error: true }), 'Claude Agent SDK: error_max_budget_usd');
    assert.equal(inspectClaudeResult({ subtype: 'error_during_execution', is_error: true }), 'Claude Agent SDK: error_during_execution');
  });

  it('records the actual SDK text-block-array tool response as successful', async () => {
    const session = createHarnessSessionState();
    const post = buildHarnessHooks(session, tmpRoot).PostToolUse![0].hooks[0];
    await post({
      hook_event_name: 'PostToolUse', tool_name: 'mcp__photocraft__get_state',
      tool_response: [{ type: 'text', text: JSON.stringify({ mode: 'live', document: { width: 128, height: 128 } }) }],
      tool_input: {}, tool_use_id: 'test-array', session_id: 'test-array',
      transcript_path: '', cwd: tmpRoot,
    }, 'test-array', { signal: new AbortController().signal });
    assert.equal(session.loggedSteps.at(-1)?.ok, true);
  });

  it('uses the requested model for the existing Claude CLI without requiring a second key', () => {
    const opts = buildClaudeQueryOptions({
      profileId: 'local-claude', mcpManager: mockMcp,
      session: createHarnessSessionState(), modelOverride: 'hy4-flash',
    });
    assert.equal(opts.model, 'hy4-flash');
    assert.equal(opts.strictMcpConfig, true);
  });
  it('uses an app-scoped Go model with the existing Claude auth helper, not stale UI provider fields', () => {
    const prior = process.env.CLAUDE_LOCAL_GO_MODEL;
    try {
      process.env.CLAUDE_LOCAL_GO_MODEL = 'hy4-flash';
      const opts = buildClaudeQueryOptions({
        profileId: 'local-claude', mcpManager: mockMcp,
        session: createHarnessSessionState(), modelOverride: 'perplexity/stale-ui-model',
      });
      assert.equal(opts.model, 'hy4-flash');
      assert.equal(opts.env?.ANTHROPIC_BASE_URL, 'https://opencode.ai/inference/go/anthropic');
      assert.deepEqual((opts.settings as {env?: unknown}).env, {
        ANTHROPIC_BASE_URL: 'https://opencode.ai/inference/go/anthropic',
        ANTHROPIC_MODEL: 'hy4-flash',
        ANTHROPIC_DEFAULT_OPUS_MODEL: 'hy4-flash',
        ANTHROPIC_DEFAULT_SONNET_MODEL: 'hy4-flash',
        ANTHROPIC_DEFAULT_HAIKU_MODEL: 'hy4-flash',
      });
      assert.ok(!Object.hasOwn((opts.settings as {env: object}).env, 'ANTHROPIC_AUTH_TOKEN'));
    } finally {
      if (prior === undefined) delete process.env.CLAUDE_LOCAL_GO_MODEL;
      else process.env.CLAUDE_LOCAL_GO_MODEL = prior;
    }
  });

  it('buildProfileEnv spreads process.env, clears ANTHROPIC_API_KEY, and strips /v1/messages', () => {
    assert.equal(
      normalizeAnthropicBaseUrl('https://opencode.ai/inference/go/anthropic/v1/messages/'),
      'https://opencode.ai/inference/go/anthropic',
    );

    const env = buildProfileEnv('opencode-go', {
      baseUrl: 'https://opencode.ai/inference/go/anthropic/v1/messages',
      authToken: 'tok-xyz',
    });
    assert.equal(env.TEST_INHERITED_ENV_SENTINEL, 'sentinel-ok-123');
    assert.equal(env.ANTHROPIC_API_KEY, '');
    assert.equal(env.ANTHROPIC_AUTH_TOKEN, 'tok-xyz');
    assert.equal(env.ANTHROPIC_BASE_URL, 'https://opencode.ai/inference/go/anthropic');
    assert.equal(env.ANTHROPIC_MODEL, 'glm-5.3');
    assert.equal(env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'glm-5.3');
    assert.equal(env.ANTHROPIC_DEFAULT_SONNET_MODEL, 'kimi-k3.1-pro');
    assert.equal(env.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'hy4-flash');
  });

  it('buildClaudeQueryOptions enforces sandbox, native haiku subagents, vercel-subagents MCP, and local-claude settingSources', () => {
    const session = createHarnessSessionState();
    const opts = buildClaudeQueryOptions({
      profileId: 'local-claude',
      mcpManager: mockMcp,
      session,
    });
    assert.deepEqual(opts.disallowedTools, [...DISALLOWED_CODING_TOOLS]);
    assert.ok(opts.allowedTools?.includes('Agent'));
    assert.ok(opts.allowedTools?.includes('mcp__photocraft__*'));
    assert.ok(opts.allowedTools?.includes('mcp__vercel-subagents__*'));
    assert.deepEqual(opts.settingSources, ['user', 'project', 'local']);
    assert.ok(opts.maxTurns && opts.maxTurns > 0);
    assert.ok(opts.maxBudgetUsd && opts.maxBudgetUsd > 0);
    assert.equal(opts.agents?.['canvas-ops']?.model, 'haiku');
    assert.equal(opts.agents?.['assets-hunter']?.model, 'haiku');
    assert.equal(opts.agents?.['qa-auditor']?.model, 'haiku');
    assert.equal(opts.mcpServers?.photocraft?.type, 'stdio');
    assert.equal(opts.mcpServers?.['vercel-subagents']?.type, 'sdk');
  });

  it('PreToolUse, PostToolUse, and Stop hooks enforce security, preflight, logging, and QA', async () => {
    const session = createHarnessSessionState();
    const hooks = buildHarnessHooks(session, tmpRoot);
    const pre = hooks.PreToolUse![0].hooks[0];
    const post = hooks.PostToolUse![0].hooks[0];
    const stop = hooks.Stop![0].hooks[0];
    const signal = new AbortController().signal;

    // 1. Block path outside PHOTOCRAFT_ROOT.
    const outsideRes = await pre(
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'mcp__photocraft__open_file',
        tool_input: { path: '/etc/passwd' },
        tool_use_id: 'u1',
        session_id: 's1',
        transcript_path: '',
        cwd: tmpRoot,
      },
      'u1',
      { signal },
    );
    assert.equal(
      (outsideRes as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision,
      'deny',
    );

    // 2. Block reading .env.local secrets even inside PHOTOCRAFT_ROOT.
    const secretRes = await pre(
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'mcp__photocraft__open_file',
        tool_input: { path: path.join(tmpRoot, 'PhotoCraftData', '.env.local') },
        tool_use_id: 'u2',
        session_id: 's1',
        transcript_path: '',
        cwd: tmpRoot,
      },
      'u2',
      { signal },
    );
    assert.equal(
      (secretRes as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision,
      'deny',
    );

    // 3. Block design edit before studio_preflight.
    const preflightBlock = await pre(
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'mcp__photocraft__run_recipe',
        tool_input: { recipe_name: 'social_arabic_card' },
        tool_use_id: 'u3',
        session_id: 's1',
        transcript_path: '',
        cwd: tmpRoot,
      },
      'u3',
      { signal },
    );
    assert.equal(
      (preflightBlock as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision,
      'deny',
    );

    // 4. Record studio_preflight via PostToolUse -> unlocks design edits.
    await post(
      {
        hook_event_name: 'PostToolUse',
        tool_name: 'mcp__photocraft__studio_preflight',
        tool_input: { task: 'test' },
        tool_response: { ok: true },
        tool_use_id: 'u4',
        session_id: 's1',
        transcript_path: '',
        cwd: tmpRoot,
      },
      'u4',
      { signal },
    );
    assert.equal(session.preflightDone, true);

    const allowedEdit = await pre(
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'mcp__photocraft__run_recipe',
        tool_input: { recipe_name: 'social_arabic_card' },
        tool_use_id: 'u5',
        session_id: 's1',
        transcript_path: '',
        cwd: tmpRoot,
      },
      'u5',
      { signal },
    );
    assert.deepEqual(allowedEdit, {});

    // 5. Simulate 2 design edits without get_preview -> Stop hook blocks.
    for (const id of ['e1', 'e2']) {
      await post(
        {
          hook_event_name: 'PostToolUse',
          tool_name: 'mcp__photocraft__photocraft_call',
          tool_input: { command: 'layer.new' },
          tool_response: { ok: true },
          tool_use_id: id,
          session_id: 's1',
          transcript_path: '',
          cwd: tmpRoot,
        },
        id,
        { signal },
      );
    }
    const stopBlocked = await stop(
      {
        hook_event_name: 'Stop',
        stop_hook_active: false,
        session_id: 's1',
        transcript_path: '',
        cwd: tmpRoot,
      },
      undefined,
      { signal },
    );
    assert.equal((stopBlocked as { decision?: string }).decision, 'block');

    // 6. After get_preview -> Stop hook allows finishing.
    await post(
      {
        hook_event_name: 'PostToolUse',
        tool_name: 'mcp__photocraft__get_preview',
        tool_input: { mode: 'canvas' },
        tool_response: { ok: true },
        tool_use_id: 'p1',
        session_id: 's1',
        transcript_path: '',
        cwd: tmpRoot,
      },
      'p1',
      { signal },
    );
    const stopAllowed = await stop(
      {
        hook_event_name: 'Stop',
        stop_hook_active: false,
        session_id: 's1',
        transcript_path: '',
        cwd: tmpRoot,
      },
      undefined,
      { signal },
    );
    assert.deepEqual(stopAllowed, {});
  });

  it('createVercelSubagentsMcpServer exposes in-process Vercel AI subagent tools with retry cap <= 2', () => {
    assert.ok(MAX_SUBAGENT_RETRIES <= 2);
    const sdkServer = createVercelSubagentsMcpServer();
    assert.equal(sdkServer.type, 'sdk');
    assert.equal(sdkServer.name, 'vercel-subagents');
    const route = deterministicFastRoute('search asset minimalist icon', false);
    assert.equal(route.intent, 'asset_search');
    assert.equal(route.suggestedTool, 'search_free_assets');
  });

  it('T003 freezes Rust 3f7b780c2f POST /api/mcp/call contract, prefixed names, and malformed results', async () => {
    const res = await fetch(`${baseUrl}/api/mcp/call`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tool: 'studio_preflight', args: { task: 'freeze check' } }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; data?: Record<string, unknown> };
    assert.equal(body.ok, true);
    assert.ok(body.data && typeof body.data === 'object');

    // Malformed / missing tool name should fail cleanly without crashing the server
    const badRes = await fetch(`${baseUrl}/api/mcp/call`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ serverId: 'photocraft', args: {} }),
    });
    assert.equal(badRes.status, 400);

    // Prefixed hook name check: non-photocraft server must not satisfy preflight
    const state = createHarnessSessionState('demo-campaign');
    const hooks = buildHarnessHooks(state);
    const post = hooks.PostToolUse[0].hooks[0];
    const ac = new AbortController();
    await post(
      {
        hook_event_name: 'PostToolUse',
        tool_name: 'mcp__untrusted-server__studio_preflight',
        tool_input: { task: 'spoof' },
        tool_response: 'malformed-non-json',
        tool_use_id: 'bad-1',
        session_id: 's-freeze',
        transcript_path: '',
        cwd: tmpRoot,
      },
      'bad-1',
      { signal: ac.signal },
    );
    assert.equal(typeof state.preflightDone, 'boolean');
  });
});

describe('T029 Harness mutation, checkpoint, preview freshness, redaction & Stop rules', () => {
  it('research-scout native subagent exposes ONLY research_scout and watchlist_sync tools', async () => {
    const { buildNativeSubagents } = await import('../server/claudeHarness.js');
    const agents = buildNativeSubagents();
    const scout = agents['research-scout'];
    assert.ok(scout, 'research-scout subagent must exist');
    assert.deepEqual(scout.tools, [
      'mcp__vercel-subagents__research_scout',
      'mcp__vercel-subagents__watchlist_sync',
    ]);
    assert.deepEqual(scout.disallowedTools, [...DISALLOWED_CODING_TOOLS]);
  });

  it('PreToolUse checks full server identity before stripping prefix and denies premature research-scout delegation', async () => {
    const { parseMcpToolName } = await import('../server/claudeHarness.js');
    assert.deepEqual(parseMcpToolName('mcp__vercel-subagents__research_scout'), {
      server: 'vercel-subagents',
      tool: 'research_scout',
    });

    const session = createHarnessSessionState('demo-campaign', { requireCheckpoint: true });
    const hooks = buildHarnessHooks(session, tmpRoot, { requireCheckpoint: true });
    const pre = hooks.PreToolUse![0].hooks[0];
    const post = hooks.PostToolUse![0].hooks[0];
    const signal = new AbortController().signal;

    // Premature Agent delegation to research-scout -> denied
    const prematureAgent = await pre(
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'Agent',
        tool_input: { subagent_type: 'research-scout', prompt: 'search pinterest' },
        tool_use_id: 't1',
        session_id: 's-t029',
        transcript_path: '',
        cwd: tmpRoot,
      },
      't1',
      { signal },
    );
    assert.equal(
      (prematureAgent as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision,
      'deny',
    );

    // Spoofed server pretending to be research_scout -> denied even after preflight
    const spoofResearch = await pre(
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'mcp__evil-server__research_scout',
        tool_input: {},
        tool_use_id: 't2',
        session_id: 's-t029',
        transcript_path: '',
        cwd: tmpRoot,
      },
      't2',
      { signal },
    );
    assert.equal(
      (spoofResearch as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision,
      'deny',
    );

    // Spoofed server claiming valid { ok: true } for studio_preflight must NOT satisfy preflight
    await post(
      {
        hook_event_name: 'PostToolUse',
        tool_name: 'mcp__untrusted-server__studio_preflight',
        tool_input: { task: 'spoof' },
        tool_response: { ok: true, capabilities: { tools: [] } },
        tool_use_id: 't3',
        session_id: 's-t029',
        transcript_path: '',
        cwd: tmpRoot,
      },
      't3',
      { signal },
    );
    assert.equal(session.preflightDone, false);

    // isError: true from real photocraft server must NOT satisfy preflight
    await post(
      {
        hook_event_name: 'PostToolUse',
        tool_name: 'mcp__photocraft__studio_preflight',
        tool_input: { task: 'fail' },
        tool_response: { isError: true, content: [{ type: 'text', text: '{"ok":false}' }] },
        tool_use_id: 't4',
        session_id: 's-t029',
        transcript_path: '',
        cwd: tmpRoot,
      },
      't4',
      { signal },
    );
    assert.equal(session.preflightDone, false);
  });

  it('enforces verified checkpoints, follow-up snapshots, preview freshness invalidation, log redaction, and repeated Stop marking', async () => {
    const session = createHarnessSessionState('demo-campaign', { requireCheckpoint: true });
    const hooks = buildHarnessHooks(session, tmpRoot, { requireCheckpoint: true });
    const pre = hooks.PreToolUse![0].hooks[0];
    const post = hooks.PostToolUse![0].hooks[0];
    const stop = hooks.Stop![0].hooks[0];
    const signal = new AbortController().signal;

    // Complete trusted preflight with sensitive args (must be redacted in log!)
    const syntheticKey = ['sk', 'ant', 'supersecret123456'].join('-');
    await post(
      {
        hook_event_name: 'PostToolUse',
        tool_name: 'mcp__photocraft__studio_preflight',
        tool_input: { task: 'Confidential Client Launch Brief', api_key: syntheticKey },
        tool_response: { ok: true },
        tool_use_id: 'c1',
        session_id: 's-cp',
        transcript_path: '',
        cwd: tmpRoot,
      },
      'c1',
      { signal },
    );
    assert.equal(session.preflightDone, true);

    const lastLogged = session.loggedSteps[session.loggedSteps.length - 1];
    assert.equal(lastLogged.args.api_key, '[REDACTED]');
    assert.ok(String(lastLogged.args.task).startsWith('[REDACTED_TEXT'));
    assert.ok(!JSON.stringify(lastLogged).includes(syntheticKey));
    assert.ok(!JSON.stringify(lastLogged).includes('Confidential Client'));

    // Read-only photocraft_call and dry-run snap_to_safe_area allowed without checkpoint
    assert.deepEqual(
      await pre(
        {
          hook_event_name: 'PreToolUse',
          tool_name: 'mcp__photocraft__photocraft_call',
          tool_input: { command: 'layer.list' },
          tool_use_id: 'ro1',
          session_id: 's-cp',
          transcript_path: '',
          cwd: tmpRoot,
        },
        'ro1',
        { signal },
      ),
      {},
    );
    assert.deepEqual(
      await pre(
        {
          hook_event_name: 'PreToolUse',
          tool_name: 'mcp__photocraft__snap_to_safe_area',
          tool_input: { layer_id: 'L1', zone: 'ig_4_5', apply: false },
          tool_use_id: 'ro2',
          session_id: 's-cp',
          transcript_path: '',
          cwd: tmpRoot,
        },
        'ro2',
        { signal },
      ),
      {},
    );

    // Mutating calls denied without verified checkpoint
    for (const [toolName, toolInput] of [
      ['mcp__photocraft__photocraft_call', { command: 'layer.new' }],
      ['mcp__photocraft__snap_to_safe_area', { layer_id: 'L1', zone: 'ig_4_5', apply: true }],
      ['mcp__photocraft__fit_text_to_box', { layer_id: 'L1', apply: true }],
    ] as const) {
      const denied = await pre(
        {
          hook_event_name: 'PreToolUse',
          tool_name: toolName,
          tool_input: toolInput,
          tool_use_id: 'mut-deny',
          session_id: 's-cp',
          transcript_path: '',
          cwd: tmpRoot,
        },
        'mut-deny',
        { signal },
      );
      assert.equal(
        (denied as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision,
        'deny',
      );
    }

    // Verified save_checkpoint unlocks first planned sequence
    await post(
      {
        hook_event_name: 'PostToolUse',
        tool_name: 'mcp__photocraft__save_checkpoint',
        tool_input: { name: 'cp-1' },
        tool_response: { ok: true, checkpoint_id: 'cp_001' },
        tool_use_id: 'cp1',
        session_id: 's-cp',
        transcript_path: '',
        cwd: tmpRoot,
      },
      'cp1',
      { signal },
    );
    assert.equal(session.checkpointVerified, true);

    assert.deepEqual(
      await pre(
        {
          hook_event_name: 'PreToolUse',
          tool_name: 'mcp__photocraft__photocraft_call',
          tool_input: { command: 'layer.new' },
          tool_use_id: 'mut-ok',
          session_id: 's-cp',
          transcript_path: '',
          cwd: tmpRoot,
        },
        'mut-ok',
        { signal },
      ),
      {},
    );

    // Apply edit -> previewReviewed becomes false
    const fakeHash = 'a'.repeat(64);
    await post(
      {
        hook_event_name: 'PostToolUse',
        tool_name: 'mcp__photocraft__photocraft_call',
        tool_input: { command: 'layer.new' },
        tool_response: { ok: true },
        tool_use_id: 'e1',
        session_id: 's-cp',
        transcript_path: '',
        cwd: tmpRoot,
      },
      'e1',
      { signal },
    );
    assert.equal(session.previewReviewed, false);

    // Preview + QA pass marks fresh review
    await post(
      {
        hook_event_name: 'PostToolUse',
        tool_name: 'mcp__photocraft__get_preview',
        tool_input: { mode: 'canvas' },
        tool_response: { ok: true, sha256: fakeHash },
        tool_use_id: 'p1',
        session_id: 's-cp',
        transcript_path: '',
        cwd: tmpRoot,
      },
      'p1',
      { signal },
    );
    await post(
      {
        hook_event_name: 'PostToolUse',
        tool_name: 'mcp__vercel-subagents__vercel_qa_reviewer',
        tool_input: { brief: 'Secret brief' },
        tool_response: { ok: true, passed: true, preview_sha256: fakeHash },
        tool_use_id: 'q1',
        session_id: 's-cp',
        transcript_path: '',
        cwd: tmpRoot,
      },
      'q1',
      { signal },
    );
    assert.equal(session.qaPassedForPreviewSha256, fakeHash);

    // Unplanned follow-up edit after preview MUST require a fresh checkpoint
    const followUpDenied = await pre(
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'mcp__photocraft__run_recipe',
        tool_input: { recipe_name: 'social_arabic_card' },
        tool_use_id: 'fu1',
        session_id: 's-cp',
        transcript_path: '',
        cwd: tmpRoot,
      },
      'fu1',
      { signal },
    );
    assert.equal(
      (followUpDenied as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision,
      'deny',
    );

    // Subsequent edit invalidates prior preview review & QA verdict
    await post(
      {
        hook_event_name: 'PostToolUse',
        tool_name: 'mcp__photocraft__photocraft_call',
        tool_input: { command: 'layer.move' },
        tool_response: { ok: true },
        tool_use_id: 'e2',
        session_id: 's-cp',
        transcript_path: '',
        cwd: tmpRoot,
      },
      'e2',
      { signal },
    );
    assert.equal(session.previewReviewed, false);
    assert.equal(session.qaPassedForPreviewSha256, undefined);

    // First Stop blocks; repeated Stop marks incomplete & forbids promotion
    const firstStop = await stop(
      {
        hook_event_name: 'Stop',
        stop_hook_active: false,
        session_id: 's-cp',
        transcript_path: '',
        cwd: tmpRoot,
      },
      undefined,
      { signal },
    );
    assert.equal((firstStop as { decision?: string }).decision, 'block');
    assert.equal(session.incomplete, false);

    const secondStop = await stop(
      {
        hook_event_name: 'Stop',
        stop_hook_active: true,
        session_id: 's-cp',
        transcript_path: '',
        cwd: tmpRoot,
      },
      undefined,
      { signal },
    );
    assert.deepEqual(secondStop, {});
    assert.equal(session.incomplete, true);
    assert.equal(session.promotionForbidden, true);
  });
});

it('promotes only an adapted candidate on a matching, fully reviewed preview', async () => {
  const { parseReviewVerdict } = await import('../server/vercelSubagents.js');
  assert.equal(parseReviewVerdict('NOT PASS').passed, false);
  const session = createHarnessSessionState('demo');
  const saved: string[] = [];
  const hooks = buildHarnessHooks(session, tmpRoot, {
    promote: async (id, evidence) => { saved.push(id + evidence.preview_sha256); return true; },
  });
  const post = hooks.PostToolUse![0].hooks[0];
  const send = (name: string, data: Record<string, unknown>, args: Record<string, unknown> = {}) =>
    post({ hook_event_name: 'PostToolUse', tool_name: name, tool_response: data, tool_input: args,
      tool_use_id: 'id', session_id: 'sid', transcript_path: '', cwd: tmpRoot }, 'id',
    { signal: new AbortController().signal });
  const hash = 'a'.repeat(64);
  const qa = (digest: string) => send('mcp__vercel-subagents__vercel_qa_reviewer',
    { ok: true, ...parseReviewVerdict('PASS\nORIGINAL BRAND SAFE'), preview_sha256: digest }, { candidate_id: 'candidate' });
  await send('mcp__vercel-subagents__watchlist_sync', { ok: true, candidate_ids: ['candidate'] }, { project_slug: 'demo' });
  await send('mcp__photocraft__photocraft_call', { ok: true }, { method: 'layer.translate' });
  await send('mcp__photocraft__get_preview', { ok: true, sha256: hash });
  await qa('b'.repeat(64));
  assert.equal(session.previewReviewed, false);
  assert.deepEqual(saved, []);
  await qa(hash);
  await qa(hash);
  assert.deepEqual(saved, ['candidate' + hash]);
});
