import { jsPDF } from 'jspdf';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { ExportOptions, PdfPageItem, TranslatedSection } from '../types';
import { renderPageToDataUrl } from './pdfEngine';

const FONT_FAMILY = '"Be Vietnam Pro", system-ui, -apple-system, sans-serif';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function baseFileName(originalName: string): string {
  return originalName.replace(/\.pdf$/i, '').trim() || 'tai-lieu';
}

function splitLongToken(
  ctx: CanvasRenderingContext2D,
  token: string,
  maxWidth: number
): string[] {
  if (ctx.measureText(token).width <= maxWidth) return [token];
  const parts: string[] = [];
  let buf = '';
  for (const ch of token) {
    const next = buf + ch;
    if (buf && ctx.measureText(next).width > maxWidth) {
      parts.push(buf);
      buf = ch;
    } else {
      buf = next;
    }
  }
  if (buf) parts.push(buf);
  return parts;
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const safeMax = Math.max(20, maxWidth);
  const result: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const trimmed = paragraph.trim();
    if (!trimmed) {
      result.push('');
      continue;
    }
    const tokens: string[] = [];
    for (const word of trimmed.split(/\s+/)) {
      tokens.push(...splitLongToken(ctx, word, safeMax));
    }
    let line = tokens[0] ?? '';
    for (let i = 1; i < tokens.length; i++) {
      const candidate = `${line} ${tokens[i]}`;
      if (ctx.measureText(candidate).width <= safeMax) {
        line = candidate;
      } else {
        result.push(line);
        line = tokens[i];
      }
    }
    if (line) result.push(line);
  }
  return result;
}

interface CanvasSheet {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  marginX: number;
  marginTop: number;
  marginBottom: number;
  y: number;
}

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

function isSafeImageDataUrl(url?: string): url is string {
  return typeof url === 'string' && SAFE_IMAGE_DATA_URL_RE.test(url);
}

async function preloadSectionImages(
  sections: TranslatedSection[]
): Promise<Map<string, HTMLImageElement>> {
  const map = new Map<string, HTMLImageElement>();
  const uniqueUrls = Array.from(
    new Set(
      sections
        .filter((s) => s.type === 'image' && isSafeImageDataUrl(s.imageDataUrl))
        .map((s) => s.imageDataUrl as string)
    )
  );
  await Promise.all(
    uniqueUrls.map(async (url) => {
      try {
        const img = await loadImageElement(url);
        map.set(url, img);
      } catch {
        // Skip unreadable image crop without aborting document export
      }
    })
  );
  return map;
}

/**
 * Renders structured Vietnamese sections onto one or more crisp high-DPI A4
 * Canvas sheets with automatic pagination so nothing ever clips or overlaps.
 */
