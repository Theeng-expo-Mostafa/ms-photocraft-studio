import type {
  BrainPayload,
  ChatMessage,
  HealthPayload,
  McpServerStatus,
  McpToolItem,
  PreflightSummary,
  ProviderPreset,
  ReferenceAnalysis,
  StudioSettings,
} from './types';

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export const api = {
  getHealth: () => jsonRequest<HealthPayload>('/api/health'),
  getBrain: () => jsonRequest<BrainPayload>('/api/brain'),
  getChatPresets: () => jsonRequest<{ ok: boolean; presets: ProviderPreset[] }>('/api/chat/presets'),
  getChatHistory: (slug: string) =>
    jsonRequest<{ ok: boolean; slug: string; messages: ChatMessage[]; exists: boolean }>(
      `/api/projects/${encodeURIComponent(slug)}/chat`,
    ),
  saveChatHistory: (slug: string, messages: ChatMessage[]) =>
    jsonRequest<{ ok: boolean; slug: string; path: string; count: number }>(
      `/api/projects/${encodeURIComponent(slug)}/chat`,
      { method: 'PUT', body: JSON.stringify({ messages }) },
    ),
  getMcpTools: () => jsonRequest<{ ok: boolean; servers: McpServerStatus[]; tools: McpToolItem[] }>('/api/mcp/tools'),
  callMcpTool: (tool: string, args: Record<string, unknown> = {}, serverId = 'photocraft') =>
    jsonRequest<{ ok: boolean; isError: boolean; data: unknown; rawText: string }>('/api/mcp/call', {
      method: 'POST',
      body: JSON.stringify({ tool, args, serverId }),
    }),
  addMcpServer: (payload: { id: string; label?: string; command: string; args: string[] }) =>
    jsonRequest<{ ok: boolean; server: McpServerStatus; tools: McpToolItem[] }>('/api/mcp/servers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getPreview: () =>
    jsonRequest<{ ok: boolean; isError?: boolean; data: { base64_png?: string; width?: number; height?: number; error?: string; hint?: string } }>(
      '/api/preview',
    ),
  analyzeReference: (payload: { filename: string; dataBase64: string; nColors?: number; runOcr?: boolean }) =>
    jsonRequest<{ ok: boolean; isError: boolean; data: ReferenceAnalysis; uploadedPath: string }>('/api/reference/analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getDesignMd: (slug: string) =>
    jsonRequest<{ ok: boolean; slug: string; content: string; exists: boolean }>(`/api/projects/${encodeURIComponent(slug)}/design`),
  saveDesignMd: (slug: string, content: string) =>
    jsonRequest<{ ok: boolean; slug: string; path: string }>(`/api/projects/${encodeURIComponent(slug)}/design`, {
      method: 'PUT',
      body: JSON.stringify({ content }),
    }),
  learnTaste: (payload: {
    recipeName: string;
    description: string;
    notes: string;
    defaults: Record<string, unknown>;
    steps: Array<Record<string, unknown>>;
    lessonText: string;
    tags: string[];
    projectSlug: string;
    designMdUpdate: string;
    brandProfile: string;
    platform: 'ig_3_4' | 'ig_4_5' | 'reel_9_16' | 'yt_16_9';
  }) => jsonRequest<{ ok: boolean; recipe: string; projectSlug: string; results: Record<string, unknown> }>('/api/taste/learn', {
    method: 'POST',
    body: JSON.stringify(payload),
  }),
  chat: (payload: StudioSettings & {
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    designMd?: string;
    projectSlug?: string;
    referenceAnalysis?: ReferenceAnalysis | null;
  }) =>
    jsonRequest<{
      ok: boolean;
      engine: string;
      provider?: string;
      model?: string;
      reply: string;
      warning?: string;
      preflightSummary?: PreflightSummary;
      toolTrace: Array<{ tool: string; args: Record<string, unknown>; ok: boolean; summary: string }>;
    }>('/api/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
