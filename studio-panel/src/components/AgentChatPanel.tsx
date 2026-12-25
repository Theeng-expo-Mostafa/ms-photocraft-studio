import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';
import {
  BookmarkPlus,
  Download,
  FileCode2,
  FolderDown,
  ImagePlus,
  Send,
  Settings,
  Upload,
  X,
} from 'lucide-react';
import type { ChatMessage, ReferenceAnalysis, StudioSettings } from '../types';

interface AgentChatPanelProps {
  messages: ChatMessage[];
  sending: boolean;
  settings: StudioSettings;
  activeBrandLabel: string;
  projectSlug: string;
  onProjectSlugChange: (slug: string) => void;
  designMd: string;
  onSaveDesignMd: (slug: string, content: string) => Promise<void>;
  referenceAnalysis: ReferenceAnalysis | null;
  analyzingRef: boolean;
  onUploadReference: (file: File) => Promise<void>;
  onClearReference: () => void;
  onSendMessage: (text: string) => Promise<void>;
  onImportMessages: (messages: ChatMessage[]) => void;
  onSaveChatToProject: () => Promise<void>;
  onOpenSettings: () => void;
  onOpenSaveTaste: () => void;
  onNotify: (msg: string, tone?: 'ok' | 'error' | 'info') => void;
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function AgentChatPanel({
  messages,
  sending,
  settings,
  activeBrandLabel,
  projectSlug,
  onProjectSlugChange,
  designMd,
  onSaveDesignMd,
  referenceAnalysis,
  analyzingRef,
  onUploadReference,
  onClearReference,
  onSendMessage,
  onImportMessages,
  onSaveChatToProject,
  onOpenSettings,
  onOpenSaveTaste,
  onNotify,
}: AgentChatPanelProps) {
  const [draft, setDraft] = useState('');
  const [designOpen, setDesignOpen] = useState(false);
  const [designDraft, setDesignDraft] = useState(designMd);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importChatRef = useRef<HTMLInputElement | null>(null);
  const designDialogRef = useRef<HTMLDialogElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDesignDraft(designMd);
  }, [designMd]);

  useEffect(() => {
    const dlg = designDialogRef.current;
    if (!dlg) return;
    if (designOpen && !dlg.open) dlg.showModal();
    if (!designOpen && dlg.open) dlg.close();
  }, [designOpen]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const submitCurrent = async () => {
    const txt = draft.trim();
    if (!txt || sending) return;
    setDraft('');
    await onSendMessage(txt);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await submitCurrent();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitCurrent();
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await onUploadReference(file);
  };

  const handleExportJson = () => {
    const payload = {
      schema_version: 1,
      projectSlug,
      exported_at: new Date().toISOString(),
      messages,
    };
    triggerDownload(`chat-${projectSlug}.json`, `${JSON.stringify(payload, null, 2)}\n`, 'application/json');
    onNotify('تم تصدير المحادثة بصيغة JSON', 'ok');
  };

  const handleExportMd = () => {
    const lines = [
      `# Studio Chat History — ${projectSlug}`,
      '',
      `> Exported: ${new Date().toISOString()}`,
      '',
      ...messages.map((m) => `### ${m.role === 'user' ? 'User' : 'Assistant'} (${m.timestamp})\n\n${m.content}\n`),
    ];
    triggerDownload(`chat-${projectSlug}.md`, lines.join('\n'), 'text/markdown;charset=utf-8');
    onNotify('تم تصدير المحادثة بصيغة Markdown', 'ok');
  };

  const handleImportJson = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { messages?: unknown[] } | unknown[];
      const rawList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.messages) ? parsed.messages : []);
      const valid: ChatMessage[] = rawList
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .map((item, idx) => ({
          id: String(item.id || `imp-${Date.now()}-${idx}`),
          role: (item.role === 'user' ? 'user' : 'assistant') as ChatMessage['role'],
          content: String(item.content || ''),
          timestamp: String(item.timestamp || new Date().toISOString()),
        }))
        .filter((m) => m.content.trim().length > 0);
      if (valid.length === 0) throw new Error('لا توجد رسائل صالحة داخل الملف');
      onImportMessages(valid);
      onNotify(`تم استيراد ${valid.length} رسالة بنجاح`, 'ok');
    } catch (err) {
      onNotify(`فشل استيراد المحادثة: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleSaveDesign = async (e: FormEvent) => {
    e.preventDefault();
    await onSaveDesignMd(projectSlug, designDraft);
    setDesignOpen(false);
  };

  const engineLabel =
    settings.engine === 'vercel-ai'
      ? `Vercel AI (${settings.provider}${settings.model ? ` · ${settings.model}` : ''})`
      : settings.engine === 'opencode'
        ? `OpenCode (${settings.opencodeUrl})`
        : 'Local MCP (مجاني · بدون API)';

  return (
    <aside className="drawer-panel drawer-end" aria-label="شات الوكيل الذكي">
      <div className="drawer-header">
        <div style={{ minInlineSize: 0 }}>
          <h2 className="drawer-title">شات الوكيل المدمج</h2>
          <span className="form-hint" dir="ltr">{engineLabel}</span>
        </div>
        <button
          type="button"
          className="btn btn-sm btn-icon"
          onClick={onOpenSettings}
          aria-label="إعدادات محرك الشات والمزود"
          title="تبديل المحرك / القوالب الجاهزة"
        >
          <Settings size={14} aria-hidden="true" />
        </button>
      </div>

      <div style={{ padding: '8px 12px', borderBlockEnd: '1px solid var(--border-subtle)', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <span className="badge emerald" dir="auto">{activeBrandLabel}</span>
          <span className="badge sky mono">{projectSlug}</span>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button type="button" className="btn btn-sm btn-icon" onClick={handleExportJson} title="تصدير الشات JSON" aria-label="تصدير الشات بصيغة JSON">
            <Download size={13} aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-sm btn-icon" onClick={handleExportMd} title="تصدير الشات Markdown" aria-label="تصدير الشات بصيغة Markdown">
            <FileCode2 size={13} aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-sm btn-icon" onClick={() => importChatRef.current?.click()} title="استيراد شات JSON" aria-label="استيراد محادثة JSON">
            <Upload size={13} aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-sm btn-icon" onClick={() => void onSaveChatToProject()} title="حفظ الشات في مجلد المشروع (chat_history.json)" aria-label="حفظ المحادثة في المشروع">
            <FolderDown size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      <input
        ref={importChatRef}
        type="file"
        accept=".json,application/json"
        className="visually-hidden"
        onChange={handleImportJson}
        aria-label="ملف استيراد المحادثة JSON"
      />

      <div className="chat-messages" role="log" aria-live="polite" aria-label="سجل المحادثة">
        {messages.map((m) => (
          <div key={m.id} className={`chat-bubble ${m.role}`} dir="auto">
            <div>{m.content}</div>
            {m.warning ? <div className="chat-warning">{m.warning}</div> : null}
            {m.preflightSummary?.ok ? (
              <div className="item-meta" style={{ marginTop: 6 }}>
                <span className="badge sky mono">
                  preflight: {m.preflightSummary.mcpToolsCount || 0}T / {m.preflightSummary.recipesCount || 0}R
                </span>
              </div>
            ) : null}
            {m.toolTrace && m.toolTrace.length > 0 ? (
              <div className="item-meta" style={{ marginTop: 6 }}>
                {m.toolTrace.map((tr, i) => (
                  <span key={`${m.id}-tr-${i}`} className={`badge ${tr.ok ? 'emerald' : ''} mono`}>
                    {tr.tool} {tr.ok ? '✓' : '✕'}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ))}
        <div ref={endRef} />
      </div>

      {referenceAnalysis?.palette_60_30_10 ? (
        <div className="chat-ref-banner" role="region" aria-label="نتائج تحليل صورة المرجع">
          <div className="item-card-head">
            <strong>تحليل Reference جاهز</strong>
            <button
              type="button"
              className="btn btn-sm btn-icon btn-ghost"
              onClick={onClearReference}
              aria-label="إزالة تحليل صورة المرجع"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
          <div className="swatch-row">
            <div style={{ background: referenceAnalysis.palette_60_30_10.primary_60 }} />
            <div style={{ background: referenceAnalysis.palette_60_30_10.secondary_30 }} />
            <div style={{ background: referenceAnalysis.palette_60_30_10.accent_10 }} />
          </div>
          <div className="item-meta mono" style={{ fontSize: '0.66rem' }}>
            <span>60% {referenceAnalysis.palette_60_30_10.primary_60}</span>
            <span>30% {referenceAnalysis.palette_60_30_10.secondary_30}</span>
            <span>10% {referenceAnalysis.palette_60_30_10.accent_10}</span>
          </div>
          {referenceAnalysis.ocr?.ok ? (
            <div className="form-hint" dir="auto">
              OCR ({referenceAnalysis.ocr.line_count || 0} سطر):{' '}
              {(referenceAnalysis.ocr.full_text || '—').slice(0, 110)}
            </div>
          ) : null}
        </div>
      ) : null}

      <form className="chat-composer" onSubmit={handleSubmit}>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="visually-hidden"
          onChange={handleFileChange}
          aria-label="اختيار صورة مرجعية للتحليل"
        />

        <div className="chat-actions-row">
          <button
            type="button"
            className="btn btn-sm"
            disabled={analyzingRef}
            onClick={() => fileInputRef.current?.click()}
          >
            <ImagePlus size={13} aria-hidden="true" />
            <span>{analyzingRef ? 'جارٍ التحليل...' : 'إرفاق Reference'}</span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setDesignOpen(true)}
          >
            <FileCode2 size={13} aria-hidden="true" />
            <span>DESIGN.md</span>
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={onOpenSaveTaste}
          >
            <BookmarkPlus size={13} aria-hidden="true" />
            <span>حفظ التصميم كوصفة وتعلّم الذوق</span>
          </button>
        </div>

        <label htmlFor="chat-draft-input" className="visually-hidden">
          رسالتك إلى وكيل التصميم
        </label>
        <textarea
          id="chat-draft-input"
          className="textarea-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="اكتب طلبك بالعربية أو الإنجليزية... (Enter للإرسال)"
        />
        <button type="submit" className="btn btn-primary" disabled={sending || !draft.trim()}>
          <Send size={14} aria-hidden="true" />
          <span>{sending ? 'جارٍ التنفيذ...' : 'إرسال'}</span>
        </button>
      </form>

      <dialog
        ref={designDialogRef}
        className="studio-dialog"
        aria-labelledby="design-dialog-title"
        onClose={() => setDesignOpen(false)}
      >
        <form onSubmit={handleSaveDesign}>
          <div className="dialog-head">
            <h2 id="design-dialog-title">إرفاق / تعديل DESIGN.md</h2>
            <button
              type="button"
              className="btn btn-sm btn-icon btn-ghost"
              onClick={() => setDesignOpen(false)}
              aria-label="إغلاق"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
          <div className="dialog-body">
            <div className="form-field">
              <label htmlFor="project-slug-input">اسم مجلد المشروع (slug)</label>
              <input
                id="project-slug-input"
                className="text-input mono"
                value={projectSlug}
                onChange={(e) => onProjectSlugChange(e.target.value)}
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="design-md-textarea">محتوى DESIGN.md</label>
              <textarea
                id="design-md-textarea"
                className="textarea-input mono"
                style={{ minBlockSize: 220 }}
                value={designDraft}
                onChange={(e) => setDesignDraft(e.target.value)}
                placeholder="# DESIGN — Project Title..."
              />
            </div>
          </div>
          <div className="dialog-foot">
            <button type="button" className="btn" onClick={() => setDesignOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary">حفظ في المشروع</button>
          </div>
        </form>
      </dialog>
    </aside>
  );
}
