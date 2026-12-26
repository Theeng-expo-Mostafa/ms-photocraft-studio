import fs from 'node:fs';
import path from 'node:path';
import {
  ACTIONS_DIR,
  BRAND_PROFILES_FILE,
  FONTS_DIR,
  PROJECTS_DIR,
  RECIPES_FILE,
  ensureInsideRoot,
  sanitizeSlug,
} from './paths.js';

export interface RecipeSummary {
  name: string;
  description: string;
  notes: string;
  defaults: Record<string, unknown>;
  stepsCount: number;
  steps: Array<Record<string, unknown>>;
  updatedAt?: string;
  project?: string;
}

export interface BrandProfileSummary {
  key: string;
  label: string;
  mode: string;
  canvasBackground: string;
  primaryText: string;
  secondaryText: string;
  accent: string;
  arabicFont: string;
  defaultSafeZone: string;
  palette603010: {
    primary_60: string;
    secondary_30: string;
    accent_10: string;
    mode?: string;
  };
}

export interface ActionFileSummary {
  file: string;
  bytes: number;
  suggestedSetName: string;
  relativePath: string;
}

export interface FontFileSummary {
  file: string;
  family: string;
  style: string;
  folder: string;
  url: string;
  bytes: number;
}

export interface ProjectSummary {
  slug: string;
  hasDesignMd: boolean;
  updatedAt: string;
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

export function listRecipes(projectSlug?: string): RecipeSummary[] {
  const db = readJsonFile<{ recipes?: Record<string, Record<string, unknown>> }>(RECIPES_FILE, {});
  const map = db.recipes || {};
  const results: RecipeSummary[] = [];
  for (const [name, rec] of Object.entries(map)) {
    const scopeProject = typeof rec.project === 'string' && rec.project.trim() ? rec.project.trim() : undefined;
    const isScoped = name.startsWith('scout_') || Boolean(scopeProject);
    if (isScoped) {
      // Keep project-scoped scout_<id> recipes strictly isolated to their owning project.
      if (!projectSlug || !scopeProject || scopeProject !== projectSlug) {
        continue;
      }
    }
    const steps = Array.isArray(rec.steps) ? (rec.steps as Array<Record<string, unknown>>) : [];
    results.push({
      name,
      description: String(rec.description || ''),
      notes: String(rec.notes || ''),
      defaults: (rec.defaults as Record<string, unknown>) || {},
      stepsCount: steps.length,
      steps,
      updatedAt: rec.updated_at ? String(rec.updated_at) : undefined,
      ...(scopeProject ? { project: scopeProject } : {}),
    });
  }
  return results;
}

export function listBrandProfiles(): BrandProfileSummary[] {
  const db = readJsonFile<{ profiles?: Record<string, Record<string, unknown>> }>(BRAND_PROFILES_FILE, {});
  const map = db.profiles || {};
  return Object.entries(map).map(([key, prof]) => {
    const pal = (prof.palette_60_30_10 as Record<string, string>) || {};
    const bg = String(prof.canvas_background || '#0f172a');
    const secondary = String(prof.secondary_text || '#cbd5e1');
    const accent = String(prof.accent || '#38bdf8');
    return {
      key,
      label: String(prof.label || key),
      mode: String(pal.mode || 'Dark'),
      canvasBackground: bg,
      primaryText: String(prof.primary_text || '#ffffff'),
      secondaryText: secondary,
      accent,
      arabicFont: String(prof.arabic_font || 'IBM Plex Sans Arabic'),
      defaultSafeZone: String(prof.default_safe_zone || 'ig_3_4'),
      palette603010: {
        primary_60: pal.primary_60 || bg,
        secondary_30: pal.secondary_30 || secondary,
        accent_10: pal.accent_10 || accent,
        mode: pal.mode,
      },
    };
  });
}

export function listActionFiles(): ActionFileSummary[] {
  if (!fs.existsSync(ACTIONS_DIR)) return [];
  return fs
    .readdirSync(ACTIONS_DIR)
    .filter((f) => f.toLowerCase().endsWith('.atn'))
    .sort()
    .map((file) => {
      const full = path.join(ACTIONS_DIR, file);
      const st = fs.statSync(full);
      // Frequency-Separation.atn expects set_name="FS" in PhotoCraft 0.24.6.
      const suggestedSetName =
        file.toLowerCase() === 'frequency-separation.atn' ? 'FS' : path.basename(file, path.extname(file));
      return {
        file,
        bytes: st.size,
        suggestedSetName,
        relativePath: `studio-brain/actions/${file}`,
      };
    });
}

function parseFontDisplayName(fileName: string): { family: string; style: string } {
  const stem = path.basename(fileName, path.extname(fileName));
  const lastDash = stem.lastIndexOf('-');
  const rawFam = lastDash > 0 ? stem.slice(0, lastDash) : stem;
  const rawStyle = lastDash > 0 ? stem.slice(lastDash + 1) : 'Regular';
  const family = rawFam
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/IBMPlex/g, 'IBM Plex')
    .replace(/IBM\s+Plex/g, 'IBM Plex')
    .replace(/\s+/g, ' ')
    .trim();
  const style = rawStyle.replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return { family, style };
}

