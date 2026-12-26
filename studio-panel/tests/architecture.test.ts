import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { ResearchScoutService } from '../server/researchScout.js';
import type {
  ClockPort,
  PreflightReader,
  SearchPort,
  WatchlistReader,
} from '../server/researchScout.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_DIR = path.resolve(__dirname, '../server');

function parseImports(filePath: string): string[] {
  const src = fs.readFileSync(filePath, 'utf8');
  const matches = [...src.matchAll(/(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g)];
  return matches.map((m) => m[1]);
}

describe('TypeScript Clean Architecture boundaries & DAG', () => {
  it('researchPolicy.ts has zero I/O, framework, or outer-adapter imports', () => {
    const policyFile = path.join(SERVER_DIR, 'researchPolicy.ts');
    const imports = parseImports(policyFile);
    assert.deepEqual(imports, [], `researchPolicy.ts must have zero imports, found: ${imports.join(', ')}`);
  });

  it('researchScout.ts depends only on researchPolicy and node:crypto (no Express/SDK/fs/fetch)', () => {
    const scoutFile = path.join(SERVER_DIR, 'researchScout.ts');
    const imports = parseImports(scoutFile);
    for (const dep of parseImports(path.join(SERVER_DIR, 'reviewPolicy.ts'))) {
      assert.ok(['./researchPolicy.js', './researchScout.js'].includes(dep), dep);
    }
    for (const imp of imports) {
      assert.ok(
        imp === './researchPolicy.js' || imp === 'node:crypto',
        `Forbidden outward import in researchScout.ts: ${imp}`,
      );
    }
  });

  it('studio-panel/server import graph is an acyclic DAG with no cycles', () => {
    const files = fs.readdirSync(SERVER_DIR).filter((f) => f.endsWith('.ts'));
    const graph = new Map<string, string[]>();

    for (const file of files) {
      const modName = file.replace(/\.ts$/, '');
      const imps = parseImports(path.join(SERVER_DIR, file))
        .filter((spec) => spec.startsWith('./'))
        .map((spec) => spec.replace(/^\.\//, '').replace(/\.(js|ts)$/, ''));
      graph.set(modName, imps);
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();

    const dfs = (node: string, trail: string[]) => {
      if (visited.has(node)) return;
      if (visiting.has(node)) {
        assert.fail(`Import cycle detected in studio-panel/server: ${[...trail, node].join(' -> ')}`);
      }
      visiting.add(node);
      for (const dep of graph.get(node) ?? []) {
        if (graph.has(dep)) dfs(dep, [...trail, node]);
      }
      visiting.delete(node);
      visited.add(node);
    };

    for (const mod of graph.keys()) {
      dfs(mod, []);
    }
  });

  it('ResearchScoutService executes cleanly with pure in-memory fake ports (zero network/disk)', async () => {
    let mono = 1000;
    const fakeClock: ClockPort = {
      monotonicMs: () => mono,
      wallMs: () => 1_700_000_000_000,
    };
    const fakePreflight: PreflightReader = {
      projectExists: async () => true,
      getPreflight: async (project_slug, task) => ({
        ok: true,
        project_slug,
        task,
        captured_at_ms: 1_700_000_000_000,
        project_exists: true,
        capabilities_complete: true,
        memory_warning: false,
        recipes: [],
        actions: [],
        tools: ['get_state'],
        project_notes: '',
        memory_titles: [],
        memory_tags: [],
      }),
      getBrandProfile: async (key) => ({
        key,
        canvas_background: '#0F172A',
        secondary_text: '#CBD5E1',
        accent: '#38BDF8',
      }),
    };
    const queries: string[] = [];
    const fakeSearch: SearchPort = {
      search: async (q) => {
        queries.push(q);
        if (q.startsWith('site:pinterest.com')) {
          return { ok: true, hits: [] };
        }
        return {
          ok: true,
          hits: [
            {
              link: 'https://www.behance.net/gallery/12345/editorial-poster',
              title: 'Bold Editorial Grid',
              snippet: 'High contrast focal split with generous upper breathing room',
            },
          ],
        };
      },
    };
    const fakeWatchlist: WatchlistReader = {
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

    const svc = new ResearchScoutService({
      preflightReader: fakePreflight,
      searchPort: fakeSearch,
      watchlistReader: fakeWatchlist,
      clock: fakeClock,
    });

    const res = await svc.runScout({
      request_id: 'arch-fake-1',
      project_slug: 'demo-campaign',
      task: 'Need fresh editorial layout inspiration',
      need: 'editorial-layout',
      brand_profile: 'dark_emerald_neon',
      zone: 'ig_4_5',
    });

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.stage, 'behance');
      assert.equal(queries.length, 2);
      assert.ok(queries[0].startsWith('site:pinterest.com '));
      assert.ok(queries[1].startsWith('site:behance.net '));
    }
  });
});
