import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { McpServerConfig as SdkMcpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import {
  DATA_DIR,
  EXTERNAL_MCP_FILE,
  MCP_CONFIG_FILE,
  PANEL_DIR,
  PHOTOCRAFT_ROOT,
  resolvePythonBinary,
} from './paths.js';

export type McpTransportKind = 'stdio' | 'http';

export interface McpServerConfig {
  id: string;
  label?: string;
  transport: McpTransportKind;
  enabled: boolean;
  command?: string;
  args?: string[];
  url?: string;
  headers?: Record<string, string>;
  env?: Record<string, string>;
  builtIn?: boolean;
}

interface McpConfigFile {
  schema_version?: number;
  servers?: Array<Partial<McpServerConfig> & { id: string }>;
}

export interface ConnectedMcpTool {
  serverId: string;
  name: string;
  qualifiedName: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpServerStatus {
  id: string;
  label: string;
  transport: McpTransportKind;
  command: string;
  args: string[];
  url: string;
  enabled: boolean;
  connected: boolean;
  toolCount: number;
  builtIn: boolean;
  error?: string;
}

interface ServerEntry {
  config: McpServerConfig;
  client: Client | null;
  transport: StdioClientTransport | StreamableHTTPClientTransport | null;
  tools: ConnectedMcpTool[];
  error?: string;
}

function interpolateEnv(value: string): string {
  return value.replace(/\$\{([A-Za-z0-9_]+)(?::-([^}]*))?\}/g, (_m, key: string, def = '') => {
    return process.env[key] ?? def;
  });
}

function buildSafeEnv(extra?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') out[k] = v;
  }
  out.PHOTOCRAFT_ROOT = PHOTOCRAFT_ROOT;
  out.PHOTOCRAFT_MODE = process.env.PHOTOCRAFT_MODE || 'auto';
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      out[k] = interpolateEnv(v);
    }
  }
  return out;
}

export function sanitizeServerId(raw: string): string {
  const clean = raw.trim();
  if (!/^[a-zA-Z0-9_-]{1,60}$/.test(clean)) {
    throw new Error('MCP server id must match ^[a-zA-Z0-9_-]{1,60}$');
  }
  return clean;
}

export function validateHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid MCP HTTP URL: ${trimmed}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported MCP URL protocol '${parsed.protocol}'. Use http:// or https://`);
  }
  return parsed.toString();
}

function normalizeConfig(raw: Partial<McpServerConfig> & { id: string }, builtIn = false): McpServerConfig {
  const transport: McpTransportKind = raw.transport === 'http' || (!raw.command && Boolean(raw.url)) ? 'http' : 'stdio';
  return {
    id: sanitizeServerId(raw.id),
    label: (raw.label || raw.id).trim(),
    transport,
    enabled: raw.enabled !== false,
    command: transport === 'stdio' ? String(raw.command || '').trim() : '',
    args: transport === 'stdio' && Array.isArray(raw.args) ? raw.args.map(String) : [],
    url: transport === 'http' ? String(raw.url || '').trim() : '',
    headers: raw.headers && typeof raw.headers === 'object' ? raw.headers : undefined,
    env: raw.env && typeof raw.env === 'object' ? raw.env : undefined,
    builtIn,
  };
}

function readExternalServersFile(): McpServerConfig[] {
  if (!fs.existsSync(EXTERNAL_MCP_FILE)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(EXTERNAL_MCP_FILE, 'utf-8')) as McpConfigFile;
    const list = Array.isArray(parsed.servers) ? parsed.servers : [];
    return list
      .filter((s) => s && typeof s.id === 'string' && s.id.trim().length > 0 && s.id !== 'photocraft')
      .map((s) => normalizeConfig(s, false));
  } catch (err) {
    console.error('[studio-panel] Failed to read external-mcp-servers.json:', err);
    return [];
  }
}

