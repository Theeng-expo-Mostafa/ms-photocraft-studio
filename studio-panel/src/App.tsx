import { useCallback, useEffect, useState } from 'react';
import { MessageSquare, PanelRight, SlidersHorizontal } from 'lucide-react';
import { api } from './api';
import { AgentChatPanel } from './components/AgentChatPanel';
import { DynamicDrawer } from './components/DynamicDrawer';
import { SaveTasteDialog, SettingsDialog } from './components/SettingsDialog';
import { WorkspaceStage } from './components/WorkspaceStage';
import type {
  ActionItem,
  BrandProfileItem,
  ChatMessage,
  FontItem,
  McpServerStatus,
  McpToolItem,
  ProviderPreset,
  RecipeItem,
  ReferenceAnalysis,
  StudioSettings,
} from './types';

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('File read error'));
    reader.readAsDataURL(file);
  });
}

export function App() {
  const [recipes, setRecipes] = useState<RecipeItem[]>([]);
  const [actions, setActions] = useState<ActionItem[]>([]);
  const [brandProfiles, setBrandProfiles] = useState<BrandProfileItem[]>([]);
  const [fonts, setFonts] = useState<FontItem[]>([]);
  const [presets, setPresets] = useState<ProviderPreset[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerStatus[]>([]);
  const [mcpTools, setMcpTools] = useState<McpToolItem[]>([]);
  const [webAvailable, setWebAvailable] = useState(true);
  const [providersAvailable, setProvidersAvailable] = useState<Record<string, boolean>>({});
  const [rssMb, setRssMb] = useState<number>(0);

  const [viewMode, setViewMode] = useState<'editor' | 'preview'>('editor');
  const [rendererMode, setRendererMode] = useState<'auto' | 'webgl'>('auto');
  const [iframeKey, setIframeKey] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [chatOpen, setChatOpen] = useState(true);

  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<{ width?: number; height?: number; error?: string; hint?: string } | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [activeBrand, setActiveBrand] = useState<BrandProfileItem | null>(null);
  const [projectSlug, setProjectSlug] = useState('studio_workspace');
  const [designMd, setDesignMd] = useState('');
  const [referenceAnalysis, setReferenceAnalysis] = useState<ReferenceAnalysis | null>(null);
  const [analyzingRef, setAnalyzingRef] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tasteOpen, setTasteOpen] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [sendingChat, setSendingChat] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'error' | 'info' } | null>(null);

  const [settings, setSettings] = useState<StudioSettings>({
    engine: 'local-studio',
    provider: 'openai',
    model: '',
    baseUrl: '',
    apiKey: '',
    opencodeUrl: 'http://127.0.0.1:4096',
  });

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      timestamp: new Date().toISOString(),
      content:
        'أهلاً بك في لوحة ms-photocraft-studio!\nمحرر PhotoCraft Web يعمل مباشرةً من نفس الـ Origin بجانبك، واللوحة مرتبطة تلقائياً بدستور STUDIO_CONSTITUTION.md و17 أداة MCP (منها studio_preflight) و11 وصفة.\nيمكنك التبديل بضغطة زر من الإعدادات بين Local MCP وVercel AI SDK وOpenCode SDK، أو تصدير/استيراد سجل الشات.',
    },
  ]);

  const notify = useCallback((text: string, tone: 'ok' | 'error' | 'info' = 'info') => {
    setToast({ text, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [health, brain, mcpInfo, presetInfo] = await Promise.all([
        api.getHealth(),
        api.getBrain(),
        api.getMcpTools(),
        api.getChatPresets(),
      ]);
      setWebAvailable(health.webAvailable);
      setProvidersAvailable(health.providersAvailable);
      setRssMb(health.memory.rssMb);
      setRecipes(brain.recipes);
      setActions(brain.actions);
      setBrandProfiles(brain.brandProfiles);
      setFonts(brain.fonts);
      setPresets(presetInfo.presets || []);
      setActiveBrand((prev) => prev || brain.brandProfiles.find((p) => p.key === 'dark_emerald_neon') || brain.brandProfiles[0] || null);
      setMcpServers(mcpInfo.servers);
      setMcpTools(mcpInfo.tools);
    } catch (err) {
      notify(`خطأ في تحميل بيانات الاستوديو: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  }, [notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    api.getDesignMd(projectSlug).then((r) => {
      if (r.exists) setDesignMd(r.content);
    }).catch(() => {});
  }, [projectSlug]);

  const handleRefreshPreview = async () => {
    setLoadingPreview(true);
    try {
      const res = await api.getPreview();
      if (res.ok && res.data.base64_png) {
        setPreviewImage(res.data.base64_png);
        setPreviewMeta({ width: res.data.width, height: res.data.height });
        notify('تم تحديث معاينة الكانفس من MCP بنجاح', 'ok');
      } else {
        setPreviewImage(null);
        setPreviewMeta({ error: res.data.error || 'تعذّر سحب المعاينة', hint: res.data.hint });
      }
    } catch (err) {
      setPreviewMeta({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      setLoadingPreview(false);
    }
  };

  const appendAssistant = (content: string, extra?: Partial<ChatMessage>) => {
    setMessages((prev) => [
      ...prev,
      {
        id: `msg-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        role: 'assistant',
        content,
        timestamp: new Date().toISOString(),
        ...extra,
      },
    ]);
  };

  const handleRunRecipe = async (recipe: RecipeItem) => {
    setBusyKey(`recipe:${recipe.name}`);
    try {
      const res = await api.callMcpTool('run_recipe', {
        recipe_name: recipe.name,
        params: activeBrand ? { bg: activeBrand.canvasBackground, font: activeBrand.arabicFont } : {},
      });
      if (res.ok) {
        notify(`تم تشغيل الوصفة ${recipe.name}`, 'ok');
        appendAssistant(`تم تنفيذ الوصفة \`${recipe.name}\` عبر MCP بنجاح.`, {
          toolTrace: [{ tool: 'run_recipe', args: { recipe_name: recipe.name }, ok: true, summary: res.rawText.slice(0, 140) }],
        });
      } else {
        notify(`تنبيه أثناء تشغيل ${recipe.name}`, 'error');
        appendAssistant(`نتيجة الوصفة \`${recipe.name}\`:\n${res.rawText.slice(0, 400)}`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRunAction = async (action: ActionItem, listOnly: boolean) => {
    setBusyKey(`action:${action.file}`);
    try {
      const res = await api.callMcpTool('run_action', {
        atn_file: action.file,
        set_name: action.suggestedSetName,
        list_only: listOnly,
      });
      notify(res.ok ? `تم تحميل ${action.file}` : `تنبيه: ${action.file}`, res.ok ? 'ok' : 'info');
      appendAssistant(`نتيجة \`run_action\` للملف \`${action.file}\`:\n${res.rawText.slice(0, 400)}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleInstallFont = async (fontName: string, weights: string[]) => {
    setBusyKey('install-font');
    try {
      const res = await api.callMcpTool('install_font', { font_name: fontName, weights, target: 'custom' });
      notify(res.ok ? `تم تثبيت الخط ${fontName}` : `فشل تثبيت الخط ${fontName}`, res.ok ? 'ok' : 'error');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSearchMemory = async (query: string) => {
    const res = await api.callMcpTool('memory_search_and_learn', {
      action: 'search',
      query_or_entry: query,
      top_k: 6,
    });
    const data = res.data as { results?: Array<{ title: string; kind: string; score: number; content: string }> };
    if (!res.ok) {
      notify('تعذّر البحث في الذاكرة الدلالية', 'error');
      return [];
    }
    return data.results || [];
  };

  const handleReindexMemory = async () => {
    setBusyKey('reindex-memory');
    try {
      const res = await api.callMcpTool('memory_search_and_learn', { action: 'reindex_recipes' });
      notify(res.ok ? 'تمت فهرسة الوصفات والباليتات في memory.sqlite' : 'فشلت الفهرسة', res.ok ? 'ok' : 'error');
      appendAssistant(`نتيجة الفهرسة الدلالية:\n${res.rawText.slice(0, 300)}`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleInspectState = async () => {
    const res = await api.callMcpTool('get_state', {});
    appendAssistant(`حالة PhotoCraft MCP (\`get_state\`):\n${res.rawText.slice(0, 450)}`);
  };

  const handleUploadReference = async (file: File) => {
    setAnalyzingRef(true);
    try {
      const dataBase64 = await readFileAsBase64(file);
      const res = await api.analyzeReference({ filename: file.name, dataBase64, nColors: 5, runOcr: true });
      setReferenceAnalysis({ ...res.data, uploadedPath: res.uploadedPath });
      const pal = res.data.palette_60_30_10;
      const ocr = res.data.ocr;
      const nearest = res.data.suggested_brand_profile;
      notify('تم تحليل صورة الـ Reference واستخراج باليتة 60/30/10', 'ok');
      appendAssistant(
        [
          `تم تحليل الصورة المرفقة \`${file.name}\`:`,
          pal ? `- باليتة 60/30/10: \`${pal.primary_60}\` / \`${pal.secondary_30}\` / \`${pal.accent_10}\` (${pal.mode || ''})` : '',
          nearest ? `- أقرب بروفايل: \`${nearest.profile}\` (${nearest.label})` : '',
          ocr?.ok ? `- OCR: ${ocr.line_count || 0} سطر — ${(ocr.full_text || 'بدون نص واضح').slice(0, 200)}` : `- OCR: ${ocr?.error || 'متوقف'}`,
        ].filter(Boolean).join('\n'),
        { toolTrace: [{ tool: 'analyze_reference_image', args: { image_path: res.uploadedPath }, ok: res.ok, summary: 'palette+ocr extracted' }] },
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setAnalyzingRef(false);
    }
  };

  const handleSaveDesignMd = async (slug: string, content: string) => {
    await api.saveDesignMd(slug, content);
    setProjectSlug(slug);
    setDesignMd(content);
    notify(`تم حفظ DESIGN.md في المشروع ${slug}`, 'ok');
  };

  const handleSaveTaste = async (payload: {
    recipeName: string;
    description: string;
    lessonText: string;
    platform: 'ig_3_4' | 'ig_4_5' | 'reel_9_16' | 'yt_16_9';
  }) => {
    const bg = referenceAnalysis?.palette_60_30_10?.primary_60 || activeBrand?.canvasBackground || '#0f172a';
    const color = referenceAnalysis?.palette_60_30_10?.suggested_text || activeBrand?.primaryText || '#f8fafc';
    const accent = referenceAnalysis?.palette_60_30_10?.accent_10 || activeBrand?.accent || '#10b981';
    const font = activeBrand?.arabicFont || 'IBM Plex Sans Arabic';
    const [w, h] =
      payload.platform === 'ig_3_4' ? [1080, 1440] :
      payload.platform === 'reel_9_16' ? [1080, 1920] :
      payload.platform === 'yt_16_9' ? [1280, 720] : [1080, 1350];

    const res = await api.learnTaste({
      recipeName: payload.recipeName,
      description: payload.description,
      notes: `Learned from studio-panel (${activeBrand?.key || 'custom'})`,
      defaults: { width: w, height: h, bg, color, accent, font },
      steps: [
        { tool: 'file.new', params: { width: '{{width}}', height: '{{height}}', mode: 'rgb', depth: 8, background: '{{bg}}' } },
        { tool: 'add_styled_text_layer', params: { text: 'عنوان التصميم', font: '{{font}}', size: 74, color: '{{color}}', safe_zone: payload.platform, direction: 'auto' } },
        { tool: 'get_preview', params: { output_path: `PhotoCraftData/${payload.recipeName}_preview.png`, mode: 'canvas' } },
      ],
      lessonText: payload.lessonText || `${payload.recipeName}: ${payload.description} | palette ${bg} / ${accent} | font ${font}`,
      tags: ['taste', payload.platform, activeBrand?.key || 'custom'],
      projectSlug,
      designMdUpdate: `Learned recipe \`${payload.recipeName}\` (${payload.platform}) using palette \`${bg}\` / \`${accent}\` and font \`${font}\`.`,
      brandProfile: activeBrand?.key || 'dark_emerald_neon',
      platform: payload.platform,
    });
    notify(`تم حفظ الوصفة ${res.recipe} وتحديث الذاكرة وDESIGN.md`, 'ok');
    appendAssistant(
      `تم تنفيذ دورة التعلّم الكاملة للوصفة \`${res.recipe}\`:\n- حُفظت في \`studio-brain/learned_recipes.json\`\n- فُهرست في \`studio-brain/vector-memory/memory.sqlite\`\n- حُدّثت ملفات \`DESIGN.md\`, \`PROJECT_MAP.md\`, \`PROJECT_MEMORY.md\` داخل \`projects/${res.projectSlug}/\`.`,
      {
        toolTrace: [
          { tool: 'save_learned_recipe', args: { name: res.recipe }, ok: true, summary: 'saved' },
          { tool: 'memory_search_and_learn', args: { action: 'learn' }, ok: true, summary: 'indexed' },
          { tool: 'sync_project_memory', args: { slug: res.projectSlug }, ok: true, summary: 'synced' },
        ],
      },
    );
    await loadAll();
  };

  const handleSendMessage = async (text: string) => {
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setSendingChat(true);
    try {
      const res = await api.chat({
        ...settings,
        messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
        designMd,
        projectSlug,
        referenceAnalysis,
      });
      appendAssistant(res.reply, {
        warning: res.warning,
        toolTrace: res.toolTrace,
        preflightSummary: res.preflightSummary,
      });
    } catch (err) {
      appendAssistant(`حدث خطأ: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSendingChat(false);
    }
  };

  const handleSaveChatToProject = async () => {
    try {
      const saved = await api.saveChatHistory(projectSlug, messages);
      notify(`تم حفظ ${saved.count} رسالة في projects/${saved.slug}/chat_history.json`, 'ok');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleAddMcpServer = async (payload: { id: string; label: string; command: string; args: string[] }) => {
    await api.addMcpServer(payload);
    notify(`تم ربط خادم MCP: ${payload.id}`, 'ok');
    await loadAll();
  };

  const bodyClass = [
    'studio-body',
    drawerOpen ? '' : 'drawer-collapsed',
    chatOpen ? '' : 'chat-collapsed',
  ].filter(Boolean).join(' ');

  return (
    <div className="studio-shell">
      <header className="studio-header">
        <div className="brand-mark">
          <div className="brand-badge" aria-hidden="true">MS</div>
          <div>
            <h1 className="brand-title">استوديو PhotoCraft</h1>
            <div className="brand-subtitle">لوحة التصميم العربية التفاعلية · Same-Origin WASM + MCP</div>
          </div>
        </div>

        <div className="status-pills" aria-label="حالة النظام">
          <span className="status-pill">
            <span className={`status-dot ${mcpTools.length > 0 ? '' : 'warn'}`} aria-hidden="true" />
            <span>MCP: {mcpTools.length} أداة</span>
          </span>
          <span className="status-pill mono">Node RSS: {rssMb} MB</span>
        </div>

        <div className="header-toolbar" role="toolbar" aria-label="إظهار وإخفاء الألواح">
          <button
            type="button"
            className="btn btn-sm"
            aria-pressed={drawerOpen}
            onClick={() => setDrawerOpen((v) => !v)}
          >
            <PanelRight size={14} aria-hidden="true" />
            <span>المكتبة</span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-pressed={chatOpen}
            onClick={() => setChatOpen((v) => !v)}
          >
            <MessageSquare size={14} aria-hidden="true" />
            <span>الوكيل</span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setSettingsOpen(true)}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span>الإعدادات</span>
          </button>
        </div>
      </header>

      <div className={bodyClass}>
        <DynamicDrawer
          recipes={recipes}
          actions={actions}
          brandProfiles={brandProfiles}
          fonts={fonts}
          mcpServers={mcpServers}
          mcpTools={mcpTools}
          busyKey={busyKey}
          onRefreshBrain={() => void loadAll()}
          onRunRecipe={(r) => void handleRunRecipe(r)}
          onRunAction={(a, listOnly) => void handleRunAction(a, listOnly)}
          onSelectPalette={(p) => {
            setActiveBrand(p);
            notify(`تم اعتماد باليتة ${p.label} في السياق`, 'ok');
          }}
          onInstallFont={handleInstallFont}
          onSearchMemory={handleSearchMemory}
          onReindexMemory={handleReindexMemory}
          onInspectState={() => void handleInspectState()}
          onNotify={notify}
        />

        <WorkspaceStage
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          rendererMode={rendererMode}
          onRendererModeChange={setRendererMode}
          previewImage={previewImage}
          previewMeta={previewMeta}
          loadingPreview={loadingPreview}
          onRefreshPreview={() => void handleRefreshPreview()}
          webAvailable={webAvailable}
          iframeKey={iframeKey}
          onReloadEditor={() => setIframeKey((k) => k + 1)}
        />

        <AgentChatPanel
          messages={messages}
          sending={sendingChat}
          settings={settings}
          activeBrandLabel={activeBrand?.label || 'Default Dark'}
          projectSlug={projectSlug}
          onProjectSlugChange={setProjectSlug}
          designMd={designMd}
          onSaveDesignMd={handleSaveDesignMd}
          referenceAnalysis={referenceAnalysis}
          analyzingRef={analyzingRef}
          onUploadReference={handleUploadReference}
          onClearReference={() => setReferenceAnalysis(null)}
          onSendMessage={handleSendMessage}
          onImportMessages={(imported) => setMessages(imported)}
          onSaveChatToProject={handleSaveChatToProject}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenSaveTaste={() => setTasteOpen(true)}
          onNotify={notify}
        />
      </div>

      <SettingsDialog
        open={settingsOpen}
        settings={settings}
        presets={presets}
        providersAvailable={providersAvailable}
        onClose={() => setSettingsOpen(false)}
        onSave={(next) => {
          setSettings(next);
          notify('تم تحديث إعدادات محرك الشات', 'ok');
        }}
        onAddMcpServer={handleAddMcpServer}
      />

      <SaveTasteDialog
        open={tasteOpen}
        projectSlug={projectSlug}
        activeBrand={activeBrand}
        onClose={() => setTasteOpen(false)}
        onSaveTaste={handleSaveTaste}
      />

      <div role="status" aria-live="polite">
        {toast ? (
          <div className={`toast-banner ${toast.tone}`}>
            {toast.text}
          </div>
        ) : null}
      </div>
    </div>
  );
}
