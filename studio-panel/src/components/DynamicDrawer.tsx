import { useState, type FormEvent } from 'react';
import {
  BookOpen,
  Brain,
  Copy,
  Download,
  Palette,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Type,
  Wrench,
  Zap,
} from 'lucide-react';
import type {
  ActionItem,
  BrandProfileItem,
  FontItem,
  McpServerStatus,
  McpToolItem,
  RecipeItem,
} from '../types';

type DrawerTab = 'recipes' | 'actions' | 'palettes' | 'fonts' | 'memory' | 'mcp';

interface DynamicDrawerProps {
  recipes: RecipeItem[];
  actions: ActionItem[];
  brandProfiles: BrandProfileItem[];
  fonts: FontItem[];
  mcpServers: McpServerStatus[];
  mcpTools: McpToolItem[];
  busyKey: string | null;
  onRefreshBrain: () => void;
  onRunRecipe: (recipe: RecipeItem) => void;
  onRunAction: (action: ActionItem, listOnly: boolean) => void;
  onSelectPalette: (profile: BrandProfileItem) => void;
  onInstallFont: (fontName: string, weights: string[]) => Promise<void>;
  onSearchMemory: (query: string) => Promise<Array<{ title: string; kind: string; score: number; content: string }>>;
  onReindexMemory: () => Promise<void>;
  onInspectState: () => void;
  onNotify: (msg: string, tone?: 'ok' | 'error' | 'info') => void;
}

const TABS: Array<{ id: DrawerTab; label: string; icon: typeof BookOpen }> = [
  { id: 'recipes', label: 'الوصفات', icon: BookOpen },
  { id: 'actions', label: 'الأكشن', icon: Zap },
  { id: 'palettes', label: 'الباليتات', icon: Palette },
  { id: 'fonts', label: 'الخطوط', icon: Type },
  { id: 'memory', label: 'الذاكرة', icon: Brain },
  { id: 'mcp', label: 'MCP', icon: Wrench },
];

