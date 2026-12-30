import { getDocument, GlobalWorkerOptions, OPS, Util } from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PdfPageItem, TranslatedSection } from '../types';

GlobalWorkerOptions.workerSrc = pdfjsWorker;

export interface LoadedPdf {
  doc: PDFDocumentProxy;
  fileName: string;
  pages: PdfPageItem[];
  destroy: () => Promise<void>;
}

export async function loadPdfFromFile(
  file: File,
  onProgress?: (current: number, total: number) => void
): Promise<LoadedPdf> {
  const buffer = await file.arrayBuffer();
  const loadingTask = getDocument({ data: buffer });
  const doc = await loadingTask.promise;
  const total = doc.numPages;
  const pages: PdfPageItem[] = [];

  for (let i = 1; i <= total; i++) {
    const page = await doc.getPage(i);
    const baseViewport = page.getViewport({ scale: 1 });
    const thumbScale = Math.min(0.45, 220 / baseViewport.width);
    const thumbViewport = page.getViewport({ scale: thumbScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(thumbViewport.width));
    canvas.height = Math.max(1, Math.round(thumbViewport.height));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport: thumbViewport }).promise;
    }

    pages.push({
      pageNumber: i,
      width: baseViewport.width,
      height: baseViewport.height,
      thumbnailUrl: canvas.toDataURL('image/jpeg', 0.72),
      status: 'idle',
    });

    onProgress?.(i, total);
  }

  return {
    doc,
    fileName: file.name,
    pages,
    destroy: () => loadingTask.destroy(),
  };
}

export async function loadPdfFromBlob(
  blob: Blob
): Promise<{ doc: PDFDocumentProxy; destroy: () => Promise<void> }> {
  const buffer = await blob.arrayBuffer();
  const loadingTask = getDocument({ data: buffer });
  const doc = await loadingTask.promise;
  return {
    doc,
    destroy: () => loadingTask.destroy(),
  };
}

export async function renderPageToDataUrl(
  doc: PDFDocumentProxy,
  pageNumber: number,
  targetMaxWidth = 1400,
  format: 'image/jpeg' | 'image/png' = 'image/jpeg',
  quality = 0.88,
  targetMaxHeight = 2000
): Promise<{ dataUrl: string; base64: string; width: number; height: number }> {
  const page = await doc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const widthScale = targetMaxWidth / Math.max(1, baseViewport.width);
  const heightScale = targetMaxHeight / Math.max(1, baseViewport.height);
  const scale = Math.max(0.5, Math.min(2.6, widthScale, heightScale));
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Không thể khởi tạo Canvas 2D để hiển thị trang PDF.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;

  const dataUrl = canvas.toDataURL(format, quality);
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;

  return {
    dataUrl,
    base64,
    width: canvas.width,
    height: canvas.height,
  };
}

export async function extractPageText(doc: PDFDocumentProxy, pageNumber: number): Promise<string> {
  try {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    const lines: string[] = [];
    let currentLine = '';
    let lastY: number | null = null;

    for (const item of content.items) {
      if (!('str' in item)) continue;
      const text = item.str;
      if (!text) continue;
      const transform = item.transform;
      const y = Array.isArray(transform) && typeof transform[5] === 'number' ? transform[5] : 0;

      if (lastY !== null && Math.abs(y - lastY) > 6) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = text;
      } else {
        currentLine += currentLine && !currentLine.endsWith(' ') && !text.startsWith(' ') ? ` ${text}` : text;
      }
      lastY = y;
    }

    if (currentLine.trim()) lines.push(currentLine.trim());
    return lines.join('\n').trim();
  } catch {
    return '';
  }
}

type NormalizedBox = [number, number, number, number]; // [ymin, xmin, ymax, xmax] in 0..1000

const IMAGE_OPS = new Set<number>([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintImageMaskXObject,
]);

function boxArea(b: NormalizedBox): number {
  return Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
}

function intersectionArea(a: NormalizedBox, b: NormalizedBox): number {
  const y0 = Math.max(a[0], b[0]);
  const x0 = Math.max(a[1], b[1]);
  const y1 = Math.min(a[2], b[2]);
  const x1 = Math.min(a[3], b[3]);
  return Math.max(0, y1 - y0) * Math.max(0, x1 - x0);
}

function isBoxCoveredBy(target: NormalizedBox, candidates: NormalizedBox[], threshold = 0.35): boolean {
  const tArea = boxArea(target);
  if (tArea <= 0) return true;
  return candidates.some((c) => intersectionArea(target, c) / tArea >= threshold);
}

