import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { BrandProfileItem, ProviderPreset, StudioSettings } from '../types';

interface SettingsDialogProps {
  open: boolean;
  settings: StudioSettings;
  presets: ProviderPreset[];
  providersAvailable: Record<string, boolean>;
  onClose: () => void;
  onSave: (next: StudioSettings) => void;
  onAddMcpServer: (payload: { id: string; label: string; command: string; args: string[] }) => Promise<void>;
}

export function SettingsDialog({
  open,
  settings,
  presets,
  providersAvailable,
  onClose,
  onSave,
  onAddMcpServer,
}: SettingsDialogProps) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const [draft, setDraft] = useState<StudioSettings>(settings);
  const [mcpId, setMcpId] = useState('');
  const [mcpCmd, setMcpCmd] = useState('');
  const [mcpArgs, setMcpArgs] = useState('');

  useEffect(() => setDraft(settings), [settings]);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
  }, [open]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave(draft);
    onClose();
  };

  const applyPreset = (p: ProviderPreset) => {
    setDraft((prev) => ({
      ...prev,
      engine: p.engine,
      provider: p.provider,
      model: p.model,
      baseUrl: p.engine === 'vercel-ai' ? p.baseUrl : prev.baseUrl,
      opencodeUrl: p.engine === 'opencode' ? p.baseUrl : prev.opencodeUrl,
    }));
  };

  const addMcp = async () => {
    if (!mcpId.trim() || !mcpCmd.trim()) return;
    await onAddMcpServer({
      id: mcpId.trim(),
      label: mcpId.trim(),
      command: mcpCmd.trim(),
      args: mcpArgs.split(/\s+/).filter(Boolean),
    });
    setMcpId('');
    setMcpCmd('');
    setMcpArgs('');
  };

  return (
    <dialog ref={ref} className="studio-dialog" aria-labelledby="settings-title" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="dialog-head">
          <h2 id="settings-title">إعدادات محرك الشات وMCP</h2>
          <button type="button" className="btn btn-sm btn-icon btn-ghost" onClick={onClose} aria-label="إغلاق">
            <X size={15} aria-hidden="true" />
          </button>
        </div>
        <div className="dialog-body">
          {presets.length > 0 ? (
            <div className="form-field">
              <label>قوالب التبديل السريع (Presets)</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {presets.map((p) => {
                  const active =
                    draft.engine === p.engine &&
                    (p.engine === 'local-studio' ||
                      (p.engine === 'opencode' && draft.opencodeUrl === p.baseUrl) ||
                      (p.engine === 'vercel-ai' && draft.provider === p.provider && draft.baseUrl === p.baseUrl));
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                      onClick={() => applyPreset(p)}
                      title={p.note}
                    >
                      <span dir="ltr">{p.label}</span>
                    </button>
                  );
                })}
              </div>
              <span className="form-hint">
                كل الأوضاع تحقن تلقائياً <code dir="ltr">STUDIO_CONSTITUTION.md</code> + <code dir="ltr">SKILL.md</code> + <code dir="ltr">studio_preflight</code>.
              </span>
            </div>
          ) : null}

          <div className="form-field">
            <label htmlFor="engine-select">محرك الوكيل (AI Engine)</label>
            <select
              id="engine-select"
              className="select-input"
              value={draft.engine}
              onChange={(e) => setDraft({ ...draft, engine: e.target.value as StudioSettings['engine'] })}
            >
              <option value="local-studio">Local Studio MCP Agent (مجاني 100% بدون API)</option>
              <option value="vercel-ai">Vercel AI SDK (Gemini / OpenRouter / Groq / GitHub / Ollama / LM Studio)</option>
              <option value="opencode">OpenCode SDK (@opencode-ai/sdk — opencode.exe)</option>
            </select>
          </div>

          {draft.engine === 'vercel-ai' ? (
            <>
              <div className="form-field">
                <label htmlFor="provider-select">المزوّد (Provider)</label>
                <select
                  id="provider-select"
                  className="select-input"
                  value={draft.provider}
                  onChange={(e) => setDraft({ ...draft, provider: e.target.value as StudioSettings['provider'] })}
                >
                  <option value="openai">OpenAI {providersAvailable.openai ? '(env ready)' : ''}</option>
                  <option value="google">Google Gemini {providersAvailable.google ? '(env ready)' : ''}</option>
                  <option value="anthropic">Anthropic Claude {providersAvailable.anthropic ? '(env ready)' : ''}</option>
                  <option value="openai-compatible">OpenAI-Compatible (OpenRouter / Groq / GitHub / Ollama / LM Studio)</option>
                </select>
              </div>
              <div className="form-field">
                <label htmlFor="model-input">اسم الموديل (Model ID)</label>
                <input
                  id="model-input"
                  className="text-input mono"
                  value={draft.model}
                  onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                  placeholder="gemini-2.5-flash / llama-3.3-70b-versatile / qwen2.5:7b"
                />
              </div>
              <div className="form-field">
                <label htmlFor="baseurl-input">Base URL (اختياري للمزود المتوافق)</label>
                <input
                  id="baseurl-input"
                  className="text-input mono"
                  value={draft.baseUrl}
                  onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                  placeholder="http://127.0.0.1:11434/v1"
                />
              </div>
              <div className="form-field">
                <label htmlFor="apikey-input">مفتاح API (اختياري — الأفضل عبر متغير البيئة)</label>
                <input
                  id="apikey-input"
                  type="password"
                  className="text-input mono"
                  value={draft.apiKey}
                  onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                  placeholder="يُحفظ في ذاكرة المتصفح الحالية فقط"
                  autoComplete="off"
                />
              </div>
            </>
          ) : null}

          {draft.engine === 'opencode' ? (
            <div className="form-field">
              <label htmlFor="opencode-url-input">رابط سيرفر OpenCode المحلي (opencode.exe)</label>
              <input
                id="opencode-url-input"
                className="text-input mono"
                value={draft.opencodeUrl}
                onChange={(e) => setDraft({ ...draft, opencodeUrl: e.target.value })}
                placeholder="http://127.0.0.1:4096"
              />
            </div>
          ) : null}

          <hr style={{ border: 0, borderTop: '1px solid var(--border-subtle)', marginBlock: 16 }} />
          <h3 style={{ marginTop: 0, fontSize: '0.88rem' }}>ربط خادم MCP إضافي</h3>
          <p className="form-hint" style={{ marginTop: 0 }}>
            يُحفظ في <code dir="ltr">studio-panel/mcp.servers.json</code> ويُفعّل مباشرةً.
          </p>
          <div className="form-field">
            <label htmlFor="mcp-id-input">معرّف الخادم</label>
            <input id="mcp-id-input" className="text-input mono" value={mcpId} onChange={(e) => setMcpId(e.target.value)} placeholder="my-extra-mcp" />
          </div>
          <div className="form-field">
            <label htmlFor="mcp-cmd-input">الأمر (Command)</label>
            <input id="mcp-cmd-input" className="text-input mono" value={mcpCmd} onChange={(e) => setMcpCmd(e.target.value)} placeholder="node" />
          </div>
          <div className="form-field">
            <label htmlFor="mcp-args-input">المعاملات (Args)</label>
            <input id="mcp-args-input" className="text-input mono" value={mcpArgs} onChange={(e) => setMcpArgs(e.target.value)} placeholder="/path/to/server.js" />
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void addMcp()}>إضافة وربط MCP</button>
        </div>
        <div className="dialog-foot">
          <button type="button" className="btn" onClick={onClose}>إلغاء</button>
          <button type="submit" className="btn btn-primary">حفظ الإعدادات</button>
        </div>
      </form>
    </dialog>
  );
}

