import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-no-provider-'));
process.env.PHOTOCRAFT_ROOT = root;
// These tests must never use a real provider credential or send client data.
for (const key of ['OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'JEV_API_KEY', 'JEV_BASE_URL',
  'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY']) {
  delete process.env[key];
}
const { runChat } = await import('../server/chatEngine.js');
const { McpManager } = await import('../server/mcpManager.js');
after(() => fs.rmSync(root, { recursive: true, force: true }));

class TestMcpBoundary extends McpManager {
  override hasTool(name: string) { return name === 'search_free_assets'; }
  override async callTool(name: string) {
    const data = name === 'studio_preflight'
      ? { runtime: { effective_mode: 'live' }, capabilities: { mcp_tools_count: 27, recipes_count: 11 }, memory_hits: [] }
      : { assets: [{ id: 'iconify:test:star', title: 'star', category: 'icons', url: 'https://example.test/star.svg', source: 'iconify' }] };
    return { ok: true, isError: false, rawText: JSON.stringify(data), data };
  }
}

test('external provider without a key reports failure rather than a local design success', async () => {
  for (const [engine, provider] of [['vercel-ai', 'openai-compatible'], ['claude-agent', 'opencode-go']] as const) {
    const result = await runChat({
      engine, provider, messages: [{ role: 'user', content: 'Search asset star icon' }],
    }, new TestMcpBoundary());
    assert.equal(result.ok, false);
    assert.equal(result.engine, engine);
    assert.match(result.reply, /Missing.*(key|TOKEN)/i);
    assert.equal(result.toolTrace.some((x) => x.tool === 'search_free_assets'), false);
    assert.deepEqual(result.assets, []);
  }
});

test('explicit Local Studio routes without an external provider', async () => {
  const result = await runChat({
    engine: 'local-studio', provider: 'local', messages: [{ role: 'user', content: 'Read-only status' }],
  }, new TestMcpBoundary());
  assert.equal(result.ok, true);
  assert.equal(result.engine, 'local-studio');
  assert.equal(result.preflight.ok, true);
});