function mergeOverlappingBoxes(boxes: NormalizedBox[]): NormalizedBox[] {
  const merged = boxes.map((b) => [...b] as NormalizedBox);
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < merged.length; i++) {
      for (let j = i + 1; j < merged.length; j++) {
        const a = merged[i];
        const b = merged[j];
        const minArea = Math.min(boxArea(a), boxArea(b));
        if (minArea <= 0) continue;
        const overlapRatio = intersectionArea(a, b) / minArea;
        if (overlapRatio >= 0.4) {
          merged[i] = [
            Math.min(a[0], b[0]),
            Math.min(a[1], b[1]),
            Math.max(a[2], b[2]),
            Math.max(a[3], b[3]),
          ];
          merged.splice(j, 1);
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }
  return merged;
}

/**
 * Reads the PDF page operator list to deterministically locate every embedded
 * raster image (photos, medical scans, QR codes, logos, rasterized charts) in
 * exact normalized [ymin, xmin, ymax, xmax] coordinates (0..1000).
 */
async function detectEmbeddedImageBoxes(
  page: PDFPageProxy,
  viewport: { transform: number[]; width: number; height: number }
): Promise<NormalizedBox[]> {
  try {
    const opList = await page.getOperatorList();
    const stateStack: number[][] = [];
    let ctm: number[] = [1, 0, 0, 1, 0, 0];
    const found: NormalizedBox[] = [];

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === OPS.save) {
        stateStack.push(ctm.slice());
      } else if (fn === OPS.restore) {
        ctm = stateStack.pop() ?? [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.paintFormXObjectBegin) {
        stateStack.push(ctm.slice());
        if (args && Array.isArray(args[0]) && args[0].length === 6) {
          ctm = Util.transform(ctm, args[0] as number[]);
        }
      } else if (fn === OPS.paintFormXObjectEnd) {
        ctm = stateStack.pop() ?? [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.transform) {
        if (args && args.length >= 6) {
          ctm = Util.transform(ctm, args as number[]);
        }
      } else if (IMAGE_OPS.has(fn)) {
        const m = Util.transform(viewport.transform, ctm);
        const applyAffine = (x: number, y: number): [number, number] => [
          x * m[0] + y * m[2] + m[4],
          x * m[1] + y * m[3] + m[5],
        ];
        const corners = [
          applyAffine(0, 0),
          applyAffine(1, 0),
          applyAffine(0, 1),
          applyAffine(1, 1),
        ];
        const xs = corners.map((c) => c[0]);
        const ys = corners.map((c) => c[1]);

        const minPxX = Math.max(0, Math.min(...xs));
        const maxPxX = Math.min(viewport.width, Math.max(...xs));
        const minPxY = Math.max(0, Math.min(...ys));
        const maxPxY = Math.min(viewport.height, Math.max(...ys));
        const pxW = maxPxX - minPxX;
        const pxH = maxPxY - minPxY;

        // Ignore tiny decorative bullets/icons/1px lines and extreme stripes
        if (pxW < 28 || pxH < 28) continue;
        const aspect = pxW / pxH;
        if (aspect > 12 || aspect < 1 / 12) continue;

        const ymin = Math.max(0, Math.min(1000, Math.round((minPxY / viewport.height) * 1000)));
        const xmin = Math.max(0, Math.min(1000, Math.round((minPxX / viewport.width) * 1000)));
        const ymax = Math.max(0, Math.min(1000, Math.round((maxPxY / viewport.height) * 1000)));
        const xmax = Math.max(0, Math.min(1000, Math.round((maxPxX / viewport.width) * 1000)));

        // Skip full-page background scans (scanned PDF pages)
        if (xmax - xmin >= 880 && ymax - ymin >= 880) continue;
        if (ymax <= ymin + 12 || xmax <= xmin + 12) continue;

        found.push([ymin, xmin, ymax, xmax]);
      }
    }

    return mergeOverlappingBoxes(found).sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  } catch {
    return [];
  }
}

function isCanvasNonBlank(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const { width, height } = canvas;
  const stepX = Math.max(1, Math.floor(width / 24));
  const stepY = Math.max(1, Math.floor(height / 24));
  try {
    const data = ctx.getImageData(0, 0, width, height).data;
    let nonWhiteSamples = 0;
    let totalSamples = 0;
    for (let y = 0; y < height; y += stepY) {
      for (let x = 0; x < width; x += stepX) {
        const idx = (y * width + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        totalSamples++;
        if (r < 245 || g < 245 || b < 245) nonWhiteSamples++;
      }
    }
    return totalSamples > 0 && nonWhiteSamples / totalSamples >= 0.01;
  } catch {
    return true;
  }
}

function cropBoxFromCanvas(
  sourceCanvas: HTMLCanvasElement,
  box: NormalizedBox,
  pad = 4
): string | null {
  const [ymin, xmin, ymax, xmax] = box;
  const symin = Math.max(0, ymin - pad);
  const sxmin = Math.max(0, xmin - pad);
  const symax = Math.min(1000, ymax + pad);
  const sxmax = Math.min(1000, xmax + pad);

  const sx = Math.round((sxmin / 1000) * sourceCanvas.width);
  const sy = Math.round((symin / 1000) * sourceCanvas.height);
  const sw = Math.max(1, Math.round(((sxmax - sxmin) / 1000) * sourceCanvas.width));
  const sh = Math.max(1, Math.round(((symax - symin) / 1000) * sourceCanvas.height));

  const cropW = Math.min(sw, sourceCanvas.width - sx);
  const cropH = Math.min(sh, sourceCanvas.height - sy);
  if (cropW <= 8 || cropH <= 8) return null;

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = cropW;
  cropCanvas.height = cropH;
  const cropCtx = cropCanvas.getContext('2d');
  if (!cropCtx) return null;

  cropCtx.fillStyle = '#ffffff';
  cropCtx.fillRect(0, 0, cropW, cropH);
  cropCtx.drawImage(sourceCanvas, sx, sy, cropW, cropH, 0, 0, cropW, cropH);

  if (!isCanvasNonBlank(cropCanvas)) return null;
  return cropCanvas.toDataURL('image/jpeg', 0.92);
}

export async function cropImageRegionsFromPage(
  doc: PDFDocumentProxy,
  pageNumber: number,
  sections: TranslatedSection[]
): Promise<TranslatedSection[]> {
  const page = await doc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = Math.max(1.5, Math.min(2.8, 1650 / baseViewport.width));
  const viewport = page.getViewport({ scale });

  // Run operator-list inspection first (before render) so real embedded images
  // (photos, medical scans, logos, QR codes) are never lost even if AI omits them.
  const embeddedBoxes = await detectEmbeddedImageBoxes(page, viewport);
  const aiImageBoxes = sections
    .filter((s): s is TranslatedSection & { box: NormalizedBox } =>
      s.type === 'image' && Array.isArray(s.box) && s.box.length === 4
    )
    .map((s) => s.box);

  if (aiImageBoxes.length === 0 && embeddedBoxes.length === 0) {
    return sections;
  }

  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = Math.max(1, Math.round(viewport.width));
  sourceCanvas.height = Math.max(1, Math.round(viewport.height));
  const sourceCtx = sourceCanvas.getContext('2d');
  if (!sourceCtx) return sections;

  sourceCtx.fillStyle = '#ffffff';
  sourceCtx.fillRect(0, 0, sourceCanvas.width, sourceCanvas.height);
  await page.render({ canvas: sourceCanvas, canvasContext: sourceCtx, viewport }).promise;

  const croppedAiBoxes: NormalizedBox[] = [];
  const nextSections: TranslatedSection[] = sections.map((sec) => {
    if (sec.type !== 'image' || !sec.box) return sec;
    const dataUrl = cropBoxFromCanvas(sourceCanvas, sec.box, 5);
    if (!dataUrl) return sec;
    croppedAiBoxes.push(sec.box);
    return {
      ...sec,
      imageDataUrl: dataUrl,
    };
  });

  // Recover any real PDF embedded images that were not covered by AI boxes
  const missedBoxes = embeddedBoxes.filter((b) => !isBoxCoveredBy(b, croppedAiBoxes, 0.35));
  let recoveredIdx = 0;
  for (const box of missedBoxes) {
    const dataUrl = cropBoxFromCanvas(sourceCanvas, box, 4);
    if (!dataUrl) continue;
    recoveredIdx++;
    nextSections.push({
      id: `pdf-img-${pageNumber}-${recoveredIdx}`,
      type: 'image',
      text: '',
      box,
      imageDataUrl: dataUrl,
    });
  }

  return nextSections;
}
