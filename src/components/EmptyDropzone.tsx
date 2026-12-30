import { useRef, useState } from 'react';
import { Upload, FileText, SlidersHorizontal, Download, FolderOpen, Trash2 } from 'lucide-react';
import type { AiSettings } from '../types';
import type { SavedProjectSummary } from '../utils/historyStore';
import { formatSavedTime } from '../utils/historyStore';

interface EmptyDropzoneProps {
  isLoadingPdf: boolean;
  loadingProgress: string;
  aiSettings: AiSettings;
  savedProjects: SavedProjectSummary[];
  onSelectFile: (file: File) => void;
  onOpenSettings: () => void;
  onOpenProject: (docId: string) => void;
  onDeleteProject: (docId: string) => void;
}

export function EmptyDropzone({
  isLoadingPdf,
  loadingProgress,
  aiSettings,
  savedProjects,
  onSelectFile,
  onOpenSettings,
  onOpenProject,
  onDeleteProject,
}: EmptyDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))) {
      onSelectFile(file);
    }
  };

  return (
    <main className="flex-1 flex flex-col justify-center items-center px-6 py-12 overflow-y-auto workspace-scroll">
      <div className="w-full max-w-4xl space-y-10">
        <div className="space-y-3 max-w-2xl">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 text-balance">
            Dịch từng trang tài liệu PDF thành file PDF tiếng Việt sạch
          </h1>
          <p className="text-base text-slate-600 leading-relaxed">
            Tải lên file PDF gốc (kể cả tài liệu quét ảnh, bài báo y khoa, slide). AI dịch đầy đủ 100% nội dung từng trang sang trang PDF tiếng Việt mới rõ ràng, tự phân trang, giữ lại hình ảnh/biểu đồ và bảng biểu.
          </p>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`w-full rounded-xl border-2 border-dashed bg-white px-6 py-14 text-center transition-colors ${
            dragging
              ? 'border-teal-600 bg-teal-50/40'
              : 'border-slate-300 hover:border-slate-400'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onSelectFile(file);
              e.target.value = '';
            }}
            className="hidden"
          />

          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-lg bg-slate-100 text-teal-700">
            <Upload className="h-6 w-6" />
          </div>

          {isLoadingPdf ? (
            <div className="space-y-1.5">
              <p className="text-base font-semibold text-slate-900">Đang nạp tài liệu PDF...</p>
              <p className="text-sm text-slate-500 tabular-nums">{loadingProgress}</p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1">
                <p className="text-base font-semibold text-slate-900">
                  Kéo thả file PDF vào đây hoặc chọn từ máy tính
                </p>
                <p className="text-sm text-slate-500">
                  Tiến trình dịch được tự động lưu trên trình duyệt · Hỗ trợ PDF văn bản và PDF scan
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-teal-800 transition-colors whitespace-nowrap"
                >
                  <FileText className="h-4 w-4" />
                  Chọn file PDF
                </button>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  <SlidersHorizontal className="h-4 w-4" />
                  Cấu hình AI
                </button>
              </div>
              <p className="text-xs text-slate-500 tabular-nums">
                Đang chọn: {aiSettings.provider === 'gemini' ? 'Gemini mặc định' : 'API URL tùy chỉnh'} ·{' '}
                <span className="font-mono">{aiSettings.modelName || 'gemini-helium'}</span> · Đích: {aiSettings.targetLang}
              </p>
            </div>
          )}
        </div>

        {savedProjects.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Tiến trình đã lưu gần đây
            </h2>
            <div className="rounded-xl bg-white border border-slate-200 divide-y divide-slate-100 overflow-hidden">
              {savedProjects.slice(0, 5).map((item) => (
                <div
                  key={item.docId}
                  className="px-4 py-3 flex items-center gap-3.5 hover:bg-slate-50/80 transition-colors"
                >
                  <div className="w-10 h-12 shrink-0 rounded border border-slate-200 bg-white overflow-hidden">
                    {item.coverThumbnailUrl && (
                      <img
                        src={item.coverThumbnailUrl}
                        alt={item.fileName}
                        className="w-full h-full object-cover object-top block"
                      />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      {item.fileName}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      Đã dịch {item.translatedCount}/{item.totalPages} trang · Trang {item.lastPage} · {formatSavedTime(item.updatedAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenProject(item.docId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100 transition-colors whitespace-nowrap"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Mở lại
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteProject(item.docId)}
                      className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                      title="Xóa bản lưu"
                      aria-label={`Xóa ${item.fileName}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-2 border-t border-slate-200">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <FileText className="w-4 h-4 text-teal-700 shrink-0" />
              Dịch từng trang sạch sẽ
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Xem đối chiếu song song trang gốc và trang PDF tiếng Việt đã dàn đẹp, sửa nhanh từng đoạn hoặc bảng dữ liệu.
            </p>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <SlidersHorizontal className="w-4 h-4 text-teal-700 shrink-0" />
              API URL &amp; Model tùy chọn
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Chạy sẵn Gemini qua máy chủ hoặc kết nối bất kỳ endpoint tương thích OpenAI nào có hỗ trợ ảnh.
            </p>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Download className="w-4 h-4 text-teal-700 shrink-0" />
              Xuất PDF tự phân trang
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Tải về PDF tiếng Việt khổ A4, PDF song song Gốc/Dịch, HTML in/chọn chữ, Markdown, TXT hoặc JSON.
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
