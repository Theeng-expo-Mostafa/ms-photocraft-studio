import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { MCP_CONFIG_FILE, PANEL_DIR, PHOTOCRAFT_ROOT, resolvePythonBinary } from './paths.js';

export interface McpServerConfig {
  id: string;
  label?: string;
  enabled?: boolean;
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

interface McpConfigFile {
  schema_version?: number;
  servers?: McpServerConfig[];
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
  enabled: boolean;
  connected: boolean;
  toolCount: number;
  error?: string;
}

interface ServerEntry {
  config: McpServerConfig;
  client: Client | null;
  transport: StdioClientTransport | null;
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
  out.PHOTOCRAFT_MODE = process.env.PHOTOCRAFT_MODE || 'headless';
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      out[k] = interpolateEnv(v);
    }
  }
  return out;
}

export class McpManager {
  private entries = new Map<string, ServerEntry>();
  private initialized = false;

  async loadAndConnect(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    let configs: McpServerConfig[] = [];
    if (fs.existsSync(MCP_CONFIG_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(MCP_CONFIG_FILE, 'utf-8')) as McpConfigFile;
        configs = Array.isArray(parsed.servers) ? parsed.servers : [];
      } catch (err) {
        console.error('[studio-panel] Failed to parse mcp.servers.json:', err);
      }
    }

    if (configs.length === 0) {
      configs = [
        {
          id: 'photocraft',
          label: 'PhotoCraft Studio MCP',
          enabled: true,
          command: 'auto-python',
          args: ['../mcp/server.py'],
        },
      ];
    }

    for (const cfg of configs) {
      await this.connectServer(cfg);
    }
  }

  private async connectServer(cfg: McpServerConfig): Promise<void> {
    const entry: ServerEntry = { config: cfg, client: null, transport: null, tools: [] };
    this.entries.set(cfg.id, entry);

    if (cfg.enabled === false) {
      entry.error = 'disabled';
      return;
    }

    const command = cfg.command === 'auto-python' ? resolvePythonBinary() : interpolateEnv(cfg.command);
    const args = (cfg.args || []).map((a) => {
      const interpolated = interpolateEnv(a);
      if (interpolated.startsWith('./') || interpolated.startsWith('../')) {
        return path.resolve(PANEL_DIR, interpolated);
      }
      return interpolated;
    });

    try {
      const transport = new StdioClientTransport({
        command,
        args,
        env: buildSafeEnv(cfg.env),
        cwd: PHOTOCRAFT_ROOT,
        stderr: 'pipe',
      });
      if (transport.stderr) {
        transport.stderr.on('data', (chunk: Buffer) => {
          const line = chunk.toString('utf-8').trim();
          if (line) console.error(`[mcp:${cfg.id}] ${line}`);
        });
      }

      const client = new Client(
        { name: 'ms-photocraft-studio-panel', version: '1.0.0' },
        { capabilities: {} },
      );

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
      console.log(`[studio-panel] Connected MCP '${cfg.id}' (${entry.tools.length} tools)`);
    } catch (err) {
      entry.error = err instanceof Error ? err.message : String(err);
      console.error(`[studio-panel] Failed to connect MCP '${cfg.id}':`, entry.error);
    }
  }

  async addServer(cfg: McpServerConfig): Promise<McpServerStatus> {
    const cleanId = cfg.id.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanId) throw new Error('Server id is required');
    const normalized: McpServerConfig = { ...cfg, id: cleanId, enabled: cfg.enabled !== false };

    let existing: McpConfigFile = { schema_version: 1, servers: [] };
    if (fs.existsSync(MCP_CONFIG_FILE)) {
      try {
        existing = JSON.parse(fs.readFileSync(MCP_CONFIG_FILE, 'utf-8')) as McpConfigFile;
      } catch {
        existing = { schema_version: 1, servers: [] };
      }
    }
    const list = (existing.servers || []).filter((s) => s.id !== cleanId);
    list.push(normalized);
    fs.writeFileSync(MCP_CONFIG_FILE, `${JSON.stringify({ ...existing, schema_version: 1, servers: list }, null, 2)}\n`, 'utf-8');

    const prev = this.entries.get(cleanId);
    if (prev?.client) {
      await prev.client.close().catch(() => {});
    }
    await this.connectServer(normalized);
    return this.getStatuses().find((s) => s.id === cleanId)!;
  }

  getStatuses(): McpServerStatus[] {
    return Array.from(this.entries.values()).map((entry) => ({
      id: entry.config.id,
      label: entry.config.label || entry.config.id,
      enabled: entry.config.enabled !== false,
      connected: Boolean(entry.client),
      toolCount: entry.tools.length,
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