function renderTranslatedSheetsForPage(params: {
  sourcePageNumber: number;
  sections: TranslatedSection[];
  fontSizePt: number;
  includePageHeader: boolean;
  preloadedImages: Map<string, HTMLImageElement>;
  sheetWidth?: number;
  sheetHeight?: number;
}): HTMLCanvasElement[] {
  const {
    sourcePageNumber,
    sections,
    fontSizePt,
    includePageHeader,
    preloadedImages,
    sheetWidth = 1240, // ~150 DPI A4 width
    sheetHeight = 1754, // ~150 DPI A4 height
  } = params;

  const pxScale = sheetWidth / 595; // pt -> canvas px
  const marginX = Math.round(48 * pxScale);
  const marginTop = Math.round(46 * pxScale);
  const marginBottom = Math.round(46 * pxScale);
  const contentWidth = sheetWidth - marginX * 2;
  const bodyPx = Math.round(fontSizePt * pxScale * 10) / 10;

  const sheets: CanvasSheet[] = [];

  const createSheet = (isContinuation: boolean): CanvasSheet => {
    const canvas = document.createElement('canvas');
    canvas.width = sheetWidth;
    canvas.height = sheetHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sheetWidth, sheetHeight);
    ctx.textBaseline = 'top';

    let y = marginTop;
    if (includePageHeader) {
      ctx.font = `500 ${Math.round(8.5 * pxScale)}px ${FONT_FAMILY}`;
      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'left';
      ctx.fillText(
        isContinuation
          ? `Trang gốc ${sourcePageNumber} (tiếp theo)`
          : `Trang gốc ${sourcePageNumber}`,
        marginX,
        y - Math.round(16 * pxScale)
      );

      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = Math.max(1, pxScale * 0.6);
      ctx.beginPath();
      ctx.moveTo(marginX, y + Math.round(2 * pxScale));
      ctx.lineTo(sheetWidth - marginX, y + Math.round(2 * pxScale));
      ctx.stroke();

      y += Math.round(16 * pxScale);
    }

    const sheet: CanvasSheet = {
      canvas,
      ctx,
      width: sheetWidth,
      height: sheetHeight,
      marginX,
      marginTop,
      marginBottom,
      y,
    };
    sheets.push(sheet);
    return sheet;
  };

  let current = createSheet(false);
  const maxY = () => current.height - current.marginBottom;

  const ensureSpace = (neededHeight: number) => {
    if (current.y + neededHeight > maxY() && current.y > current.marginTop + Math.round(30 * pxScale)) {
      current = createSheet(true);
    }
  };

  const drawTextStream = (
    text: string,
    opts: {
      fontPx: number;
      weight: number;
      color: string;
      lineHeight: number;
      xOffset?: number;
      width?: number;
      bulletPrefix?: string;
      gapAfter?: number;
      italic?: boolean;
      underlineColor?: string;
      quoteBg?: boolean;
    }
  ) => {
    const x = current.marginX + (opts.xOffset ?? 0);
    const w = opts.width ?? contentWidth - (opts.xOffset ?? 0);
    const linePx = opts.fontPx * opts.lineHeight;
    const style = opts.italic ? 'italic ' : '';

    current.ctx.font = `${style}${opts.weight} ${opts.fontPx}px ${FONT_FAMILY}`;
    const lines = wrapLines(current.ctx, text, w);
    const totalH = lines.length * linePx;

    // For short blocks (headings/quotes), keep together on the same sheet when possible
    if (opts.quoteBg) {
      const padX = Math.round(12 * pxScale);
      const padY = Math.round(9 * pxScale);
      const boxLines = wrapLines(current.ctx, text, w - padX * 2);
      const boxH = boxLines.length * linePx + padY * 2;
      ensureSpace(boxH);
      current.ctx.fillStyle = '#f8fafc';
      current.ctx.fillRect(x, current.y, w, boxH);
      current.ctx.strokeStyle = '#e2e8f0';
      current.ctx.lineWidth = Math.max(1, pxScale * 0.6);
      current.ctx.strokeRect(x, current.y, w, boxH);
      current.ctx.font = `${style}${opts.weight} ${opts.fontPx}px ${FONT_FAMILY}`;
      current.ctx.fillStyle = opts.color;
      current.ctx.textAlign = 'left';
      for (let i = 0; i < boxLines.length; i++) {
        current.ctx.fillText(boxLines[i], x + padX, current.y + padY + i * linePx);
      }
      current.y += boxH + (opts.gapAfter ?? Math.round(10 * pxScale));
      return;
    }

    if (lines.length <= 4) {
      ensureSpace(totalH + (opts.underlineColor ? Math.round(8 * pxScale) : 0));
    }

    for (let i = 0; i < lines.length; i++) {
      ensureSpace(linePx);
      current.ctx.font = `${style}${opts.weight} ${opts.fontPx}px ${FONT_FAMILY}`;
      current.ctx.fillStyle = opts.color;
      current.ctx.textAlign = 'left';
      if (i === 0 && opts.bulletPrefix) {
        current.ctx.fillText(opts.bulletPrefix, x - Math.round(11 * pxScale), current.y);
      }
      current.ctx.fillText(lines[i], x, current.y);
      current.y += linePx;
    }

    if (opts.underlineColor) {
      current.y += Math.round(3 * pxScale);
      current.ctx.strokeStyle = opts.underlineColor;
      current.ctx.lineWidth = Math.max(1, pxScale * 0.65);
      current.ctx.beginPath();
      current.ctx.moveTo(x, current.y);
      current.ctx.lineTo(x + w, current.y);
      current.ctx.stroke();
      current.y += Math.round(4 * pxScale);
    }

    current.y += opts.gapAfter ?? Math.round(9 * pxScale);
  };

  for (const section of sections) {
    if (section.type === 'meta') {
      drawTextStream(section.text, {
        fontPx: bodyPx * 0.82,
        weight: 400,
        color: '#64748b',
        lineHeight: 1.48,
        gapAfter: Math.round(7 * pxScale),
      });
    } else if (section.type === 'heading') {
      current.y += Math.round(3 * pxScale);
      drawTextStream(section.text, {
        fontPx: bodyPx * 1.44,
        weight: 700,
        color: '#0f172a',
        lineHeight: 1.28,
        gapAfter: Math.round(10 * pxScale),
      });
    } else if (section.type === 'subheading') {
      current.y += Math.round(6 * pxScale);
      drawTextStream(section.text, {
        fontPx: bodyPx * 1.1,
        weight: 600,
        color: '#0f172a',
        lineHeight: 1.32,
        underlineColor: '#cbd5e1',
        gapAfter: Math.round(8 * pxScale),
      });
    } else if (section.type === 'list') {
      const items = section.text
        .split(/\r?\n/)
        .map((line) => line.replace(/^[-•*]\s*/, '').trim())
        .filter(Boolean);
      for (const item of items) {
        drawTextStream(item, {
          fontPx: bodyPx,
          weight: 400,
          color: '#1e293b',
          lineHeight: 1.54,
          xOffset: Math.round(14 * pxScale),
          bulletPrefix: '•',
          gapAfter: Math.round(5 * pxScale),
        });
      }
      current.y += Math.round(5 * pxScale);
    } else if (section.type === 'quote') {
      drawTextStream(section.text, {
        fontPx: bodyPx * 0.94,
        weight: 400,
        color: '#334155',
        lineHeight: 1.54,
        quoteBg: true,
        gapAfter: Math.round(10 * pxScale),
      });
    } else if (section.type === 'image') {
      const img =
        isSafeImageDataUrl(section.imageDataUrl)
          ? preloadedImages.get(section.imageDataUrl)
          : undefined;
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        const framePad = Math.round(6 * pxScale);
        const maxDrawW = contentWidth - framePad * 2;
        const maxDrawH = Math.round(sheetHeight * 0.56) - framePad * 2;
        const ratio = img.naturalWidth / img.naturalHeight;

        let drawW = Math.min(maxDrawW, img.naturalWidth);
        if (img.naturalWidth < maxDrawW * 0.35 && img.naturalHeight < maxDrawH * 0.35) {
          // Gently scale up tiny crisp vector crops (e.g. QR codes, small badges)
          drawW = Math.min(maxDrawW, Math.round(img.naturalWidth * 1.1));
        }
        let drawH = drawW / ratio;
        if (drawH > maxDrawH) {
          drawH = maxDrawH;
          drawW = drawH * ratio;
        }
        const frameW = Math.min(contentWidth, drawW + framePad * 2);
        const frameH = drawH + framePad * 2;

        const captionText = section.text.trim();
        const captionFontPx = bodyPx * 0.84;
        const captionLinePx = captionFontPx * 1.42;
        let captionLines: string[] = [];
        if (captionText) {
          current.ctx.font = `italic 400 ${captionFontPx}px ${FONT_FAMILY}`;
          captionLines = wrapLines(current.ctx, captionText, contentWidth);
        }
        const captionGap = captionLines.length > 0 ? Math.round(6 * pxScale) : 0;
        const captionH = captionLines.length * captionLinePx;
        const totalBlockH = frameH + captionGap + captionH;

        ensureSpace(totalBlockH);

        const fx = current.marginX + (contentWidth - frameW) / 2;
        const fy = current.y;
        current.ctx.fillStyle = '#ffffff';
        current.ctx.fillRect(fx, fy, frameW, frameH);
        current.ctx.strokeStyle = '#cbd5e1';
        current.ctx.lineWidth = Math.max(1, pxScale * 0.6);
        current.ctx.strokeRect(fx, fy, frameW, frameH);
        current.ctx.drawImage(
          img,
          fx + (frameW - drawW) / 2,
          fy + framePad,
          drawW,
          drawH
        );
        current.y += frameH;

        if (captionLines.length > 0) {
          current.y += captionGap;
          current.ctx.font = `italic 400 ${captionFontPx}px ${FONT_FAMILY}`;
          current.ctx.fillStyle = '#475569';
          current.ctx.textAlign = 'center';
          for (const line of captionLines) {
            current.ctx.fillText(line, current.marginX + contentWidth / 2, current.y);
            current.y += captionLinePx;
          }
          current.ctx.textAlign = 'left';
        }
        current.y += Math.round(12 * pxScale);
      } else if (section.text.trim()) {
        drawTextStream(section.text, {
          fontPx: bodyPx * 0.86,
          weight: 400,
          italic: true,
          color: '#475569',
          lineHeight: 1.48,
          gapAfter: Math.round(9 * pxScale),
        });
      }
    } else if (section.type === 'caption') {
      drawTextStream(section.text, {
        fontPx: bodyPx * 0.86,
        weight: 400,
        italic: true,
        color: '#475569',
        lineHeight: 1.48,
        gapAfter: Math.round(9 * pxScale),
      });
    } else if (section.type === 'table' && section.rows && section.rows.length > 0) {
      if (section.text) {
        drawTextStream(section.text, {
          fontPx: bodyPx * 0.92,
          weight: 600,
          color: '#0f172a',
          lineHeight: 1.38,
          gapAfter: Math.round(5 * pxScale),
        });
      }

      const colCount = Math.max(1, ...section.rows.map((r) => r.length));
      const colW = contentWidth / colCount;
      const cellPadX = Math.round(6 * pxScale);
      const cellPadY = Math.round(5 * pxScale);
      const cellFontPx = Math.max(7 * pxScale, bodyPx * 0.82);
      const cellLinePx = cellFontPx * 1.35;

      for (let ri = 0; ri < section.rows.length; ri++) {
        const row = section.rows[ri];
        const isHeader = ri === 0;
        current.ctx.font = `${isHeader ? 600 : 400} ${cellFontPx}px ${FONT_FAMILY}`;
        const wrappedCells = Array.from({ length: colCount }, (_, ci) =>
          wrapLines(current.ctx, row[ci] ?? '', Math.max(16, colW - cellPadX * 2))
        );
        const maxLines = Math.max(1, ...wrappedCells.map((l) => l.length));
        const rowH = maxLines * cellLinePx + cellPadY * 2;

        ensureSpace(rowH);

        for (let ci = 0; ci < colCount; ci++) {
          const cx = current.marginX + ci * colW;
          current.ctx.fillStyle = isHeader ? '#f1f5f9' : ri % 2 === 0 ? '#f8fafc' : '#ffffff';
          current.ctx.fillRect(cx, current.y, colW, rowH);
          current.ctx.strokeStyle = '#cbd5e1';
          current.ctx.lineWidth = Math.max(1, pxScale * 0.55);
          current.ctx.strokeRect(cx, current.y, colW, rowH);

          current.ctx.font = `${isHeader ? 600 : 400} ${cellFontPx}px ${FONT_FAMILY}`;
          current.ctx.fillStyle = isHeader ? '#0f172a' : '#334155';
          current.ctx.textAlign = 'left';
          const cellLines = wrappedCells[ci];
          for (let li = 0; li < cellLines.length; li++) {
            current.ctx.fillText(
              cellLines[li],
              cx + cellPadX,
              current.y + cellPadY + li * cellLinePx
            );
          }
        }
        current.y += rowH;
      }
      current.y += Math.round(12 * pxScale);
    } else {
      drawTextStream(section.text, {
        fontPx: bodyPx,
        weight: 400,
        color: '#1e293b',
        lineHeight: 1.6,
        gapAfter: Math.round(10 * pxScale),
      });
    }
  }

  return sheets.map((s) => s.canvas);
}