export function listLocalFonts(): FontFileSummary[] {
  const results: FontFileSummary[] = [];
  if (!fs.existsSync(FONTS_DIR)) return results;

  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(ttf|otf|ttc)$/i.test(entry.name)) {
        const rel = path.relative(FONTS_DIR, full).split(path.sep).join('/');
        const folder = path.dirname(rel) === '.' ? 'fonts' : `fonts/${path.dirname(rel)}`;
        const { family, style } = parseFontDisplayName(entry.name);
        results.push({
          file: entry.name,
          family,
          style,
          folder,
          url: `/fonts/${rel}`,
          bytes: fs.statSync(full).size,
        });
      }
    }
  };
  walk(FONTS_DIR);
  return results.sort((a, b) => a.family.localeCompare(b.family) || a.style.localeCompare(b.style));
}

export function listProjects(): ProjectSummary[] {
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  const items: ProjectSummary[] = [];
  for (const entry of fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const pDir = path.join(PROJECTS_DIR, entry.name);
    const designPath = path.join(pDir, 'DESIGN.md');
    const st = fs.statSync(pDir);
    items.push({
      slug: entry.name,
      hasDesignMd: fs.existsSync(designPath),
      updatedAt: st.mtime.toISOString(),
    });
  }
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function readProjectDesignMd(slug: string): { slug: string; content: string; exists: boolean } {
  const safe = sanitizeSlug(slug);
  const designPath = ensureInsideRoot(path.join(PROJECTS_DIR, safe, 'DESIGN.md'));
  if (!fs.existsSync(designPath)) {
    return { slug: safe, content: '', exists: false };
  }
  return { slug: safe, content: fs.readFileSync(designPath, 'utf-8'), exists: true };
}

export function writeProjectDesignMd(slug: string, content: string): { slug: string; path: string } {
  const safe = sanitizeSlug(slug);
  const projDir = ensureInsideRoot(path.join(PROJECTS_DIR, safe));
  fs.mkdirSync(projDir, { recursive: true });
  const designPath = path.join(projDir, 'DESIGN.md');
  fs.writeFileSync(designPath, content, 'utf-8');
  return { slug: safe, path: designPath };
}

export function readProjectChatHistory(slug: string): { slug: string; messages: unknown[]; exists: boolean } {
  const safe = sanitizeSlug(slug);
  const chatPath = ensureInsideRoot(path.join(PROJECTS_DIR, safe, 'chat_history.json'));
  if (!fs.existsSync(chatPath)) {
    return { slug: safe, messages: [], exists: false };
  }
  const parsed = readJsonFile<{ messages?: unknown[] } | unknown[]>(chatPath, []);
  const messages = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.messages) ? parsed.messages : []);
  return { slug: safe, messages, exists: true };
}

export function writeProjectChatHistory(slug: string, messages: unknown[]): { slug: string; path: string; count: number } {
  const safe = sanitizeSlug(slug);
  const projDir = ensureInsideRoot(path.join(PROJECTS_DIR, safe));
  fs.mkdirSync(projDir, { recursive: true });
  const chatPath = path.join(projDir, 'chat_history.json');
  const payload = {
    schema_version: 1,
    slug: safe,
    updated_at: new Date().toISOString(),
    messages,
  };
  fs.writeFileSync(chatPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
  return { slug: safe, path: chatPath, count: messages.length };
}
