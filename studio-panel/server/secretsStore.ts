import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ENV_LOCAL_FILE } from './paths.js';

export const ALLOWED_SECRET_KEYS = [
  'CLAUDE_AGENT_PROFILE',
  'CLAUDE_LOCAL_GO_MODEL',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'CLAUDE_CODE_EXECUTABLE',
  'DECISION_MODEL',
  'OPENROUTER_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'OPENAI_API_KEY',
  'PEXELS_API_KEY',
  'PIXABAY_API_KEY',
  'JEV_API_KEY',
  'JEV_BASE_URL',
] as const;

export type AllowedSecretKey = (typeof ALLOWED_SECRET_KEYS)[number];

const NON_SECRET_KEYS = new Set<string>([
  'CLAUDE_AGENT_PROFILE',
  'CLAUDE_LOCAL_GO_MODEL',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'CLAUDE_CODE_EXECUTABLE',
  'DECISION_MODEL',
  'JEV_BASE_URL',
]);

const ALLOWED_KEY_SET = new Set<string>(ALLOWED_SECRET_KEYS);

export function maskSecretValue(key: string, value: string | undefined): string {
  const v = (value ?? '').trim();
  if (!v) return '';
  if (NON_SECRET_KEYS.has(key)) return v;
  if (v.length <= 6) return '****';
  return `${v.slice(0, 3)}****${v.slice(-3)}`;
}

/**
 * Parse a simple KEY=VALUE .env file without shell expansion.
 */
export function parseEnvFile(filePath: string = ENV_LOCAL_FILE): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, 'utf-8');
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (/^[A-Z0-9_]+$/.test(key)) {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Read a single setting from PhotoCraftData/.env.local first, then process.env.
 */
export function getSecretValue(key: string, filePath: string = ENV_LOCAL_FILE): string {
  const fileMap = parseEnvFile(filePath);
  if (Object.prototype.hasOwnProperty.call(fileMap, key)) {
    return fileMap[key];
  }
  return process.env[key] ?? '';
}

/**
 * Load PhotoCraftData/.env.local into memory (does NOT overwrite explicit non-empty process.env vars
 * except for ANTHROPIC_API_KEY which is handled per Claude Agent SDK profile).
 */
export function loadEnvLocal(filePath: string = ENV_LOCAL_FILE): Record<string, string> {
  return parseEnvFile(filePath);
}

/**
 * Atomically persist allowlisted secrets ONLY to PhotoCraftData/.env.local.
 * Rejects newlines to prevent .env injection. Never logs secret values.
 */
export function writeSecretsToEnvLocal(
  updates: Record<string, string | undefined>,
  filePath: string = ENV_LOCAL_FILE,
): { updated: string[]; filePath: string } {
  const targetDir = path.dirname(filePath || DATA_DIR);
  fs.mkdirSync(targetDir, { recursive: true });

  const current = parseEnvFile(filePath);
  const updated: string[] = [];

  for (const [rawKey, rawVal] of Object.entries(updates)) {
    const key = rawKey.trim();
    if (!ALLOWED_KEY_SET.has(key)) continue;
    if (rawVal === undefined) continue;
    if (typeof rawVal !== 'string') {
      throw new Error(`Invalid value type for ${key}`);
    }
    if (rawVal.includes('\n') || rawVal.includes('\r')) {
      throw new Error(`Value for ${key} must not contain newline characters`);
    }
    const clean = rawVal.trim();
    if (clean === '') {
      delete current[key];
    } else {
      current[key] = clean;
    }
    updated.push(key);
  }

  const lines = [
    '# Managed by ms-photocraft-studio backend (/api/settings/secrets).',
    '# NEVER commit this file or copy secrets into logs/prompts.',
  ];
  const sortedKeys = Object.keys(current).sort();
  for (const k of sortedKeys) {
    const val = current[k];
    const escaped = /[\s#"']/.test(val) ? `"${val.replace(/"/g, '\\"')}"` : val;
    lines.push(`${k}=${escaped}`);
  }

  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${lines.join('\n')}\n`, { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Best-effort permission hardening on POSIX.
    }
  }

  return { updated, filePath };
}

export interface MaskedSecretStatus {
  set: boolean;
  masked: string;
  source: 'env.local' | 'process.env' | 'none';
  secret: boolean;
}

export function getMaskedSecretsSnapshot(filePath: string = ENV_LOCAL_FILE): {
  file: string;
  exists: boolean;
  keys: Record<string, MaskedSecretStatus>;
} {
  const fileMap = parseEnvFile(filePath);
  const keys: Record<string, MaskedSecretStatus> = {};

  for (const key of ALLOWED_SECRET_KEYS) {
    const inFile = Boolean(fileMap[key]?.trim());
    const inEnv = Boolean(process.env[key]?.trim());
    const val = inFile ? fileMap[key] : inEnv ? process.env[key] || '' : '';
    const source: MaskedSecretStatus['source'] = inFile ? 'env.local' : inEnv ? 'process.env' : 'none';
    keys[key] = {
      set: Boolean(val.trim()),
      masked: maskSecretValue(key, val),
      source,
      secret: !NON_SECRET_KEYS.has(key),
    };
  }

  return {
    file: 'PhotoCraftData/.env.local',
    exists: fs.existsSync(filePath),
    keys,
  };
}

export function isLoopbackAddress(remoteAddr: string | undefined): boolean {
  if (!remoteAddr) return false;
  const addr = remoteAddr.trim().toLowerCase();
  return (
    addr === '127.0.0.1' ||
    addr === '::1' ||
    addr === '::ffff:127.0.0.1' ||
    addr === 'localhost'
  );
}
