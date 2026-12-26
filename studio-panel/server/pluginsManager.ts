import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, PLUGINS_DIR, PLUGINS_STATE_FILE } from './paths.js';

export interface LocalPluginInfo {
  id: string;
  name: string;
  description: string;
  version: string;
  path: string;
  hasManifest: boolean;
  enabled: boolean;
}

interface PluginsStateFile {
  schema_version: number;
  disabled: string[];
}

function readPluginsState(): Set<string> {
  try {
    if (!fs.existsSync(PLUGINS_STATE_FILE)) return new Set();
    const parsed = JSON.parse(fs.readFileSync(PLUGINS_STATE_FILE, 'utf-8')) as Partial<PluginsStateFile>;
    return new Set(Array.isArray(parsed.disabled) ? parsed.disabled.map(String) : []);
  } catch {
    return new Set();
  }
}

function writePluginsState(disabled: Set<string>): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const payload: PluginsStateFile = {
    schema_version: 1,
    disabled: Array.from(disabled).sort(),
  };
  fs.writeFileSync(PLUGINS_STATE_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
}

export function listLocalPlugins(): LocalPluginInfo[] {
  if (!fs.existsSync(PLUGINS_DIR)) return [];
  const disabled = readPluginsState();
  const plugins: LocalPluginInfo[] = [];

  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const pluginPath = path.join(PLUGINS_DIR, entry.name);
    const manifestCandidates = [
      path.join(pluginPath, '.claude-plugin', 'plugin.json'),
      path.join(pluginPath, 'plugin.json'),
    ];
    let manifest: Record<string, unknown> | null = null;
    for (const candidate of manifestCandidates) {
      if (fs.existsSync(candidate)) {
        try {
          manifest = JSON.parse(fs.readFileSync(candidate, 'utf-8')) as Record<string, unknown>;
          break;
        } catch {
          manifest = null;
        }
      }
    }

    const id = entry.name;
    plugins.push({
      id,
      name: String(manifest?.name || id),
      description: String(manifest?.description || ''),
      version: String(manifest?.version || '0.1.0'),
      path: pluginPath,
      hasManifest: manifest !== null,
      enabled: !disabled.has(id),
    });
  }

  return plugins.sort((a, b) => a.id.localeCompare(b.id));
}

export function toggleLocalPlugin(id: string, enabled: boolean): LocalPluginInfo[] {
  const cleanId = id.trim();
  if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(cleanId)) {
    throw new Error('Invalid plugin id');
  }
  const disabled = readPluginsState();
  if (enabled) {
    disabled.delete(cleanId);
  } else {
    disabled.add(cleanId);
  }
  writePluginsState(disabled);
  return listLocalPlugins();
}

export function getEnabledSdkPlugins(): Array<{ type: 'local'; path: string }> {
  return listLocalPlugins()
    .filter((p) => p.enabled)
    .map((p) => ({ type: 'local' as const, path: p.path }));
}