export function DynamicDrawer({
  recipes,
  actions,
  brandProfiles,
  fonts,
  mcpServers,
  mcpTools,
  busyKey,
  onRefreshBrain,
  onRunRecipe,
  onRunAction,
  onSelectPalette,
  onInstallFont,
  onSearchMemory,
  onReindexMemory,
  onInspectState,
  onNotify,
}: DynamicDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTab>('recipes');
  const [fontName, setFontName] = useState('Cairo');
  const [memoryQuery, setMemoryQuery] = useState('');
  const [memoryResults, setMemoryResults] = useState<Array<{ title: string; kind: string; score: number; content: string }>>([]);
  const [searchingMem, setSearchingMem] = useState(false);

  const handleFontSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = fontName.trim();
    if (!clean) return;
    await onInstallFont(clean, ['Regular', 'Bold']);
  };

  const handleMemorySearch = async (e: FormEvent) => {
    e.preventDefault();
    const q = memoryQuery.trim();
    if (!q) return;
    setSearchingMem(true);
    try {
      const rows = await onSearchMemory(q);
      setMemoryResults(rows);
    } finally {
      setSearchingMem(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`تم نسخ ${label}`, 'ok');
    } catch {
      onNotify('تعذّر النسخ إلى الحافظة', 'error');
    }
  };

  return (
    <aside className="drawer-panel drawer-start" aria-label="أدوات وقوالب الاستوديو الديناميكية">
      <div className="drawer-header">
        <h2 className="drawer-title">مكتبة الاستوديو الحية</h2>
        <button
          type="button"
          className="btn btn-sm btn-icon"
          onClick={onRefreshBrain}
          aria-label="تحديث البيانات من studio-brain"
          title="تحديث تلقائي من الملفات"
        >
          <RefreshCw size={14} aria-hidden="true" />
        </button>
      </div>

      <div className="tablist" role="tablist" aria-label="أقسام مكتبة الاستوديو">
        {TABS.map((t) => {
          const Icon = t.icon;
          const count =
            t.id === 'recipes'
              ? recipes.length
              : t.id === 'actions'
                ? actions.length
                : t.id === 'palettes'
                  ? brandProfiles.length
                  : t.id === 'fonts'
                    ? fonts.length
                    : t.id === 'mcp'
                      ? mcpTools.length
                      : undefined;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`drawer-tab-${t.id}`}
              className="tab-btn"
              aria-selected={activeTab === t.id}
              onClick={() => setActiveTab(t.id)}
            >
              <Icon size={13} aria-hidden="true" />
              <span>{t.label}</span>
              {count !== undefined ? <span className="badge" style={{ padding: '0 5px' }}>{count}</span> : null}
            </button>
          );
        })}
      </div>

      <div className="drawer-scroll">
        {/* Recipes */}
        <div role="tabpanel" aria-labelledby="drawer-tab-recipes" hidden={activeTab !== 'recipes'}>
          <p className="form-hint" style={{ marginTop: 0 }}>
            تُقرأ مباشرةً من <code dir="ltr">studio-brain/learned_recipes.json</code> — أي وصفة جديدة تظهر فوراً.
          </p>
          {recipes.map((r) => (
            <div className="item-card" key={r.name}>
              <div className="item-card-head">
                <span className="item-name mono">{r.name}</span>
                <span className="badge emerald">{r.stepsCount} خطوات</span>
              </div>
              {r.description ? <p className="item-desc" dir="auto">{r.description}</p> : null}
              <div className="item-meta">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={busyKey === `recipe:${r.name}`}
                  onClick={() => onRunRecipe(r)}
                >
                  <Play size={12} aria-hidden="true" />
                  <span>{busyKey === `recipe:${r.name}` ? 'جارٍ التشغيل...' : 'تشغيل الوصفة'}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => copyText(JSON.stringify(r, null, 2), `الوصفة ${r.name}`)}
                >
                  <Copy size={12} aria-hidden="true" />
                  <span>JSON</span>
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Photoshop Actions */}
        <div role="tabpanel" aria-labelledby="drawer-tab-actions" hidden={activeTab !== 'actions'}>
          <p className="form-hint" style={{ marginTop: 0 }}>
            ملفات <code dir="ltr">.atn</code> في <code dir="ltr">studio-brain/actions/</code> (تحميل عبر base64).
          </p>
          {actions.map((a) => (
            <div className="item-card" key={a.file}>
              <div className="item-card-head">
                <span className="item-name mono">{a.file}</span>
                <span className="badge">{Math.round(a.bytes / 102.4) / 10} KB</span>
              </div>
              <div className="item-meta">
                <span className="badge sky mono">set: {a.suggestedSetName}</span>
              </div>
              <div className="item-meta">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={busyKey === `action:${a.file}`}
                  onClick={() => onRunAction(a, true)}
                >
                  <Search size={12} aria-hidden="true" />
                  <span>تحميل وعرض الأوامر</span>
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Brand Profiles (60/30/10) */}
        <div role="tabpanel" aria-labelledby="drawer-tab-palettes" hidden={activeTab !== 'palettes'}>
          <p className="form-hint" style={{ marginTop: 0 }}>
            باليتات <code dir="ltr">60/30/10</code> من <code dir="ltr">studio-brain/brand_profiles.json</code>.
          </p>
          {brandProfiles.map((p) => (
            <div className="item-card" key={p.key}>
              <div className="item-card-head">
                <span className="item-name" dir="auto">{p.label}</span>
                <span className="badge">{p.mode}</span>
              </div>
              <div className="swatch-row" aria-label={`نسبة الألوان 60 و 30 و 10 لـ ${p.label}`}>
                <div style={{ background: p.palette603010.primary_60 }} title={`60%: ${p.palette603010.primary_60}`} />
                <div style={{ background: p.palette603010.secondary_30 }} title={`30%: ${p.palette603010.secondary_30}`} />
                <div style={{ background: p.palette603010.accent_10 }} title={`10%: ${p.palette603010.accent_10}`} />
              </div>
              <div className="item-meta mono" style={{ fontSize: '0.67rem' }}>
                <span>{p.palette603010.primary_60}</span>
                <span>{p.palette603010.secondary_30}</span>
                <span>{p.palette603010.accent_10}</span>
              </div>
              <div className="item-meta">
                <span className="badge" dir="ltr">{p.arabicFont}</span>
                <span className="badge mono">{p.defaultSafeZone}</span>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => onSelectPalette(p)}>
                  <Sparkles size={12} aria-hidden="true" />
                  <span>اعتماد في السياق</span>
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Arabic Fonts */}
        <div role="tabpanel" aria-labelledby="drawer-tab-fonts" hidden={activeTab !== 'fonts'}>
          <form onSubmit={handleFontSubmit} className="item-card">
            <label htmlFor="install-font-input" className="item-name">تثبيت خط عربي من Google Fonts</label>
            <input
              id="install-font-input"
              className="text-input"
              dir="ltr"
              value={fontName}
              onChange={(e) => setFontName(e.target.value)}
              placeholder="Cairo, Almarai, Changa, Readex Pro..."
            />
            <button type="submit" className="btn btn-sm btn-primary" disabled={busyKey === 'install-font'}>
              <Download size={12} aria-hidden="true" />
              <span>{busyKey === 'install-font' ? 'جارٍ التثبيت...' : 'تثبيت في fonts/custom/'}</span>
            </button>
          </form>

          {fonts.map((f) => (
            <div className="item-card" key={`${f.folder}/${f.file}`}>
              <div className="item-card-head">
                <span className="item-name" dir="ltr">{`${f.family} ${f.style}`}</span>
                <span className="badge" dir="ltr">{f.style}</span>
              </div>
              <div style={{ fontSize: '0.96rem', color: '#e2e8f0' }}>
                أبجد هوز حطي كلمن — تصميم عربي احترافي
              </div>
              <div className="item-meta">
                <span className="badge mono">{f.folder}</span>
                <span>{Math.round(f.bytes / 1024)} KB</span>
              </div>
            </div>
          ))}
        </div>

        {/* Semantic Vector Memory */}
        <div role="tabpanel" aria-labelledby="drawer-tab-memory" hidden={activeTab !== 'memory'}>
          <form onSubmit={handleMemorySearch} className="item-card">
            <label htmlFor="memory-search-input" className="item-name">بحث دلالي (عربي + إنجليزي)</label>
            <input
              id="memory-search-input"
              className="text-input"
              value={memoryQuery}
              onChange={(e) => setMemoryQuery(e.target.value)}
              placeholder="مثال: بطاقة فخمة ذهب وأسود..."
            />
            <div className="item-meta">
              <button type="submit" className="btn btn-sm btn-primary" disabled={searchingMem}>
                <Search size={12} aria-hidden="true" />
                <span>{searchingMem ? 'جارٍ البحث...' : 'بحث في memory.sqlite'}</span>
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busyKey === 'reindex-memory'}
                onClick={onReindexMemory}
              >
                <RefreshCw size={12} aria-hidden="true" />
                <span>فهرسة الوصفات</span>
              </button>
            </div>
          </form>
          {memoryResults.map((m, idx) => (
            <div className="item-card" key={`${m.title}-${idx}`}>
              <div className="item-card-head">
                <span className="item-name">{m.title}</span>
                <span className="badge sky mono">{m.score}</span>
              </div>
              <p className="item-desc">{m.content.slice(0, 180)}</p>
              <span className="badge">{m.kind}</span>
            </div>
          ))}
        </div>

        {/* MCP Servers & Tools */}
        <div role="tabpanel" aria-labelledby="drawer-tab-mcp" hidden={activeTab !== 'mcp'}>
          <div className="item-card">
            <div className="item-card-head">
              <span className="item-name">خوادم MCP المتصلة</span>
              <button type="button" className="btn btn-sm" onClick={onInspectState}>
                فحص get_state
              </button>
            </div>
            {mcpServers.map((s) => (
              <div key={s.id} className="item-meta" style={{ justifyContent: 'space-between' }}>
                <span>
                  <strong className="mono">{s.id}</strong> ({s.toolCount} أداة)
                </span>
                <span className={`badge ${s.connected ? 'emerald' : ''}`}>
                  {s.connected ? 'متصل' : s.error || 'غير متصل'}
                </span>
              </div>
            ))}
          </div>

          {mcpTools.map((t) => (
            <div className="item-card" key={t.qualifiedName}>
              <div className="item-card-head">
                <span className="item-name mono">{t.name}</span>
                <span className="badge">{t.serverId}</span>
              </div>
              <p className="item-desc">{t.description}</p>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
}