function writeExternalServersFile(servers: McpServerConfig[]): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const persisted = servers
    .filter((s) => !s.builtIn && s.id !== 'photocraft')
    .map((s) => ({
      id: s.id,
      label: s.label || s.id,
      transport: s.transport,
      enabled: s.enabled,
      ...(s.transport === 'http'
        ? { url: s.url, ...(s.headers ? { headers: s.headers } : {}) }
        : { command: s.command, args: s.args || [], ...(s.env ? { env: s.env } : {}) }),
    }));
  const payload = {
    schema_version: 1,
    updated_at: new Date().toISOString(),
    servers: persisted,
  };
  const tmpPath = `${EXTERNAL_MCP_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
  fs.renameSync(tmpPath, EXTERNAL_MCP_FILE);
}

export function resolveStdioCommandAndArgs(cfg: McpServerConfig): { command: string; args: string[]; env: Record<string, string> } {
  const command = cfg.command === 'auto-python' ? resolvePythonBinary() : interpolateEnv(cfg.command || '');
  const args = (cfg.args || []).map((a) => {
    const interpolated = interpolateEnv(a);
    if (interpolated.startsWith('./') || interpolated.startsWith('../')) {
      return path.resolve(PANEL_DIR, interpolated);
    }
    return interpolated;
  });
  return { command, args, env: buildSafeEnv(cfg.env) };
}

export class McpManager {
  private entries = new Map<string, ServerEntry>();
  private initialized = false;

  async loadAndConnect(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    let coreConfigs: McpServerConfig[] = [];
    if (fs.existsSync(MCP_CONFIG_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(MCP_CONFIG_FILE, 'utf-8')) as McpConfigFile;
        const rawList = Array.isArray(parsed.servers) ? parsed.servers : [];
        coreConfigs = rawList.map((s) => normalizeConfig(s, s.id === 'photocraft'));
      } catch (err) {
        console.error('[studio-panel] Failed to parse mcp.servers.json:', err);
      }
    }

    if (!coreConfigs.some((c) => c.id === 'photocraft')) {
      coreConfigs.unshift({
        id: 'photocraft',
        label: 'PhotoCraft Studio MCP',
        transport: 'stdio',
        enabled: true,
        command: 'auto-python',
        args: ['../mcp/server.py'],
        builtIn: true,
      });
    }

    const externalConfigs = readExternalServersFile();
    for (const cfg of [...coreConfigs, ...externalConfigs]) {
      await this.connectServer(cfg);
    }
  }

  private async connectServer(cfg: McpServerConfig): Promise<void> {
    const prev = this.entries.get(cfg.id);
    if (prev?.client) {
      await prev.client.close().catch(() => {});
    }

    const entry: ServerEntry = { config: cfg, client: null, transport: null, tools: [] };
    this.entries.set(cfg.id, entry);

    if (!cfg.enabled) {
      entry.error = 'disabled';
      return;
    }

    try {
      const client = new Client(
        { name: 'ms-photocraft-studio-backend', version: '2.0.0' },
        { capabilities: {} },
      );

      let transport: StdioClientTransport | StreamableHTTPClientTransport;
      if (cfg.transport === 'http') {
        const url = validateHttpUrl(cfg.url || '');
        transport = new StreamableHTTPClientTransport(new URL(url), {
          requestInit: cfg.headers ? { headers: cfg.headers } : undefined,
        });
      } else {
        const resolved = resolveStdioCommandAndArgs(cfg);
        if (!resolved.command) {
          throw new Error('stdio MCP command is empty');
        }
        const stdio = new StdioClientTransport({
          command: resolved.command,
          args: resolved.args,
          env: resolved.env,
          cwd: PHOTOCRAFT_ROOT,
          stderr: 'pipe',
        });
        if (stdio.stderr) {
          stdio.stderr.on('data', (chunk: Buffer) => {
            const line = chunk.toString('utf-8').trim();
            if (line) console.error(`[mcp:${cfg.id}] ${line}`);
          });
        }
        transport = stdio;
      }

      await client.connect(transport);
      const list = await client.listTools();
      entry.client = client;
      entry.transport = transport;
      entry.tools = (list.tools || []).map((t) => ({
        serverId: cfg.id,
        name: t.name,
        qualifiedName: `${cfg.id}:${t.name}`,
        description: t.description || '',
        inputSchema: (t.inputSchema as Record<string, unknown>) || { type: 'object', properties: {} },
      }));
      entry.error = undefined;
      console.log(`[studio-panel] Connected MCP '${cfg.id}' (${cfg.transport}, ${entry.tools.length} tools)`);
    } catch (err) {
      entry.error = err instanceof Error ? err.message : String(err);
      console.error(`[studio-panel] Failed to connect MCP '${cfg.id}':`, entry.error);
    }
  }

  private persistExternalEntries(): void {
    const externals = Array.from(this.entries.values())
      .map((e) => e.config)
      .filter((c) => !c.builtIn && c.id !== 'photocraft');
    writeExternalServersFile(externals);
  }

  async upsertServer(input: {
    id: string;
    label?: string;
    transport?: McpTransportKind;
    command?: string;
    args?: string[];
    url?: string;
    headers?: Record<string, string>;
    env?: Record<string, string>;
    enabled?: boolean;
  }): Promise<McpServerStatus> {
    const cleanId = sanitizeServerId(input.id);
    const existing = this.entries.get(cleanId)?.config;

    // Partial toggle support: Rust sends { id, enabled } when toggling checkboxes.
    const isToggleOnly =
      input.enabled !== undefined &&
      input.command === undefined &&
      input.url === undefined &&
      input.transport === undefined;

    if (isToggleOnly) {
      if (!existing) {
        throw new Error(`MCP server '${cleanId}' not found`);
      }
      const updated: McpServerConfig = { ...existing, enabled: Boolean(input.enabled) };
      await this.connectServer(updated);
      if (!updated.builtIn) {
        this.persistExternalEntries();
      }
      return this.getStatuses().find((s) => s.id === cleanId)!;
    }

    if (cleanId === 'photocraft') {
      throw new Error('Built-in photocraft MCP server can only be toggled, not overwritten');
    }

    const transport: McpTransportKind =
      input.transport || (input.url ? 'http' : existing?.transport || 'stdio');

    if (transport === 'http') {
      validateHttpUrl(input.url || existing?.url || '');
    } else if (!(input.command || existing?.command || '').trim()) {
      throw new Error('stdio MCP server requires a non-empty command');
    }

    const normalized = normalizeConfig(
      {
        id: cleanId,
        label: input.label ?? existing?.label ?? cleanId,
        transport,
        enabled: input.enabled ?? existing?.enabled ?? true,
        command: transport === 'stdio' ? (input.command ?? existing?.command ?? '') : '',
        args: transport === 'stdio' ? (input.args ?? existing?.args ?? []) : [],
        url: transport === 'http' ? (input.url ?? existing?.url ?? '') : '',
        headers: input.headers ?? existing?.headers,
        env: input.env ?? existing?.env,
      },
      false,
    );

    await this.connectServer(normalized);
    this.persistExternalEntries();
    return this.getStatuses().find((s) => s.id === cleanId)!;
  }

  async deleteServer(id: string): Promise<boolean> {
    const cleanId = sanitizeServerId(id);
    if (cleanId === 'photocraft') {
      throw new Error('Cannot delete built-in photocraft MCP server');
    }
    const entry = this.entries.get(cleanId);
    if (!entry) return false;
    if (entry.client) {
      await entry.client.close().catch(() => {});
    }
    this.entries.delete(cleanId);
    this.persistExternalEntries();
    return true;
  }

  getStatuses(): McpServerStatus[] {
    return Array.from(this.entries.values()).map((entry) => ({
      id: entry.config.id,
      label: entry.config.label || entry.config.id,
      transport: entry.config.transport,
      command: entry.config.command || '',
      args: entry.config.args || [],
      url: entry.config.url || '',
      enabled: entry.config.enabled,
      connected: Boolean(entry.client),
      toolCount: entry.tools.length,
      builtIn: Boolean(entry.config.builtIn),
      error: entry.error,
    }));
  }

  listAllTools(): ConnectedMcpTool[] {
    const out: ConnectedMcpTool[] = [];
    for (const entry of this.entries.values()) {
      out.push(...entry.tools);
    }
    return out;
  }

  hasTool(toolName: string, serverId = 'photocraft'): boolean {
    const entry = this.entries.get(serverId);
    if (!entry) return false;
    return entry.tools.some((t) => t.name === toolName);
  }

  /**
   * Build the mcpServers map consumed by @anthropic-ai/claude-agent-sdk query().
   * Permanently mounts photocraft (stdio) plus user-enabled external servers (using type: "http" for remote).
   */
  buildSdkMcpServers(): Record<string, SdkMcpServerConfig> {
    const sdkServers: Record<string, SdkMcpServerConfig> = {};

    const py = resolvePythonBinary();
    const defaultPhotocraftScript = path.resolve(PHOTOCRAFT_ROOT, 'mcp', 'server.py');
    const photocraftEntry = this.entries.get('photocraft');

    if (photocraftEntry?.config) {
      const resolved = resolveStdioCommandAndArgs(photocraftEntry.config);
      sdkServers.photocraft = {
        type: 'stdio',
        command: resolved.command || py,
        args: resolved.args.length > 0 ? resolved.args : [defaultPhotocraftScript],
        env: resolved.env,
      };
    } else {
      sdkServers.photocraft = {
        type: 'stdio',
        command: py,
        args: [defaultPhotocraftScript],
        env: buildSafeEnv(),
      };
    }

    for (const entry of this.entries.values()) {
      const cfg = entry.config;
      if (cfg.id === 'photocraft' || !cfg.enabled) continue;
      if (cfg.transport === 'http' && cfg.url) {
        sdkServers[cfg.id] = {
          type: 'http',
          url: cfg.url,
          ...(cfg.headers ? { headers: cfg.headers } : {}),
        };
      } else if (cfg.transport === 'stdio' && cfg.command) {
        const resolved = resolveStdioCommandAndArgs(cfg);
        sdkServers[cfg.id] = {
          type: 'stdio',
          command: resolved.command,
          args: resolved.args,
          env: resolved.env,
        };
      }
    }

    return sdkServers;
  }

  async callTool(
    toolName: string,
    args: Record<string, unknown> = {},
    serverId = 'photocraft',
  ): Promise<{ ok: boolean; isError: boolean; data: unknown; rawText: string }> {
    let targetServer = serverId;
    let targetTool = toolName;
    if (toolName.includes(':') && serverId === 'photocraft') {
      const idx = toolName.indexOf(':');
      targetServer = toolName.slice(0, idx);
      targetTool = toolName.slice(idx + 1);
    }

    const entry = this.entries.get(targetServer);
    if (!entry) {
      throw new Error(`MCP server '${targetServer}' not registered`);
    }
    if (!entry.client) {
      await this.connectServer(entry.config);
      if (!entry.client) {
        throw new Error(`MCP server '${targetServer}' not connected: ${entry.error || 'unknown error'}`);
      }
    }

    const res = await entry.client.callTool({ name: targetTool, arguments: args });
    const content = Array.isArray(res.content) ? res.content : [];
    const textPart = content.find((c: { type?: string; text?: string }) => c.type === 'text') as
      | { text?: string }
      | undefined;
    const rawText = textPart?.text || '';
    let data: unknown = rawText;
    try {
      data = rawText ? JSON.parse(rawText) : res;
    } catch {
      data = { text: rawText };
    }
    const isError = Boolean(res.isError);
    return { ok: !isError, isError, data, rawText };
  }

  async closeAll(): Promise<void> {
    for (const entry of this.entries.values()) {
      if (entry.client) {
        await entry.client.close().catch(() => {});
      }
    }
  }
}
