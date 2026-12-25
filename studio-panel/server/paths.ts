import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Works from both studio-panel/server/ (tsx dev) and studio-panel/dist/server/ (compiled).
export const PANEL_DIR = path.resolve(
  fs.existsSync(path.resolve(__dirname, '../package.json'))
    ? path.resolve(__dirname, '..')
    : path.resolve(__dirname, '../..'),
);

export const PHOTOCRAFT_ROOT = path.resolve(
  process.env.PHOTOCRAFT_ROOT || path.resolve(PANEL_DIR, '..'),
);

export const DATA_DIR = path.join(PHOTOCRAFT_ROOT, 'PhotoCraftData');
export const BRAIN_DIR = path.join(PHOTOCRAFT_ROOT, 'studio-brain');
export const ACTIONS_DIR = path.join(BRAIN_DIR, 'actions');
export const RECIPES_FILE = path.join(BRAIN_DIR, 'learned_recipes.json');
export const BRAND_PROFILES_FILE = path.join(BRAIN_DIR, 'brand_profiles.json');
export const FONTS_DIR = path.resolve(process.env.CRAFT_FONT_STORE || path.join(PHOTOCRAFT_ROOT, 'fonts'));
export const PROJECTS_DIR = path.join(PHOTOCRAFT_ROOT, 'projects');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const MCP_CONFIG_FILE = path.join(PANEL_DIR, 'mcp.servers.json');
export const CLIENT_DIST_DIR = path.join(PANEL_DIR, 'dist', 'client');

export function resolveWebRoot(): string | null {
  const base = path.resolve(process.env.PHOTOCRAFT_WEB_DIR || path.join(PHOTOCRAFT_ROOT, '.local-web'));
  if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) {
    return null;
  }
  if (fs.existsSync(path.join(base, 'index.html'))) {
    return base;
  }
  const children = fs.readdirSync(base).sort();
  for (const name of children) {
    const child = path.join(base, name);
    try {
      if (fs.statSync(child).isDirectory() && fs.existsSync(path.join(child, 'index.html'))) {
        return child;
      }
    } catch {
      // Ignore unreadable entries.
    }
  }
  return base;
}

export function resolvePythonBinary(): string {
  const envPy = (process.env.PHOTOCRAFT_PYTHON || '').trim();
  if (envPy) return envPy;

  const portableWin = path.join(PHOTOCRAFT_ROOT, 'mobde3', 'runtime', 'python.exe');
  if (process.platform === 'win32' && fs.existsSync(portableWin)) {
    return portableWin;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

export function ensureInsideRoot(inputPath: string): string {
  const candidate = path.isAbsolute(inputPath)
    ? path.resolve(inputPath)
    : path.resolve(PHOTOCRAFT_ROOT, inputPath);
  const rel = path.relative(PHOTOCRAFT_ROOT, candidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path must stay inside PHOTOCRAFT_ROOT (${PHOTOCRAFT_ROOT}): ${candidate}`);
  }
  return candidate;
}

export function sanitizeSlug(slug: string): string {
  const clean = slug.trim();
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,79}$/.test(clean)) {
    throw new Error('Slug must match ^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,79}$');
  }
  return clean;
}
