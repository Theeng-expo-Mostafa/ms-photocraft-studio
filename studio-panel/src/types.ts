export interface RecipeItem {
  name: string;
  description: string;
  notes: string;
  defaults: Record<string, unknown>;
  stepsCount: number;
  steps: Array<Record<string, unknown>>;
  updatedAt?: string;
}

export interface ActionItem {
  file: string;
  bytes: number;
  suggestedSetName: string;
  relativePath: string;
}

export interface BrandProfileItem {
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

export interface FontItem {
  file: string;
  family: string;
  style: string;
  folder: string;
  url: string;
  bytes: number;
}

export interface ProjectItem {
  slug: string;
  hasDesignMd: boolean;
  updatedAt: string;
}

export interface BrainPayload {
  ok: boolean;
  recipes: RecipeItem[];
  actions: ActionItem[];
  brandProfiles: BrandProfileItem[];
  fonts: FontItem[];
  projects: ProjectItem[];
}

export interface McpServerStatus {
  id: string;
  label: string;
  enabled: boolean;
  connected: boolean;
  toolCount: number;
  error?: string;
}

export interface McpToolItem {
  serverId: string;
  name: string;
  qualifiedName: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface HealthPayload {
  ok: boolean;
  root: string;
  webRoot: string | null;
  webAvailable: boolean;
  mode: string;
  memory: { rssMb: number; heapUsedMb: number };
  providersAvailable: {
    openai: boolean;
    google: boolean;
    anthropic: boolean;
    opencode: boolean;
  };
  mcpServers: McpServerStatus[];
  toolCount: number;
}

export interface ReferenceAnalysis {
  ok?: boolean;
  image_path?: string;
  uploadedPath?: string;
  width?: number;
  height?: number;
  suggested_safe_zone?: string;
  palette_60_30_10?: {
    primary_60: string;
    secondary_30: string;
    accent_10: string;
    suggested_text?: string;
    mode?: string;
    measured_shares_pct?: Record<string, number>;
  };
  dominant_colors?: Array<{ hex: string; share_pct: number; rgb: number[] }>;
  suggested_brand_profile?: { profile: string; label: string; distance: number; arabic_font?: string } | null;
  ocr?: {
    ok: boolean;
    error?: string;
    word_count?: number;
    line_count?: number;
    rtl_detected?: boolean;
    full_text?: string;
    lines?: Array<{ text: string; direction: string; confidence: number; bbox: number[] }>;
  };
}

export interface PreflightSummary {
  ok: boolean;
  profile?: string;
  mcpToolsCount?: number;
  recipesCount?: number;
  memoryHitTitles: string[];
  constitutionLoaded: boolean;
  skillLoaded: boolean;
}

export interface ProviderPreset {
  id: string;
  label: string;
  engine: 'local-studio' | 'vercel-ai' | 'opencode';
  provider: 'openai' | 'google' | 'anthropic' | 'openai-compatible';
  baseUrl: string;
  model: string;
  needsApiKey: boolean;
  note: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  warning?: string;
  preflightSummary?: PreflightSummary;
  toolTrace?: Array<{ tool: string; args: Record<string, unknown>; ok: boolean; summary: string }>;
}

export interface StudioSettings {
  engine: 'local-studio' | 'vercel-ai' | 'opencode';
  provider: 'openai' | 'google' | 'anthropic' | 'openai-compatible';
  model: string;
  baseUrl: string;
  apiKey: string;
  opencodeUrl: string;
}