function drawFooterPageNumber(canvas: HTMLCanvasElement, index: number, total: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const pxScale = canvas.width / 595;
  ctx.font = `400 ${Math.round(8.5 * pxScale)}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#94a3b8';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`${index} / ${total}`, canvas.width / 2, canvas.height - Math.round(20 * pxScale));
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể tải ảnh trang PDF gốc để ghép song song.'));
    img.src = src;
  });
}

function sectionToMarkdown(s: TranslatedSection): string {
  if (s.type === 'heading') return `# ${s.text}`;
  if (s.type === 'subheading') return `## ${s.text}`;
  if (s.type === 'quote') return `> ${s.text.replace(/\n/g, '\n> ')}`;
  if (s.type === 'image') return `*[Hình minh họa: ${s.text.trim() || 'từ trang gốc'}]*`;
  if (s.type === 'caption') return `*${s.text}*`;
  if (s.type === 'list') {
    return s.text
      .split(/\r?\n/)
      .map((l) => `- ${l.replace(/^[-•*]\s*/, '').trim()}`)
      .filter((l) => l.length > 2)
      .join('\n');
  }
  if (s.type === 'table' && s.rows && s.rows.length > 0) {
    const [head, ...rest] = s.rows;
    const header = `| ${head.join(' | ')} |`;
    const sep = `| ${head.map(() => '---').join(' | ')} |`;
    const body = rest.map((r) => `| ${r.join(' | ')} |`).join('\n');
    return `${s.text ? `**${s.text}**\n\n` : ''}${header}\n${sep}\n${body}`;
  }
  return s.text;
}

