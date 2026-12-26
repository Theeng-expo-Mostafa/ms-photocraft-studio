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
export const ENV_LOCAL_FILE = path.join(DATA_DIR, '.env.local');
export const EXTERNAL_MCP_FILE = path.join(DATA_DIR, 'external-mcp-servers.json');
export const PLUGINS_STATE_FILE = path.join(DATA_DIR, 'plugins-state.json');
export const TOOL_LOG_FILE = path.join(DATA_DIR, 'tool-sequences.jsonl');
export const PLUGINS_DIR = path.join(PHOTOCRAFT_ROOT, 'plugins');

export const BRAIN_DIR = path.join(PHOTOCRAFT_ROOT, 'studio-brain');
export const DESIGNER_AGENT_FILE = path.join(BRAIN_DIR, 'DESIGNER_AGENT.md');
export const ACTIONS_DIR = path.join(BRAIN_DIR, 'actions');
export const RECIPES_FILE = path.join(BRAIN_DIR, 'learned_recipes.json');
export const BRAND_PROFILES_FILE = path.join(BRAIN_DIR, 'brand_profiles.json');

export const FONTS_DIR = path.resolve(process.env.CRAFT_FONT_STORE || path.join(PHOTOCRAFT_ROOT, 'fonts'));
export const PROJECTS_DIR = path.join(PHOTOCRAFT_ROOT, 'projects');
export const ASSETS_LIBRARY_DIR = path.join(PHOTOCRAFT_ROOT, 'assets_library');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const MCP_CONFIG_FILE = path.join(PANEL_DIR, 'mcp.servers.json');

export function resolvePythonBinary(): string {
  const envPy = (process.env.PHOTOCRAFT_PYTHON || '').trim();
  if (envPy) return envPy;

  const portableWin = path.join(PHOTOCRAFT_ROOT, 'mobde3', 'runtime', 'python.exe');
  if (process.platform === 'win32' && fs.existsSync(portableWin)) {
    return portableWin;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

export function ensureInsideRoot(inputPath: string, rootDir: string = PHOTOCRAFT_ROOT): string {
  const resolvedRoot = path.resolve(rootDir);
  const candidate = path.isAbsolute(inputPath)
    ? path.resolve(inputPath)
    : path.resolve(resolvedRoot, inputPath);
  const rel = path.relative(resolvedRoot, candidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path must stay inside PHOTOCRAFT_ROOT (${resolvedRoot}): ${candidate}`);
  }
  return candidate;
}

export function isPathInsideRoot(inputPath: string, rootDir: string = PHOTOCRAFT_ROOT): boolean {
  try {
    ensureInsideRoot(inputPath, rootDir);
    return true;
  } catch {
    return false;
  }
}

export function isSensitivePath(inputPath: string): boolean {
  const normalized = inputPath.replace(/\\/g, '/').toLowerCase();
  const base = path.posix.basename(normalized);
  if (
    base === '.env' ||
    base === '.env.local' ||
    base.startsWith('.env.') ||
    base === 'control.token' ||
    base.endsWith('.token') ||
    base.endsWith('.pem') ||
    base.endsWith('.key') ||
    (base.includes('higgsfield') && base.endsWith('.json')) ||
    normalized.includes('/.ssh/') ||
    normalized.includes('/.aws/') ||
    normalized.includes('/.gnupg/')
  ) {
    return true;
  }
  return false;
}

export function sanitizeSlug(slug: string): string {
  const clean = slug.trim();
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,79}$/.test(clean)) {
    throw new Error('Slug must match ^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,79}$');
  }
  return clean;
}
