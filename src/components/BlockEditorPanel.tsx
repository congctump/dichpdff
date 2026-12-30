import { useState } from 'react';
import { Copy, Check, Trash2, Plus, X, ArrowUp, ArrowDown } from 'lucide-react';
import type { SectionType, TranslatedSection } from '../types';

interface BlockEditorPanelProps {
  pageNumber: number;
  summary?: string;
  detectedLanguage?: string;
  modelUsed?: string;
  sections: TranslatedSection[];
  selectedSectionId: string | null;
  onSelectSection: (id: string | null) => void;
  onUpdateSection: (id: string, patch: Partial<TranslatedSection>) => void;
  onMoveSection: (id: string, direction: -1 | 1) => void;
  onDeleteSection: (id: string) => void;
  onAddSection: () => void;
  onClose?: () => void;
}

const SECTION_TYPE_LABELS: Record<SectionType, string> = {
  meta: 'Thông tin đầu/cuối trang',
  heading: 'Tiêu đề chính',
  subheading: 'Tiêu đề mục',
  paragraph: 'Đoạn văn',
  list: 'Danh sách',
  quote: 'Trích dẫn / Ghi chú',
  table: 'Bảng dữ liệu',
  image: 'Hình ảnh / Biểu đồ',
  caption: 'Chú thích ảnh/bảng',
};

function formatSectionAsText(s: TranslatedSection): string {
  if (s.type === 'table' && s.rows?.length) {
    const tableLines = s.rows.map((r) => r.join(' | ')).join('\n');
    return s.text ? `${s.text}\n${tableLines}` : tableLines;
  }
  return s.text;
}

export function BlockEditorPanel({
  pageNumber,
  summary,
  detectedLanguage,
  modelUsed,
  sections,
  selectedSectionId,
  onSelectSection,
  onUpdateSection,
  onMoveSection,
  onDeleteSection,
  onAddSection,
  onClose,
}: BlockEditorPanelProps) {
  const [copiedAll, setCopiedAll] = useState(false);

  const selectedIndex = sections.findIndex((s) => s.id === selectedSectionId);
  const selected = selectedIndex >= 0 ? sections[selectedIndex] : null;

  const handleCopyAll = async () => {
    const text = sections.map(formatSectionAsText).filter(Boolean).join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <aside className="w-full lg:w-[340px] shrink-0 bg-white border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col h-full min-h-0">
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 truncate">
            Biên tập trang {pageNumber}
          </h2>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5 tabular-nums">
            <span>{sections.length} mục</span>
            {detectedLanguage && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">{detectedLanguage}</span>
              </>
            )}
            {modelUsed && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono truncate max-w-[120px]">{modelUsed}</span>
              </>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {sections.length > 0 && (
            <button
              type="button"
              onClick={handleCopyAll}
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
              title="Sao chép toàn bộ trang"
              aria-label="Sao chép toàn bộ trang"
            >
              {copiedAll ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={onAddSection}
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
            title="Thêm mục mới"
            aria-label="Thêm mục mới"
          >
            <Plus className="w-4 h-4" />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors lg:hidden"
              aria-label="Đóng bảng biên tập"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {summary && (
        <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/70">
          <p className="text-xs text-slate-600 leading-relaxed">{summary}</p>
        </div>
      )}

      <div className="flex-1 overflow-y-auto workspace-scroll divide-y divide-slate-100">
        {selected ? (
          <div className="p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onSelectSection(null)}
                className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap"
              >
                ← Danh sách ({sections.length})
              </button>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={selectedIndex <= 0}
                  onClick={() => onMoveSection(selected.id, -1)}
                  className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded disabled:opacity-35"
                  title="Đưa lên trên"
                  aria-label="Đưa lên trên"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={selectedIndex >= sections.length - 1}
                  onClick={() => onMoveSection(selected.id, 1)}
                  className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded disabled:opacity-35"
                  title="Đưa xuống dưới"
                  aria-label="Đưa xuống dưới"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDeleteSection(selected.id);
                    onSelectSection(null);
                  }}
                  className="inline-flex items-center gap-1 text-xs text-red-700 hover:text-red-800 px-1.5 py-1 rounded hover:bg-red-50 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="section-type-select"
                className="block text-xs font-medium text-slate-600 mb-1"
              >
                Loại mục
              </label>
              <select
                id="section-type-select"
                value={selected.type}
                onChange={(e) =>
                  onUpdateSection(selected.id, { type: e.target.value as SectionType })
                }
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-teal-700"
              >
                {Object.entries(SECTION_TYPE_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            {selected.type === 'image' && selected.imageDataUrl && (
              <div className="rounded border border-slate-200 bg-slate-50 p-2 flex justify-center">
                <img
                  src={selected.imageDataUrl}
                  alt={selected.text || 'Xem trước hình ảnh'}
                  className="max-w-full max-h-44 object-contain rounded-[2px]"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="section-text-input"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                {selected.type === 'table'
                  ? 'Tiêu đề / chú thích bảng'
                  : selected.type === 'image'
                    ? 'Chú thích hình ảnh (tiếng Việt)'
                    : 'Nội dung tiếng Việt'}
              </label>
              <textarea
                id="section-text-input"
                value={selected.text}
                onChange={(e) => onUpdateSection(selected.id, { text: e.target.value })}
                rows={selected.type === 'table' || selected.type === 'image' ? 3 : 9}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 leading-relaxed focus:outline-none focus:ring-2 focus:ring-teal-700/25 focus:border-teal-700"
              />
            </div>

            {selected.type === 'table' && selected.rows && (
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-600">
                  Ô bảng ({selected.rows.length} dòng) — mỗi dòng cách nhau bằng dấu |
                </span>
                <textarea
                  value={selected.rows.map((r) => r.join(' | ')).join('\n')}
                  onChange={(e) => {
                    const nextRows = e.target.value
                      .split('\n')
                      .map((line) => line.split('|').map((cell) => cell.trim()));
                    onUpdateSection(selected.id, { rows: nextRows });
                  }}
                  rows={6}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono text-slate-900 leading-relaxed focus:outline-none focus:border-teal-700"
                />
              </div>
            )}
          </div>
        ) : sections.length === 0 ? (
          <div className="p-6 text-center">
            <p className="text-sm text-slate-600">
              Trang này chưa có nội dung dịch.
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Nhấn &ldquo;Dịch trang này&rdquo; để AI dịch thành trang PDF tiếng Việt hoàn chỉnh.
            </p>
          </div>
        ) : (
          sections.map((sec, idx) => (
            <button
              key={sec.id}
              type="button"
              onClick={() => onSelectSection(sec.id)}
              className="w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors"
            >
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mb-1 tabular-nums">
                <span>#{idx + 1}</span>
                <span aria-hidden="true">·</span>
                <span>{SECTION_TYPE_LABELS[sec.type]}</span>
              </div>
              <p className="text-sm text-slate-900 leading-snug line-clamp-3">
                {sec.text ||
                  (sec.rows
                    ? `Bảng (${sec.rows.length} dòng)`
                    : sec.type === 'image'
                      ? 'Hình ảnh minh họa'
                      : '')}
              </p>
            </button>
          ))
        )}
      </div>
    </aside>
  );
}