interface SaveTasteDialogProps {
  open: boolean;
  projectSlug: string;
  activeBrand: BrandProfileItem | null;
  onClose: () => void;
  onSaveTaste: (payload: {
    recipeName: string;
    description: string;
    lessonText: string;
    platform: 'ig_3_4' | 'ig_4_5' | 'reel_9_16' | 'yt_16_9';
  }) => Promise<void>;
}

export function SaveTasteDialog({
  open,
  projectSlug,
  activeBrand,
  onClose,
  onSaveTaste,
}: SaveTasteDialogProps) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const [recipeName, setRecipeName] = useState('custom_arabic_card');
  const [description, setDescription] = useState('Arabic RTL design recipe learned from Studio Panel');
  const [lessonText, setLessonText] = useState('');
  const [platform, setPlatform] = useState<'ig_3_4' | 'ig_4_5' | 'reel_9_16' | 'yt_16_9'>('ig_3_4');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveTaste({ recipeName: recipeName.trim(), description: description.trim(), lessonText: lessonText.trim(), platform });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog ref={ref} className="studio-dialog" aria-labelledby="taste-dialog-title" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="dialog-head">
          <h2 id="taste-dialog-title">حفظ التصميم كوصفة وتعلّم الذوق</h2>
          <button type="button" className="btn btn-sm btn-icon btn-ghost" onClick={onClose} aria-label="إغلاق">
            <X size={15} aria-hidden="true" />
          </button>
        </div>
        <div className="dialog-body">
          <p className="form-hint" style={{ marginTop: 0 }}>
            يشغّل بالتسلسل: <code dir="ltr">save_learned_recipe</code> + <code dir="ltr">memory_search_and_learn</code> +{' '}
            <code dir="ltr">sync_project_memory</code> (المشروع: <code dir="ltr">{projectSlug}</code>).
          </p>
          <div className="form-field">
            <label htmlFor="recipe-slug-input">اسم الوصفة (English slug)</label>
            <input
              id="recipe-slug-input"
              className="text-input mono"
              pattern="[a-zA-Z0-9_\-]{2,80}"
              value={recipeName}
              onChange={(e) => setRecipeName(e.target.value)}
              required
            />
          </div>
          <div className="form-field">
            <label htmlFor="recipe-platform-select">منصة التصميم</label>
            <select
              id="recipe-platform-select"
              className="select-input"
              value={platform}
              onChange={(e) => setPlatform(e.target.value as 'ig_3_4' | 'ig_4_5' | 'reel_9_16' | 'yt_16_9')}
            >
              <option value="ig_3_4">Instagram 3:4 (1080×1440)</option>
              <option value="ig_4_5">Instagram 4:5 (1080×1350)</option>
              <option value="reel_9_16">Reel 9:16 (1080×1920)</option>
              <option value="yt_16_9">YouTube 16:9 (1280×720)</option>
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="recipe-desc-input">وصف الوصفة</label>
            <input
              id="recipe-desc-input"
              className="text-input"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="form-field">
            <label htmlFor="recipe-taste-note">ملاحظات الذوق الفني (للبحث الدلالي بالعربي/الإنجليزي)</label>
            <textarea
              id="recipe-taste-note"
              className="textarea-input"
              value={lessonText}
              onChange={(e) => setLessonText(e.target.value)}
              placeholder={`مثال: باليتة ${activeBrand?.label || 'Dark Emerald Neon'} مع خط عربي عريض وظل ناعم...`}
            />
          </div>
        </div>
        <div className="dialog-foot">
          <button type="button" className="btn" onClick={onClose}>إلغاء</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'جارٍ الحفظ والتعلّم...' : 'حفظ وتعلّم الآن'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