function sectionToHtml(s: TranslatedSection): string {
  if (s.type === 'meta') return `<p class="meta">${escapeHtml(s.text)}</p>`;
  if (s.type === 'heading') return `<h1>${escapeHtml(s.text)}</h1>`;
  if (s.type === 'subheading') return `<h2>${escapeHtml(s.text)}</h2>`;
  if (s.type === 'quote') return `<blockquote>${escapeHtml(s.text)}</blockquote>`;
  if (s.type === 'image') {
    if (isSafeImageDataUrl(s.imageDataUrl)) {
      const caption = s.text.trim();
      return `<figure><img src="${escapeHtml(s.imageDataUrl)}" alt="${escapeHtml(caption || 'Hình minh họa')}" />${
        caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ''
      }</figure>`;
    }
    return s.text.trim() ? `<p class="caption">${escapeHtml(s.text)}</p>` : '';
  }
  if (s.type === 'caption') return `<p class="caption">${escapeHtml(s.text)}</p>`;
  if (s.type === 'list') {
    const items = s.text
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-•*]\s*/, '').trim())
      .filter(Boolean)
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join('');
    return `<ul>${items}</ul>`;
  }
  if (s.type === 'table' && s.rows && s.rows.length > 0) {
    const [head, ...rest] = s.rows;
    const thead = `<thead><tr>${head.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>`;
    const tbody = `<tbody>${rest.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody>`;
    return `${s.text ? `<p class="table-title">${escapeHtml(s.text)}</p>` : ''}<table>${thead}${tbody}</table>`;
  }
  return `<p>${escapeHtml(s.text)}</p>`;
}

