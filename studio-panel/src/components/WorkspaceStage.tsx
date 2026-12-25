import { Eye, ExternalLink, RefreshCw, Sparkles, Monitor } from 'lucide-react';

interface WorkspaceStageProps {
  viewMode: 'editor' | 'preview';
  onViewModeChange: (mode: 'editor' | 'preview') => void;
  rendererMode: 'auto' | 'webgl';
  onRendererModeChange: (mode: 'auto' | 'webgl') => void;
  previewImage: string | null;
  previewMeta: { width?: number; height?: number; error?: string; hint?: string } | null;
  loadingPreview: boolean;
  onRefreshPreview: () => void;
  webAvailable: boolean;
  iframeKey: number;
  onReloadEditor: () => void;
}

export function WorkspaceStage({
  viewMode,
  onViewModeChange,
  rendererMode,
  onRendererModeChange,
  previewImage,
  previewMeta,
  loadingPreview,
  onRefreshPreview,
  webAvailable,
  iframeKey,
  onReloadEditor,
}: WorkspaceStageProps) {
  const editorSrc = rendererMode === 'webgl' ? '/photocraft/?webgl' : '/photocraft/';

  return (
    <main className="workspace-stage" id="workspace-main">
      <div className="stage-bar" role="toolbar" aria-label="أدوات مساحة العمل">
        <div className="toolbar-group" role="group" aria-label="وضع العرض">
          <button
            type="button"
            className="btn btn-sm"
            aria-pressed={viewMode === 'editor'}
            onClick={() => onViewModeChange('editor')}
          >
            <Monitor size={14} aria-hidden="true" />
            <span>محرر PhotoCraft Web</span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-pressed={viewMode === 'preview'}
            onClick={() => {
              onViewModeChange('preview');
              if (!previewImage) onRefreshPreview();
            }}
          >
            <Eye size={14} aria-hidden="true" />
            <span>معاينة MCP (get_preview)</span>
          </button>
        </div>

        <div className="toolbar-group" role="group" aria-label="خيارات المحرر">
          {viewMode === 'editor' ? (
            <>
              <button
                type="button"
                className="btn btn-sm"
                aria-pressed={rendererMode === 'webgl'}
                onClick={() => onRendererModeChange(rendererMode === 'webgl' ? 'auto' : 'webgl')}
                title="تبديل وضع WebGL2 للتوافق الأعلى"
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>{rendererMode === 'webgl' ? 'WebGL2 مفعّل' : 'تلقائي (WebGPU/WebGL2)'}</span>
              </button>
              <button
                type="button"
                className="btn btn-sm btn-icon"
                onClick={onReloadEditor}
                aria-label="إعادة تحميل محرر PhotoCraft Web"
                title="إعادة تحميل المحرر"
              >
                <RefreshCw size={14} aria-hidden="true" />
              </button>
              <a
                className="btn btn-sm btn-icon"
                href={editorSrc}
                target="_blank"
                rel="noreferrer"
                aria-label="فتح المحرر في تبويب مستقل"
                title="فتح في تبويب مستقل"
              >
                <ExternalLink size={14} aria-hidden="true" />
              </a>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={onRefreshPreview}
              disabled={loadingPreview}
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>{loadingPreview ? 'جارٍ التحديث...' : 'تحديث المعاينة'}</span>
            </button>
          )}
        </div>
      </div>

      {viewMode === 'editor' ? (
        <div className="iframe-container">
          {webAvailable ? (
            <iframe
              key={`${iframeKey}-${rendererMode}`}
              className="photocraft-iframe"
              src={editorSrc}
              title="محرر PhotoCraft Web التفاعلي"
              sandbox="allow-scripts allow-same-origin allow-downloads allow-popups"
              allow="fullscreen; clipboard-read; clipboard-write"
              allowFullScreen
            />
          ) : (
            <div className="preview-pane">
              <div className="empty-state">
                <h2>حزمة PhotoCraft Web غير موجودة</h2>
                <p>
                  شغّل <code dir="ltr">bash scripts/setup-remote-linux.sh</code> لتنزيل الملفات داخل{' '}
                  <code dir="ltr">.local-web/</code> ثم أعد تحميل الصفحة.
                </p>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="preview-pane">
          {previewImage ? (
            <>
              <img
                className="preview-img"
                src={`data:image/png;base64,${previewImage}`}
                alt="معاينة الكانفس الحالية من خادم PhotoCraft MCP"
              />
              {previewMeta?.width && previewMeta?.height ? (
                <div className="badge sky mono">
                  {previewMeta.width} × {previewMeta.height} px
                </div>
              ) : null}
            </>
          ) : (
            <div className="empty-state">
              <h2 style={{ marginTop: 0 }}>لا توجد معاينة جاهزة من MCP</h2>
              <p>
                {previewMeta?.error
                  ? previewMeta.error
                  : 'اضغط "تحديث المعاينة" لسحب أحدث صورة من مستند PhotoCraft المفتوح.'}
              </p>
              {previewMeta?.hint ? <p className="form-hint">{previewMeta.hint}</p> : null}
              <button
                type="button"
                className="btn btn-primary"
                onClick={onRefreshPreview}
                disabled={loadingPreview}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>طلب get_preview الآن</span>
              </button>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
