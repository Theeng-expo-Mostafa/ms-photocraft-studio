import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-reference-taste-'));
process.env.PHOTOCRAFT_ROOT = root;
fs.mkdirSync(path.join(root, 'projects', 'demo'), { recursive: true });
const { createApp } = await import('../server/index.js');
const { McpManager } = await import('../server/mcpManager.js');
const { UPLOADS_DIR } = await import('../server/paths.js');

class McpBoundary extends McpManager {
  calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
  failTool = '';
  override async callTool(tool: string, args: Record<string, unknown>) {
    this.calls.push({ tool, args });
    let data: Record<string, unknown> = { ok: true };
    if (tool === 'analyze_reference_image') {
      const bytes = fs.statSync(path.resolve(root, String(args.image_path))).size;
      data = { ok: true, width: 20, height: 10, bytes };
    }
    if (tool === 'save_learned_recipe') data = { saved: true, memory_indexed: true };
    // An MCP envelope can be successful while the application's operation failed.
    if (tool === this.failTool) data = { ok: false, message: 'injected semantic failure' };
    return { ok: true, isError: false, data, rawText: JSON.stringify(data) };
  }
}
const boundary = new McpBoundary();
let server: Server;
let base: string;
before(async () => {
  server = createApp(boundary).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  base = `http://127.0.0.1:${address.port}`;
});
after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(root, { recursive: true, force: true });
});

async function post(route: string, payload: Record<string, unknown>) {
  const response = await fetch(base + route, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

test('12 MiB upload fits the base64 transport; semantic analysis failure removes only its own file', async () => {
  const payload = { filename: 'fixture.png', dataBase64: Buffer.alloc(12 * 1024 * 1024, 1).toString('base64') };
  let response = await post('/api/reference/analyze', payload);
  assert.equal(response.status, 200);
  assert.equal(response.body.ok, true);
  assert.equal((response.body.data as Record<string, unknown>).bytes, 12 * 1024 * 1024);
  const fileNames = fs.readdirSync(UPLOADS_DIR);
  assert.equal(fileNames.length, 1);
  boundary.failTool = 'analyze_reference_image';
  try {
    response = await post('/api/reference/analyze', { filename: 'fixture.png', dataBase64: 'YWJj' });
    assert.equal(response.body.ok, false);
    assert.deepEqual(fs.readdirSync(UPLOADS_DIR), fileNames);
  } finally {
    boundary.failTool = '';
  }
});

test('oversized decoded file never reaches the MCP boundary', async () => {
  const prior = boundary.calls.length;
  const result = await post('/api/reference/analyze', { filename: 'fixture.png', dataBase64: Buffer.alloc(12 * 1024 * 1024 + 1, 1).toString('base64') });
  assert.equal(result.status, 413);
  assert.equal(result.body.ok, false);
  assert.equal(boundary.calls.length, prior);
});

test('taste-only save is project-scoped and does not manufacture a recipe', async () => {
  boundary.calls.length = 0;
  const result = await post('/api/taste/learn', { recipeName: 'example_style', lessonText: 'Use muted contrast', projectSlug: 'demo' });
  assert.equal(result.body.ok, true);
  assert.equal(result.body.tasteSaved, true);
  assert.equal(result.body.recipeSaved, false);
  assert.equal(boundary.calls.some((call) => call.tool === 'save_learned_recipe'), false);
  const memoryCall = boundary.calls.find((call) => call.tool === 'memory_search_and_learn');
  assert.equal(memoryCall?.args.project_slug, 'demo');
  assert.equal(memoryCall?.args.key_slug, 'taste:demo:example_style');
});

test('partial taste save reports what was saved when project sync fails', async () => {
  boundary.failTool = 'sync_project_memory';
  try {
    const result = await post('/api/taste/learn', { recipeName: 'example_style', lessonText: 'Use muted contrast', projectSlug: 'demo' });
    assert.equal(result.body.ok, false);
    assert.equal(result.body.tasteSaved, true);
    assert.equal(result.body.projectSynced, false);
  } finally {
    boundary.failTool = '';
  }
});
