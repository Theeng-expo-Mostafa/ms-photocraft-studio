import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import type { BrandProfilePalette, PreflightSnapshot, TechniqueTag } from '../server/researchPolicy.js';
import type { ClockPort, PreflightReader, SearchPort, WatchlistReader } from '../server/researchScout.js';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-studio-scout-test-'));
fs.mkdirSync(path.join(tmpRoot, 'projects', 'demo-campaign'), { recursive: true });
process.env.PHOTOCRAFT_ROOT = tmpRoot;

const { isAllowedPublicHttpsUrl, RESEARCH_HTTP_STATUS, snapshotFromRawPreflight } = await import('../server/researchPolicy.js');
const { ResearchScoutService } = await import('../server/researchScout.js');
const { HttpSearchProvider } = await import('../server/searchProvider.js');
const { createApp } = await import('../server/index.js');
const { McpManager } = await import('../server/mcpManager.js');

const DEFAULT_PROFILE: BrandProfilePalette = {
  key: 'default_dark',
  canvas_background: '#0f172a',
  secondary_text: '#cbd5e1',
  accent: '#38bdf8',
};

function makeClock(initialWall = 1_700_000_000_000, initialMono = 1_000) {
  let wall = initialWall;
  let mono = initialMono;
  const clock: ClockPort = {
    monotonicMs: () => mono,
    wallMs: () => wall,
  };
  return {
    clock,
    advance(ms: number) {
      wall += ms;
      mono += ms;
    },
  };
}

function makeCleanPreflight(project_slug: string, task: string, wallMs: number, overrides: Partial<PreflightSnapshot> = {}): PreflightSnapshot {
  return {
    ok: true,
    project_slug,
    task,
    captured_at_ms: wallMs,
    project_exists: true,
    capabilities_complete: true,
    memory_warning: false,
    recipes: [],
    actions: [],
    tools: ['get_state', 'get_preview'],
    project_notes: '',
    memory_titles: [],
    memory_tags: [],
    ...overrides,
  };
}

function makePreflightReader(
  getSnap: (projectSlug: string, task: string, need: TechniqueTag) => PreflightSnapshot | null,
  exists = true,
): PreflightReader {
  return {
    projectExists: async (slug) => exists && slug === 'demo-campaign',
    getPreflight: async (slug, task, need) => getSnap(slug, task, need),
    getBrandProfile: async (key) => (key === 'default_dark' ? DEFAULT_PROFILE : null),
  };
}

const noopWatchlist: WatchlistReader = {
  isAllowedRepo: () => false,
  sync: async () => ({
    ok: true,
    scanned: 0,
    duplicates: 0,
    rejected: 0,
    candidates: [],
    policyVersion: 'v1',
    resolvedCommits: {},
  }),
};

