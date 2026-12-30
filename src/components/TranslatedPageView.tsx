import { Loader2, Languages } from 'lucide-react';
import type { TranslatedPageData, TranslatedSection } from '../types';

interface TranslatedPageViewProps {
  pageNumber: number;
  isTranslating: boolean;
  translation?: TranslatedPageData;
  fontSizePt: number;
  selectedSectionId: string | null;
  onSelectSection: (id: string) => void;
  onTranslatePage: () => void;
}

function renderSection(
  section: TranslatedSection,
  isSelected: boolean,
  onSelect: () => void
) {
  const baseClass = `w-full text-left rounded-md transition-colors cursor-pointer px-2 -mx-2 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 ${
    isSelected ? 'bg-teal-50/80 ring-1 ring-teal-700/35' : 'hover:bg-slate-50'
  }`;

  if (section.type === 'meta') {
    return (
      <button key={section.id} type="button" onClick={onSelect} className={baseClass}>
        <p className="text-[0.82em] text-slate-500 leading-relaxed whitespace-pre-wrap">
          {section.text}
        </p>
      </button>
    );
  }

  if (section.type === 'heading') {
    return (
      <button key={section.id} type="button" onClick={onSelect} className={baseClass}>
        <h2 className="text-[1.42em] font-bold text-slate-900 leading-snug tracking-tight whitespace-pre-wrap">
          {section.text}
        </h2>
      </button>
    );
  }

  if (section.type === 'subheading') {
    return (
      <button key={section.id} type="button" onClick={onSelect} className={`${baseClass} pt-2`}>
        <h3 className="text-[1.08em] font-semibold text-slate-900 leading-snug border-b border-slate-200 pb-1 whitespace-pre-wrap">
          {section.text}
        </h3>
      </button>
    );
  }

  if (section.type === 'list') {
    const items = section.text
      .split(/\r?\n/)
      .map((line) => line.replace(/^[-•*]\s*/, '').trim())
      .filter(Boolean);
    return (
      <button key={section.id} type="button" onClick={onSelect} className={baseClass}>
        <ul className="list-disc pl-5 space-y-1.5 text-slate-800 leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx} className="whitespace-pre-wrap">
              {item}
            </li>
          ))}
        </ul>
      </button>
    );
  }

  if (section.type === 'quote') {
    return (
      <button key={section.id} type="button" onClick={onSelect} className={baseClass}>
        <blockquote className="rounded-md bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-[0.95em] text-slate-700 leading-relaxed whitespace-pre-wrap">
          {section.text}
        </blockquote>
      </button>
    );
  }

  if (section.type === 'caption') {
    return (
      <button key={section.id} type="button" onClick={onSelect} className={baseClass}>
        <p className="text-[0.86em] italic text-slate-600 leading-relaxed whitespace-pre-wrap">
          {section.text}
        </p>
      </button>
    );
  }

  if (section.type === 'image') {
    if (!section.imageDataUrl) {
      return section.text ? (
        <button key={section.id} type="button" onClick={onSelect} className={baseClass}>
          <p className="text-[0.86em] italic text-slate-600 leading-relaxed whitespace-pre-wrap">
            {section.text}
          </p>
        </button>
      ) : null;
    }
    return (
      <figure
        key={section.id}
        role="button"
        tabIndex={0}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect();
          }
        }}
        className={`${baseClass} my-1 space-y-2`}
      >
        <div className="flex justify-center rounded border border-slate-200 bg-white p-2">
          <img
            src={section.imageDataUrl}
            alt={section.text || 'Hình minh họa từ PDF gốc'}
            className="max-w-full max-h-[420px] object-contain rounded-[2px]"
          />
        </div>
        {section.text && (
          <figcaption className="text-[0.84em] italic text-slate-600 text-center leading-relaxed whitespace-pre-wrap">
            {section.text}
          </figcaption>
        )}
      </figure>
    );
  }

  if (section.type === 'table' && section.rows && section.rows.length > 0) {
    const [headerRow, ...bodyRows] = section.rows;
    return (
      <div
        key={section.id}
        role="button"
        tabIndex={0}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect();
          }
        }}
        className={`${baseClass} space-y-2`}
      >
        {section.text && (
          <p className="text-[0.9em] font-semibold text-slate-800 whitespace-pre-wrap">
            {section.text}
          </p>
        )}
        <div className="overflow-x-auto rounded border border-slate-300">
          <table className="w-full border-collapse text-[0.84em] leading-snug">
            <thead>
              <tr className="bg-slate-100">
                {headerRow.map((cell, ci) => (
                  <th
                    key={ci}
                    className="border border-slate-200 px-2.5 py-1.5 text-left font-semibold text-slate-900"
                  >
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, ri) => (
                <tr key={ri} className={ri % 2 === 1 ? 'bg-slate-50/60' : 'bg-white'}>
                  {row.map((cell, ci) => (
                    <td
                      key={ci}
                      className="border border-slate-200 px-2.5 py-1.5 text-slate-700 align-top"
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <button key={section.id} type="button" onClick={onSelect} className={baseClass}>
      <p className="text-slate-800 leading-[1.68] whitespace-pre-wrap">
        {section.text}
      </p>
    </button>
  );
}

export function TranslatedPageView({
  pageNumber,
  isTranslating,
  translation,
  fontSizePt,
  selectedSectionId,
  onSelectSection,
  onTranslatePage,
}: TranslatedPageViewProps) {
  const fontPx = Math.round(fontSizePt * 1.333 * 10) / 10;

  return (
    <article
      className="w-full bg-white border border-slate-200 shadow-sm rounded-sm flex flex-col min-h-[560px]"
      style={{ fontSize: `${fontPx}px` }}
    >
      <div className="px-7 py-3 border-b border-slate-100 flex items-center justify-between gap-3 text-[12px] text-slate-500">
        <span className="font-medium text-slate-700">Bản dịch tiếng Việt · Trang {pageNumber}</span>
        {translation?.modelUsed && (
          <span className="font-mono text-[11px] text-slate-400 truncate max-w-[160px]">
            {translation.modelUsed}
          </span>
        )}
      </div>

      <div className="flex-1 px-7 sm:px-9 py-6 space-y-3.5">
        {isTranslating ? (
          <div className="py-24 flex flex-col items-center justify-center gap-3 text-slate-600 text-sm">
            <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
            <p>AI đang dịch trang {pageNumber} sang tiếng Việt sạch...</p>
          </div>
        ) : !translation || translation.sections.length === 0 ? (
          <div className="py-24 text-center space-y-3 text-sm">
            <p className="text-slate-600">
              Trang {pageNumber} chưa có bản dịch PDF.
            </p>
            <button
              type="button"
              onClick={onTranslatePage}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              <Languages className="w-3.5 h-3.5" />
              Dịch trang này
            </button>
          </div>
        ) : (
          translation.sections.map((section) =>
            renderSection(
              section,
              selectedSectionId === section.id,
              () => onSelectSection(section.id)
            )
          )
        )}
      </div>
    </article>
  );
}