export async function exportTranslatedFile(params: {
  doc: PDFDocumentProxy;
  fileName: string;
  pages: PdfPageItem[];
  currentPageNumber: number;
  options: ExportOptions;
  onProgress?: (current: number, total: number, label: string) => void;
}): Promise<void> {
  const { doc, fileName, pages, currentPageNumber, options, onProgress } = params;
  const stem = baseFileName(fileName);

  const selectedPages =
    options.scope === 'current'
      ? pages.filter((p) => p.pageNumber === currentPageNumber && p.translation)
      : pages.filter((p) => p.status === 'done' && p.translation);

  if (selectedPages.length === 0) {
    throw new Error('Chưa có trang nào được dịch để xuất file.');
  }

  if (options.format === 'json') {
    const payload = {
      fileName,
      exportedAt: new Date().toISOString(),
      totalExportedPages: selectedPages.length,
      pages: selectedPages.map((p) => ({
        pageNumber: p.pageNumber,
        translation: p.translation ?? null,
      })),
    };
    triggerDownload(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
      `${stem}-dich.json`
    );
    return;
  }

  if (options.format === 'markdown') {
    const body = selectedPages
      .map((p) => {
        const content = (p.translation?.sections ?? []).map(sectionToMarkdown).join('\n\n');
        return `<!-- Trang ${p.pageNumber} -->\n\n${content}`;
      })
      .join('\n\n---\n\n');
    triggerDownload(
      new Blob([`${body}\n`], { type: 'text/markdown;charset=utf-8' }),
      `${stem}-dich.md`
    );
    return;
  }

  if (options.format === 'txt') {
    const body = selectedPages
      .map((p) => {
        const lines = (p.translation?.sections ?? [])
          .map((s) => {
            if (s.type === 'image') {
              const caption = s.text.trim();
              return caption ? `[Hình minh họa: ${caption}]` : '[Hình minh họa]';
            }
            return s.type === 'table' && s.rows?.length
              ? `${s.text ? `${s.text}\n` : ''}${s.rows.map((r) => r.join(' | ')).join('\n')}`
              : s.text;
          })
          .join('\n\n');
        return `=== TRANG ${p.pageNumber} ===\n\n${lines}`;
      })
      .join('\n\n\n');
    triggerDownload(
      new Blob([body], { type: 'text/plain;charset=utf-8' }),
      `${stem}-dich.txt`
    );
    return;
  }

  if (options.format === 'html') {
    const pagesHtml = selectedPages
      .map((p) => {
        const content = (p.translation?.sections ?? []).map(sectionToHtml).join('\n');
        return `<section class="page">
          ${options.includePageHeader ? `<div class="page-label">Trang gốc ${p.pageNumber}</div>` : ''}
          ${content}
        </section>`;
      })
      .join('\n');

    const html = `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(stem)} — Bản dịch tiếng Việt</title>
<style>
  body { font-family: "Be Vietnam Pro", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; background: #f4f5f7; margin: 0; padding: 32px 16px; line-height: 1.65; font-size: ${options.fontSizePt}pt; }
  .wrap { max-width: 820px; margin: 0 auto; }
  .page { background: #fff; border: 1px solid #e2e8f0; border-radius: 6px; padding: 40px 48px; margin-bottom: 24px; break-after: page; }
  .page-label { font-size: 9pt; color: #64748b; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; margin-bottom: 18px; }
  .meta { font-size: 0.84em; color: #64748b; margin: 0 0 8px; white-space: pre-wrap; }
  h1 { font-size: 1.45em; line-height: 1.3; margin: 6px 0 12px; color: #0f172a; }
  h2 { font-size: 1.1em; line-height: 1.35; margin: 16px 0 8px; padding-bottom: 4px; border-bottom: 1px solid #e2e8f0; color: #0f172a; }
  p { margin: 0 0 10px; white-space: pre-wrap; color: #1e293b; }
  ul { margin: 0 0 12px; padding-left: 22px; color: #1e293b; }
  li { margin-bottom: 5px; }
  blockquote { margin: 0 0 12px; padding: 10px 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; color: #334155; white-space: pre-wrap; }
  .caption { font-size: 0.86em; font-style: italic; color: #475569; }
  figure { margin: 14px 0; text-align: center; break-inside: avoid; }
  figure img { max-width: 100%; max-height: 460px; height: auto; border: 1px solid #cbd5e1; border-radius: 4px; background: #fff; padding: 4px; box-sizing: border-box; }
  figcaption { margin-top: 6px; font-size: 0.84em; font-style: italic; color: #475569; }
  .table-title { font-weight: 600; margin-bottom: 6px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 0.86em; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 10px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; font-weight: 600; }
  @media print { body { background: #fff; padding: 0; } .page { border: none; border-radius: 0; padding: 0; margin: 0; } }
</style>
</head>
<body>
  <div class="wrap">${pagesHtml}</div>
</body>
</html>`;
    triggerDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), `${stem}-dich.html`);
    return;
  }

  // Ensure Be Vietnam Pro is fully loaded before rendering Canvas PDF sheets
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }

  if (options.format === 'pdf-split') {
    const outW = 1190; // Landscape A3-like side-by-side proportion
    const outH = 842;
    const pdf = new jsPDF({
      orientation: 'landscape',
      unit: 'pt',
      format: [outW, outH],
      compress: true,
    });

    let firstAdded = false;
    for (let idx = 0; idx < selectedPages.length; idx++) {
      const p = selectedPages[idx];
      onProgress?.(idx + 1, selectedPages.length, `Đang ghép song song trang ${p.pageNumber}...`);

      const pageSections = p.translation?.sections ?? [];
      const [origRendered, preloadedImages] = await Promise.all([
        renderPageToDataUrl(doc, p.pageNumber, 1100, 'image/jpeg', 0.88),
        preloadSectionImages(pageSections),
      ]);
      const origImg = await loadImageElement(origRendered.dataUrl);
      const translatedSheets = renderTranslatedSheetsForPage({
        sourcePageNumber: p.pageNumber,
        sections: pageSections,
        fontSizePt: options.fontSizePt,
        includePageHeader: options.includePageHeader,
        preloadedImages,
        sheetWidth: 1120,
        sheetHeight: 1584,
      });

      for (let si = 0; si < translatedSheets.length; si++) {
        if (firstAdded) pdf.addPage([outW, outH], 'landscape');
        firstAdded = true;

        const pairCanvas = document.createElement('canvas');
        pairCanvas.width = 2380;
        pairCanvas.height = 1684;
        const ctx = pairCanvas.getContext('2d')!;
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(0, 0, pairCanvas.width, pairCanvas.height);

        const pad = 40;
        const halfW = (pairCanvas.width - pad * 3) / 2;
        const availH = pairCanvas.height - pad * 2;

        // Left: original page scaled to fit neatly
        const origRatio = origImg.width / origImg.height;
        let dw = halfW;
        let dh = dw / origRatio;
        if (dh > availH) {
          dh = availH;
          dw = dh * origRatio;
        }
        const ox = pad + (halfW - dw) / 2;
        const oy = pad + (availH - dh) / 2;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(ox, oy, dw, dh);
        ctx.drawImage(origImg, ox, oy, dw, dh);

        // Right: clean translated Vietnamese sheet
        const rightSheet = translatedSheets[si];
        const trRatio = rightSheet.width / rightSheet.height;
        let tw = halfW;
        let th = tw / trRatio;
        if (th > availH) {
          th = availH;
          tw = th * trRatio;
        }
        const tx = pad * 2 + halfW + (halfW - tw) / 2;
        const ty = pad + (availH - th) / 2;
        ctx.drawImage(rightSheet, tx, ty, tw, th);

        pdf.addImage(pairCanvas.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, outW, outH, undefined, 'FAST');
      }
    }

    pdf.save(`${stem}-song-song.pdf`);
    return;
  }

  // Default: Pure Vietnamese paginated A4 PDF
  const allSheets: HTMLCanvasElement[] = [];
  for (let idx = 0; idx < selectedPages.length; idx++) {
    const p = selectedPages[idx];
    onProgress?.(idx + 1, selectedPages.length, `Đang dàn trang PDF ${p.pageNumber}...`);
    const pageSections = p.translation?.sections ?? [];
    const preloadedImages = await preloadSectionImages(pageSections);
    const sheets = renderTranslatedSheetsForPage({
      sourcePageNumber: p.pageNumber,
      sections: pageSections,
      fontSizePt: options.fontSizePt,
      includePageHeader: options.includePageHeader,
      preloadedImages,
    });
    allSheets.push(...sheets);
  }

  const pdfW = 595.28; // A4 width pt
  const pdfH = 841.89; // A4 height pt
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: [pdfW, pdfH],
    compress: true,
  });

  for (let i = 0; i < allSheets.length; i++) {
    drawFooterPageNumber(allSheets[i], i + 1, allSheets.length);
    if (i > 0) pdf.addPage([pdfW, pdfH], 'portrait');
    pdf.addImage(
      allSheets[i].toDataURL('image/jpeg', 0.92),
      'JPEG',
      0,
      0,
      pdfW,
      pdfH,
      undefined,
      'FAST'
    );
  }

  pdf.save(`${stem}-tieng-viet.pdf`);
}
