import { useEffect, useState } from 'react';
import { X, Download, Loader2 } from 'lucide-react';
import type { ExportFormat, ExportOptions } from '../types';

interface ExportModalProps {
  isOpen: boolean;
  translatedCount: number;
  currentPageNumber: number;
  currentPageTranslated: boolean;
  defaultFontSizePt: number;
  isExporting: boolean;
  exportProgress: string;
  onExport: (options: ExportOptions) => void;
  onClose: () => void;
}

const FORMAT_OPTIONS: Array<{ value: ExportFormat; title: string; desc: string }> = [
  {
    value: 'pdf-clean',
    title: 'PDF bản dịch tiếng Việt (.pdf)',
    desc: 'Trang A4 sạch 100% tiếng Việt, tự phân trang, có bảng biểu rõ ràng và không lẫn tiếng Anh.',
  },
  {
    value: 'pdf-split',
    title: 'PDF song song Gốc / Dịch (.pdf)',
    desc: 'Khổ ngang gồm trang PDF gốc bên trái và trang tiếng Việt sạch bên phải.',
  },
  {
    value: 'html',
    title: 'Tài liệu HTML in / chọn chữ (.html)',
    desc: 'Có thể tìm kiếm, sao chép từng đoạn tiếng Việt hoặc in thẳng ra PDF.',
  },
  {
    value: 'markdown',
    title: 'Markdown (.md)',
    desc: 'Giữ cấu trúc tiêu đề, danh sách và bảng gọn gàng.',
  },
  {
    value: 'txt',
    title: 'Văn bản thuần (.txt)',
    desc: 'Nội dung thuần túy, dễ dán sang Word / Google Docs.',
  },
  {
    value: 'json',
    title: 'Dữ liệu JSON (.json)',
    desc: 'Xuất cấu trúc dữ liệu từng mục theo trang.',
  },
];

export function ExportModal({
  isOpen,
  translatedCount,
  currentPageNumber,
  currentPageTranslated,
  defaultFontSizePt,
  isExporting,
  exportProgress,
  onExport,
  onClose,
}: ExportModalProps) {
  const [format, setFormat] = useState<ExportFormat>('pdf-clean');
  const [scope, setScope] = useState<'all-translated' | 'current'>(
    translatedCount > 0 ? 'all-translated' : 'current'
  );
  const [fontSizePt, setFontSizePt] = useState(defaultFontSizePt);
  const [includePageHeader, setIncludePageHeader] = useState(true);

  useEffect(() => {
    if (isOpen) {
      setScope(translatedCount > 0 ? 'all-translated' : 'current');
      setFontSizePt(defaultFontSizePt);
    }
  }, [isOpen, translatedCount, defaultFontSizePt]);

  if (!isOpen) return null;

  const canExport = scope === 'current' ? currentPageTranslated : translatedCount > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div className="w-full max-w-lg bg-white rounded-xl border border-slate-200 shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 id="export-modal-title" className="text-base font-semibold text-slate-900">
            Xuất file PDF bản dịch
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors disabled:opacity-40"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto workspace-scroll px-6 py-5 space-y-5">
          <div>
            <span className="block text-xs font-medium text-slate-700 mb-2">
              Phạm vi trang
            </span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setScope('all-translated')}
                className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                  scope === 'all-translated'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tất cả đã dịch ({translatedCount})
              </button>
              <button
                type="button"
                onClick={() => setScope('current')}
                className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                  scope === 'current'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Chỉ trang {currentPageNumber}
              </button>
            </div>
            {!canExport && (
              <p className="text-xs text-amber-700 mt-2">
                {scope === 'current'
                  ? `Trang ${currentPageNumber} chưa được dịch. Hãy dịch trang này trước khi xuất.`
                  : 'Chưa có trang nào được dịch xong.'}
              </p>
            )}
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-700 mb-2">
              Định dạng xuất
            </span>
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
              {FORMAT_OPTIONS.map((item) => (
                <label
                  key={item.value}
                  className={`flex items-start gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${
                    format === item.value ? 'bg-teal-50/70' : 'bg-white hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="export-format"
                    value={item.value}
                    checked={format === item.value}
                    onChange={() => setFormat(item.value)}
                    className="mt-1 text-teal-700 focus:ring-teal-700"
                  />
                  <div>
                    <div className="text-sm font-medium text-slate-900">{item.title}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{item.desc}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {(format === 'pdf-clean' || format === 'pdf-split' || format === 'html') && (
            <div className="space-y-3 pt-1">
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="font-medium text-slate-700">Cỡ chữ văn bản</span>
                  <span className="font-mono text-slate-500 tabular-nums">{fontSizePt} pt</span>
                </div>
                <input
                  type="range"
                  min={8.5}
                  max={13}
                  step={0.5}
                  value={fontSizePt}
                  onChange={(e) => setFontSizePt(Number(e.target.value))}
                  className="w-full accent-teal-700"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includePageHeader}
                  onChange={(e) => setIncludePageHeader(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                />
                Hiển thị dòng đánh dấu số trang gốc
              </label>
            </div>
          )}

          {isExporting && (
            <div className="flex items-center gap-2 text-xs text-teal-800 bg-teal-50 px-3 py-2 rounded-md">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{exportProgress || 'Đang tạo file tải xuống...'}</span>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-end gap-2.5 bg-slate-50/50">
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200/70 rounded-md transition-colors disabled:opacity-40 whitespace-nowrap"
          >
            Đóng
          </button>
          <button
            type="button"
            disabled={!canExport || isExporting}
            onClick={() => onExport({ format, scope, fontSizePt, includePageHeader })}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {isExporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            Tải xuống
          </button>
        </div>
      </div>
    </div>
  );
}