describe('Research Scout policy & sequential fallback (T005)', () => {
  it('denies outbound search on local match (including tool alias) and incomplete/stale preflight', async () => {
    const { clock } = makeClock();
    let outboundCalls = 0;
    const searchPort: SearchPort = {
      search: async () => {
        outboundCalls += 1;
        return { ok: true, hits: [] };
      },
    };

    // 1. Local match via bundled capability alias: text-fit -> fit_text_to_box
    const svcLocal = new ResearchScoutService({
      preflightReader: makePreflightReader((slug, task) =>
        makeCleanPreflight(slug, task, clock.wallMs(), { tools: ['fit_text_to_box'] }),
      ),
      searchPort,
      watchlistReader: noopWatchlist,
      clock,
    });
    const localRes = await svcLocal.runScout({
      request_id: 'scout-local-1',
      project_slug: 'demo-campaign',
      task: 'Need help fitting Arabic headline',
      need: 'text-fit',
      brand_profile: 'default_dark',
      zone: 'ig_4_5',
    });
    assert.equal(localRes.ok, false);
    if (!localRes.ok) assert.equal(localRes.code, 'LOCAL_MATCH');
    assert.equal(outboundCalls, 0);

    // 2. Stale preflight -> PREFLIGHT_REQUIRED, zero calls
    const svcStale = new ResearchScoutService({
      preflightReader: makePreflightReader((slug, task) =>
        makeCleanPreflight(slug, task, clock.wallMs() - 120_000),
      ),
      searchPort,
      watchlistReader: noopWatchlist,
      clock,
    });
    const staleRes = await svcStale.runScout({
      request_id: 'scout-stale-1',
      project_slug: 'demo-campaign',
      task: 'Need editorial poster inspiration',
      need: 'editorial-layout',
      brand_profile: 'default_dark',
      zone: 'ig_4_5',
    });
    assert.equal(staleRes.ok, false);
    if (!staleRes.ok) assert.equal(staleRes.code, 'PREFLIGHT_REQUIRED');
    assert.equal(outboundCalls, 0);

    // 3. Memory warning / incomplete capabilities -> PREFLIGHT_REQUIRED, zero calls
    const svcWarn = new ResearchScoutService({
      preflightReader: makePreflightReader((slug, task) =>
        makeCleanPreflight(slug, task, clock.wallMs(), { memory_warning: true }),
      ),
      searchPort,
      watchlistReader: noopWatchlist,
      clock,
    });
    const warnRes = await svcWarn.runScout({
      request_id: 'scout-warn-1',
      project_slug: 'demo-campaign',
      task: 'Need editorial poster inspiration',
      need: 'editorial-layout',
      brand_profile: 'default_dark',
      zone: 'ig_4_5',
    });
    assert.equal(warnRes.ok, false);
    if (!warnRes.ok) assert.equal(warnRes.code, 'PREFLIGHT_REQUIRED');
    assert.equal(outboundCalls, 0);
  });

  it('executes exact sequential priority pinterest -> behance -> google, stops on first usable hit, and returns anti-copy payload <= 4096 bytes', async () => {
    const { clock } = makeClock();
    const queries: string[] = [];

    const svcBehance = new ResearchScoutService({
      preflightReader: makePreflightReader((slug, task) => makeCleanPreflight(slug, task, clock.wallMs())),
      searchPort: {
        search: async (q) => {
          queries.push(q);
          if (q.startsWith('site:pinterest.com')) {
            return { ok: true, hits: [] };
          }
          if (q.startsWith('site:behance.net')) {
            return {
              ok: true,
              hits: [
                // Spoofed origin must be skipped
                { link: 'https://behance.net.evil.example/fake', title: 'Spoof', snippet: 'Spoofed host should be ignored' },
                // Valid Behance hit
                {
                  link: 'https://www.behance.net/gallery/42/editorial-system',
                  title: 'Minimal Editorial Split',
                  snippet: 'Left focal visual with generous right headline breathing room',
                },
              ],
            };
          }
          return { ok: true, hits: [{ link: 'https://example.com/should-not-run', title: 'X', snippet: 'Should never query google' }] };
        },
      },
      watchlistReader: noopWatchlist,
      clock,
    });

    const res = await svcBehance.runScout({
      request_id: 'scout-seq-1',
      project_slug: 'demo-campaign',
      task: 'Confidential Acme Corp launch deck',
      need: 'editorial-layout',
      brand_profile: 'default_dark',
      zone: 'ig_4_5',
    });
    assert.equal(res.ok, true);
    assert.equal(queries.length, 2);
    assert.ok(queries[0].startsWith('site:pinterest.com '));
    assert.ok(queries[1].startsWith('site:behance.net '));
    // Public-only queries must never leak client task or project slug
    for (const q of queries) {
      assert.ok(!q.toLowerCase().includes('acme'));
      assert.ok(!q.toLowerCase().includes('demo-campaign'));
    }
    if (res.ok) {
      assert.equal(res.stage, 'behance');
      assert.deepEqual(res.sources, ['https://www.behance.net/gallery/42/editorial-system']);
      assert.equal(res.palette.primary, '#0F172A');
      assert.equal(res.palette.secondary, '#CBD5E1');
      assert.equal(res.palette.accent, '#38BDF8');
      assert.ok(res.adaptation.palette.length > 0 && res.adaptation.palette.length <= 240);
      assert.ok(res.adaptation.assets.length > 0 && res.adaptation.assets.length <= 240);
      assert.ok(res.adaptation.layout.length > 0 && res.adaptation.layout.length <= 240);
      assert.equal(new Set([res.adaptation.palette, res.adaptation.assets, res.adaptation.layout]).size, 3);
      assert.ok(Buffer.byteLength(JSON.stringify(res), 'utf8') <= 4096);
    }

    // All three stages empty -> NO_RESULT without inventing sources
    const svcEmpty = new ResearchScoutService({
      preflightReader: makePreflightReader((slug, task) => makeCleanPreflight(slug, task, clock.wallMs())),
      searchPort: {
        search: async () => ({ ok: true, hits: [] }),
      },
      watchlistReader: noopWatchlist,
      clock,
    });
    const emptyRes = await svcEmpty.runScout({
      request_id: 'scout-empty-1',
      project_slug: 'demo-campaign',
      task: 'Need editorial poster inspiration',
      need: 'editorial-layout',
      brand_profile: 'default_dark',
      zone: 'ig_4_5',
    });
    assert.equal(emptyRes.ok, false);
    if (!emptyRes.ok) assert.equal(emptyRes.code, 'NO_RESULT');
  });

  it('rejects spoofed origins, private/loopback IPs, credentials, HTTP, and script injections', () => {
    assert.equal(isAllowedPublicHttpsUrl('https://www.pinterest.com/pin/123/', 'pinterest'), true);
    assert.equal(isAllowedPublicHttpsUrl('https://pinterest.com.evil.com/pin/123/', 'pinterest'), false);
    assert.equal(isAllowedPublicHttpsUrl('https://evilpinterest.com/pin/123/', 'pinterest'), false);
    assert.equal(isAllowedPublicHttpsUrl('https://www.behance.net/gallery/1', 'behance'), true);
    assert.equal(isAllowedPublicHttpsUrl('https://user:pass@www.behance.net/gallery/1', 'behance'), false);
    assert.equal(isAllowedPublicHttpsUrl('http://www.pinterest.com/pin/123/', 'pinterest'), false);
    assert.equal(isAllowedPublicHttpsUrl('https://127.0.0.1/internal', 'google'), false);
    assert.equal(isAllowedPublicHttpsUrl('https://10.0.0.5/internal', 'google'), false);
    assert.equal(isAllowedPublicHttpsUrl('https://192.168.1.2/internal', 'google'), false);
    assert.equal(isAllowedPublicHttpsUrl('https://169.254.169.254/latest/meta-data/', 'google'), false);
    assert.equal(isAllowedPublicHttpsUrl('https://[::1]/secret', 'google'), false);
    assert.equal(isAllowedPublicHttpsUrl('https://localhost/admin', 'google'), false);
    assert.equal(isAllowedPublicHttpsUrl('https://design.example.com/article?x=<script>', 'google'), false);
  });

  it('advances on stage timeout, stops immediately on auth/quota/abort, and validates HttpSearchProvider bounds', async () => {
    const { clock } = makeClock();
    let calls = 0;
    const svcTimeout = new ResearchScoutService({
      preflightReader: makePreflightReader((slug, task) => makeCleanPreflight(slug, task, clock.wallMs())),
      searchPort: {
        search: async () => {
          calls += 1;
          return { ok: false, errorCode: 'TIMEOUT', message: 'stage timed out' };
        },
      },
      watchlistReader: noopWatchlist,
      clock,
    });
    const tRes = await svcTimeout.runScout({
      request_id: 'scout-to-1',
      project_slug: 'demo-campaign',
      task: 'Need palette inspiration',
      need: 'palette-inspiration',
      brand_profile: 'default_dark',
      zone: 'yt_16_9',
    });
    assert.equal(tRes.ok, false);
    if (!tRes.ok) assert.equal(tRes.code, 'TIMEOUT');
    assert.equal(calls, 3);

    // DENIED stops immediately after stage 1
    let deniedCalls = 0;
    const svcDenied = new ResearchScoutService({
      preflightReader: makePreflightReader((slug, task) => makeCleanPreflight(slug, task, clock.wallMs())),
      searchPort: {
        search: async () => {
          deniedCalls += 1;
          return { ok: false, errorCode: 'DENIED', message: 'bad key' };
        },
      },
      watchlistReader: noopWatchlist,
      clock,
    });
    const dRes = await svcDenied.runScout({
      request_id: 'scout-den-1',
      project_slug: 'demo-campaign',
      task: 'Need palette inspiration',
      need: 'palette-inspiration',
      brand_profile: 'default_dark',
      zone: 'yt_16_9',
    });
    assert.equal(dRes.ok, false);
    if (!dRes.ok) assert.equal(dRes.code, 'DENIED');
    assert.equal(deniedCalls, 1);

    // HttpSearchProvider: unconfigured -> UNAVAILABLE
    const unconfigured = new HttpSearchProvider({ endpoint: '' });
    assert.equal((await unconfigured.search('editorial', clock.monotonicMs() + 1000)).errorCode, 'UNAVAILABLE');

    // HttpSearchProvider: 302 redirect ignored, >64 KiB body ignored, 429 -> RATE_LIMIT
    const redirectProvider = new HttpSearchProvider({
      endpoint: 'https://search.example.com/customsearch/v1',
      clock,
      fetchFn: async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }),
    });
    const redirOut = await redirectProvider.search('editorial', clock.monotonicMs() + 4000);
    assert.equal(redirOut.ok, true);
    assert.deepEqual(redirOut.hits, []);

    const bigProvider = new HttpSearchProvider({
      endpoint: 'https://search.example.com/customsearch/v1',
      clock,
      fetchFn: async () =>
        new Response(JSON.stringify({ items: [{ link: 'https://www.pinterest.com/pin/1', title: 'x', snippet: 'a'.repeat(70_000) }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });
    const bigOut = await bigProvider.search('editorial', clock.monotonicMs() + 4000);
    assert.equal(bigOut.ok, true);
    assert.deepEqual(bigOut.hits, []);

    const rlProvider = new HttpSearchProvider({
      endpoint: 'https://search.example.com/customsearch/v1',
      clock,
      fetchFn: async () => new Response('quota', { status: 429 }),
    });
    const rlOut = await rlProvider.search('editorial', clock.monotonicMs() + 4000);
    assert.equal(rlOut.ok, false);
    assert.equal(rlOut.errorCode, 'RATE_LIMIT');

    // Raw preflight snapshot decoder rejects incomplete object
    assert.equal(snapshotFromRawPreflight({ ok: true }, 'demo-campaign', 'task', clock.wallMs()), null);
  });
});

describe('POST /api/research/scout auth, body cap, rate limit & HTTP status mapping (T005/T008)', () => {
  const TEST_TOKEN = 'test-session-bearer-token-002';
  const { clock, advance } = makeClock();
  let server: http.Server;
  let baseUrl = '';
  let nextSearchResult: { ok: boolean; hits?: Array<{ link: string; title: string; snippet: string }>; errorCode?: 'UNAVAILABLE' | 'TIMEOUT' | 'RATE_LIMIT' | 'DENIED' | 'INTERNAL' } = {
    ok: true,
    hits: [
      {
        link: 'https://www.pinterest.com/pin/9999/',
        title: 'Editorial Composition',
        snippet: 'Balanced negative space with top-right anchor',
      },
    ],
  };

  before(async () => {
    const mcp = new McpManager();
    const svc = new ResearchScoutService({
      preflightReader: makePreflightReader((slug, task) => makeCleanPreflight(slug, task, clock.wallMs())),
      searchPort: {
        search: async () => nextSearchResult,
      },
      watchlistReader: noopWatchlist,
      clock,
    });
    const app = createApp(mcp, {
      researchService: svc,
      researchBearerToken: TEST_TOKEN,
      clock,
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  const validBody = (request_id: string) => ({
    request_id,
    project_slug: 'demo-campaign',
    task: 'Need editorial layout inspiration',
    need: 'editorial-layout',
    brand_profile: 'default_dark',
    zone: 'ig_4_5',
  });

  it('rejects missing/wrong bearer, query tokens, untrusted Origin/Host, duplicate keys, unknown fields, and >8 KiB bodies', async () => {
    // Missing bearer -> 403 DENIED
    const noAuth = await fetch(`${baseUrl}/api/research/scout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validBody('r-noauth')),
    });
    assert.equal(noAuth.status, 403);
    assert.equal(((await noAuth.json()) as { code: string }).code, 'DENIED');

    // Wrong bearer -> 403 DENIED
    const badAuth = await fetch(`${baseUrl}/api/research/scout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer wrong-token' },
      body: JSON.stringify(validBody('r-badauth')),
    });
    assert.equal(badAuth.status, 403);

    // Query token -> 403 DENIED
    const qTok = await fetch(`${baseUrl}/api/research/scout?token=${TEST_TOKEN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validBody('r-qtok')),
    });
    assert.equal(qTok.status, 403);

    // Untrusted Origin -> 403 DENIED
    const badOrigin = await fetch(`${baseUrl}/api/research/scout`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${TEST_TOKEN}`,
        origin: 'https://evil.example.com',
      },
      body: JSON.stringify(validBody('r-origin')),
    });
    assert.equal(badOrigin.status, 403);

    // Untrusted Host -> 403 DENIED using node:http
    const hostStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        `${baseUrl}/api/research/scout`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${TEST_TOKEN}`,
            host: 'evil.example.com',
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end(JSON.stringify(validBody('r-host')));
    });
    assert.equal(hostStatus, 403);

    // Duplicate JSON keys -> 400 INVALID_INPUT
    const dupRes = await fetch(`${baseUrl}/api/research/scout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TEST_TOKEN}` },
      body: '{"request_id":"a","request_id":"b","project_slug":"demo-campaign"}',
    });
    assert.equal(dupRes.status, 400);
    assert.equal(((await dupRes.json()) as { code: string }).code, 'INVALID_INPUT');

    // Unknown field -> 400 INVALID_INPUT
    const extraRes = await fetch(`${baseUrl}/api/research/scout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TEST_TOKEN}` },
      body: JSON.stringify({ ...validBody('r-extra'), rawQuery: 'bypass' }),
    });
    assert.equal(extraRes.status, 400);

    // >8 KiB body -> 400 INVALID_INPUT
    const hugeRes = await fetch(`${baseUrl}/api/research/scout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TEST_TOKEN}` },
      body: JSON.stringify({ ...validBody('r-huge'), padding: 'x'.repeat(9000) }),
    });
    assert.equal(hugeRes.status, 400);
  });

  it('maps HTTP status codes accurately and enforces 6/min per-session rate limit', async () => {
    advance(61_000);
    assert.equal(RESEARCH_HTTP_STATUS.INVALID_INPUT, 400);
    assert.equal(RESEARCH_HTTP_STATUS.DENIED, 403);
    assert.equal(RESEARCH_HTTP_STATUS.PREFLIGHT_REQUIRED, 409);
    assert.equal(RESEARCH_HTTP_STATUS.LOCAL_MATCH, 409);
    assert.equal(RESEARCH_HTTP_STATUS.CONFLICT, 409);
    assert.equal(RESEARCH_HTTP_STATUS.NO_RESULT, 422);
    assert.equal(RESEARCH_HTTP_STATUS.RATE_LIMIT, 429);
    assert.equal(RESEARCH_HTTP_STATUS.UNAVAILABLE, 503);
    assert.equal(RESEARCH_HTTP_STATUS.TIMEOUT, 504);

    // 1. 200 OK
    const okRes = await fetch(`${baseUrl}/api/research/scout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TEST_TOKEN}` },
      body: JSON.stringify(validBody('r-map-1')),
    });
    assert.equal(okRes.status, 200);

    // 2. 409 CONFLICT on reused request_id with different payload
    const conflictRes = await fetch(`${baseUrl}/api/research/scout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TEST_TOKEN}` },
      body: JSON.stringify({ ...validBody('r-map-1'), zone: 'yt_16_9' }),
    });
    assert.equal(conflictRes.status, 409);
    assert.equal(((await conflictRes.json()) as { code: string }).code, 'CONFLICT');

    // 3. 503 UNAVAILABLE
    nextSearchResult = { ok: false, errorCode: 'UNAVAILABLE' };
    const unavailRes = await fetch(`${baseUrl}/api/research/scout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TEST_TOKEN}` },
      body: JSON.stringify({ ...validBody('r-map-2'), zone: 'reel_9_16' }),
    });
    assert.equal(unavailRes.status, 503);

    // 4. 504 TIMEOUT
    nextSearchResult = { ok: false, errorCode: 'TIMEOUT' };
    const timeoutRes = await fetch(`${baseUrl}/api/research/scout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TEST_TOKEN}` },
      body: JSON.stringify({ ...validBody('r-map-3'), zone: 'ig_3_4' }),
    });
    assert.equal(timeoutRes.status, 504);

    // 5. 422 NO_RESULT
    nextSearchResult = { ok: true, hits: [] };
    const noRes = await fetch(`${baseUrl}/api/research/scout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TEST_TOKEN}` },
      body: JSON.stringify({ ...validBody('r-map-4'), task: 'Carousel grid', need: 'carousel-grid' }),
    });
    assert.equal(noRes.status, 422);

    // 6. 6th request in window succeeds (with empty hits -> 422), 7th hits 429 RATE_LIMIT
    const sixth = await fetch(`${baseUrl}/api/research/scout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TEST_TOKEN}` },
      body: JSON.stringify({ ...validBody('r-map-5'), task: 'Palette inspiration', need: 'palette-inspiration' }),
    });
    assert.equal(sixth.status, 422);

    const seventh = await fetch(`${baseUrl}/api/research/scout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TEST_TOKEN}` },
      body: JSON.stringify({ ...validBody('r-map-6'), need: 'palette-inspiration' }),
    });
    assert.equal(seventh.status, 429);
    assert.equal(((await seventh.json()) as { code: string }).code, 'RATE_LIMIT');
  });
});

it('binds real Python preflight fields to the original task and project', () => {
  const raw = {
    ok: true, task: 'layout', project_context: { exists: true, slug: 'demo', project_memory_tail: 'local notes' },
    capabilities: { mcp_tools: ['fit_text_to_box'], recipes: [], actions: [] }, memory_hits: [],
  };
  const snapshot = snapshotFromRawPreflight(raw, 'demo', 'layout', Date.now());
  assert.equal(snapshot?.capabilities_complete, true);
  assert.deepEqual(snapshot?.tools, ['fit_text_to_box']);
  assert.match(snapshot!.project_notes, /local notes/);
  assert.equal(snapshotFromRawPreflight(raw, 'other', 'layout', Date.now()), null);
  assert.equal(snapshotFromRawPreflight(raw, 'demo', 'other', Date.now()), null);
});

it('reauthorizes receipt replay, expires cached results and rejects unrelated tags', async () => {
  const { clock, advance } = makeClock();
  let warning = false;
  let calls = 0;
  const service = new ResearchScoutService({
    clock,
    preflightReader: makePreflightReader((slug, task) =>
      makeCleanPreflight(slug, task, clock.wallMs(), { memory_warning: warning })),
    watchlistReader: noopWatchlist,
    searchPort: { search: async () => {
      calls++;
      return { ok: true, hits: [{ link: 'https://www.pinterest.com/pin/123/', title: 'Editorial layout', snippet: 'Editorial negative space' }] };
    } },
  });
  const body = { request_id: 'r1', project_slug: 'demo-campaign', task: 'Editorial layout',
    need: 'editorial-layout', zone: 'ig_4_5', brand_profile: 'default_dark' };
  assert.equal((await service.runScout(body)).ok, true);
  warning = true;
  assert.equal((await service.runScout(body)).ok, false);
  warning = false;
  assert.equal((await service.runScout({ ...body, need: 'text-fit' })).ok, false);
  advance(61000);
  assert.equal((await service.runScout(body)).ok, true);
  assert.equal(calls, 2);
});
