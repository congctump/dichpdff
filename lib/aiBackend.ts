import dns from 'node:dns/promises';
import net from 'node:net';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { GoogleGenAI } from '@google/genai';

export const DEFAULT_GEMINI_MODEL = 'gemini-helium';
const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_MODEL_NAME_LENGTH = 120;
const MAX_GLOSSARY_LENGTH = 1500;
const MAX_EXTRACTED_TEXT_LENGTH = 24000;
const REQUEST_TIMEOUT_MS = 55000;
const MAX_BODY_BYTES = 16 * 1024 * 1024;

function getGeminiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getCustomApiKey(): string {
  const raw = (process.env.CUSTOM_AI_API_KEY || '').trim();
  const unquoted = raw.replace(/^['"]+|['"]+$/g, '').trim();
  return unquoted.replace(/^Bearer\s+/i, '').trim();
}

function sanitizeUpstreamSnippet(rawText: string, secretToRedact: string, maxLen = 220): string {
  let snippet = rawText.slice(0, maxLen).replace(/\s+/g, ' ').trim();
  if (secretToRedact && secretToRedact.length >= 6 && snippet.includes(secretToRedact)) {
    snippet = snippet.split(secretToRedact).join('[REDACTED]');
  }
  return snippet;
}

function formatCustomHttpError(status: number, rawText: string, customApiKey: string): string {
  const snippet = sanitizeUpstreamSnippet(rawText, customApiKey);
  if (status === 401) {
    const hint = customApiKey
      ? 'Máy chủ đã gửi CUSTOM_AI_API_KEY nhưng endpoint từ chối xác thực (401). Hãy kiểm tra khóa có hợp lệ/còn hạn không, đúng phạm vi Production trên Vercel, và nhấn Redeploy sau khi cập nhật.'
      : 'Chưa tìm thấy biến môi trường CUSTOM_AI_API_KEY trên máy chủ (hoặc chỉ chứa khoảng trắng). Hãy thêm CUSTOM_AI_API_KEY vào Vercel → Settings → Environment Variables (chọn Production) rồi Redeploy.';
    return `Endpoint phản hồi lỗi HTTP 401. ${hint}${snippet ? ` Chi tiết: ${snippet}` : ''}`;
  }
  return `Endpoint phản hồi lỗi HTTP ${status}${snippet ? `: ${snippet}` : ''}`;
}

export type SectionType =
  | 'meta'
  | 'heading'
  | 'subheading'
  | 'paragraph'
  | 'list'
  | 'quote'
  | 'table'
  | 'image'
  | 'caption';

interface IncomingSection {
  id?: unknown;
  type?: unknown;
  text?: unknown;
  rows?: unknown;
  box?: unknown;
  box_2d?: unknown;
}

export interface CleanSection {
  id: string;
  type: SectionType;
  text: string;
  rows?: string[][];
  box?: [number, number, number, number];
}

export interface TranslationPayload {
  detectedLanguage: string;
  summary: string;
  sections: CleanSection[];
}

export interface BackendResult {
  status: number;
  body: Record<string, unknown>;
}

export function getPublicConfig(): Record<string, unknown> {
  const defaultCustomApiUrl = (process.env.CUSTOM_AI_API_URL || '').trim();
  const defaultCustomModel = (process.env.CUSTOM_AI_MODEL_NAME || '').trim();
  return {
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    customKeyConfigured: Boolean(getCustomApiKey()),
    defaultGeminiModel: DEFAULT_GEMINI_MODEL,
    ...(defaultCustomApiUrl ? { defaultCustomApiUrl } : {}),
    ...(defaultCustomModel ? { defaultCustomModel } : {}),
  };
}

function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb')
    ) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      const mappedV4 = lower.slice(7);
      if (net.isIPv4(mappedV4)) return isPrivateOrReservedIp(mappedV4);
    }
    return false;
  }

  return true;
}

function normalizeCustomChatUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Vui lòng nhập API URL.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('API URL không hợp lệ. Vui lòng dùng định dạng https://...');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Chỉ hỗ trợ giao thức http:// hoặc https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('API URL không được chứa thông tin đăng nhập trực tiếp.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    throw new Error('API URL nội bộ hoặc loopback không được phép truy cập từ máy chủ.');
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (!cleanPath.endsWith('/chat/completions')) {
    if (cleanPath.endsWith('/v1') || cleanPath.endsWith('/openai') || cleanPath === '') {
      parsed.pathname = `${cleanPath}/chat/completions`;
    } else if (!cleanPath.endsWith('/completions') && !cleanPath.endsWith('/responses')) {
      parsed.pathname = `${cleanPath}/chat/completions`;
    }
  }
  return parsed;
}

async function validatePublicEndpoint(rawUrl: string): Promise<URL> {
  const parsed = normalizeCustomChatUrl(rawUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Địa chỉ IP đích thuộc mạng nội bộ/riêng tư và không được phép.');
    }
    return parsed;
  }

  let records: Array<{ address: string }>;
  try {
    records = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error(`Không thể phân giải tên miền "${host}". Vui lòng kiểm tra lại API URL.`);
  }

  if (records.length === 0) {
    throw new Error(`Tên miền "${host}" không có địa chỉ IP hợp lệ.`);
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('Tên miền trỏ đến địa chỉ mạng nội bộ/riêng tư và không được phép.');
    }
  }

  return parsed;
}

function sanitizeSectionType(raw: unknown): SectionType {
  const allowed: SectionType[] = [
    'meta',
    'heading',
    'subheading',
    'paragraph',
    'list',
    'quote',
    'table',
    'image',
    'caption',
  ];
  if (typeof raw === 'string' && allowed.includes(raw as SectionType)) {
    return raw as SectionType;
  }
  return 'paragraph';
}

function sanitizeImageBox(raw: unknown): [number, number, number, number] | undefined {
  let coords: number[] | null = null;
  if (Array.isArray(raw) && raw.length === 4) {
    coords = raw.map((v) => Number(v));
  } else if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    if ('ymin' in o && 'xmin' in o && 'ymax' in o && 'xmax' in o) {
      coords = [Number(o.ymin), Number(o.xmin), Number(o.ymax), Number(o.xmax)];
    } else if ('y' in o && 'x' in o && 'height' in o && 'width' in o) {
      const y = Number(o.y);
      const x = Number(o.x);
      coords = [y, x, y + Number(o.height), x + Number(o.width)];
    }
  }
  if (!coords || !coords.every((n) => Number.isFinite(n))) return undefined;

  const maxCoord = Math.max(...coords);
  const minCoord = Math.min(...coords);
  const scale = maxCoord <= 1.05 && minCoord >= 0 && maxCoord > 0 ? 1000 : 1;

  const yA = coords[0] * scale;
  const xA = coords[1] * scale;
  const yB = coords[2] * scale;
  const xB = coords[3] * scale;

  const ymin = Math.max(0, Math.min(1000, Math.round(Math.min(yA, yB))));
  const xmin = Math.max(0, Math.min(1000, Math.round(Math.min(xA, xB))));
  const ymax = Math.max(0, Math.min(1000, Math.round(Math.max(yA, yB))));
  const xmax = Math.max(0, Math.min(1000, Math.round(Math.max(xA, xB))));

  if (ymax <= ymin + 10 || xmax <= xmin + 10) return undefined;
  if (xmax - xmin >= 920 && ymax - ymin >= 920) return undefined;
  return [ymin, xmin, ymax, xmax];
}

function sanitizeTableRows(raw: unknown): string[][] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const rows: string[][] = [];
  for (const row of raw.slice(0, 60)) {
    if (!Array.isArray(row)) continue;
    const cells = row
      .slice(0, 12)
      .map((c) => (typeof c === 'string' ? c.trim() : String(c ?? '').trim()));
    if (cells.some(Boolean)) rows.push(cells);
  }
  return rows.length > 0 ? rows : undefined;
}

function normalizeTranslationResult(raw: unknown): TranslationPayload {
  const fallback: TranslationPayload = {
    detectedLanguage: '',
    summary: '',
    sections: [],
  };

  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  const rawSections: IncomingSection[] = Array.isArray(obj.sections)
    ? (obj.sections as IncomingSection[])
    : Array.isArray(obj.blocks)
      ? (obj.blocks as Array<Record<string, unknown>>).map(
          (b): IncomingSection => ({
            id: b.id,
            type:
              b.role === 'heading'
                ? 'heading'
                : b.role === 'list'
                  ? 'list'
                  : b.role === 'caption'
                    ? 'caption'
                    : 'paragraph',
            text: b.translated ?? b.text ?? '',
          })
        )
      : [];

  const sections: CleanSection[] = rawSections
    .map((item, idx): CleanSection | null => {
      if (!item || typeof item !== 'object') return null;
      const type = sanitizeSectionType(item.type);
      const text = typeof item.text === 'string' ? item.text.trim() : '';
      const rows = type === 'table' ? sanitizeTableRows(item.rows) : undefined;
      const box = type === 'image' ? sanitizeImageBox(item.box ?? item.box_2d) : undefined;
      if (type === 'image' && !box) {
        return text
          ? {
              id:
                typeof item.id === 'string' && item.id.trim()
                  ? item.id.trim().slice(0, 64)
                  : `s-${idx + 1}`,
              type: 'caption',
              text,
            }
          : null;
      }
      if (!text && !rows && !box) return null;
      return {
        id:
          typeof item.id === 'string' && item.id.trim()
            ? item.id.trim().slice(0, 64)
            : `s-${idx + 1}`,
        type,
        text,
        ...(rows ? { rows } : {}),
        ...(box ? { box } : {}),
      };
    })
    .filter((s): s is CleanSection => s !== null);

  return {
    detectedLanguage:
      typeof obj.detectedLanguage === 'string' ? obj.detectedLanguage.trim().slice(0, 60) : '',
    summary: typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 600) : '',
    sections,
  };
}

function extractJsonFromText(text: string): unknown | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip markdown code fence if present
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // Continue to brace scan
    }
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    } catch {
      return null;
    }
  }

  return null;
}

function fallbackBlocksFromPlainText(text: string): TranslationPayload {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(0, 60);

  if (paragraphs.length === 0) {
    return { detectedLanguage: '', summary: '', sections: [] };
  }

  const sections: CleanSection[] = paragraphs.map((p, idx) => ({
    id: `s-${idx + 1}`,
    type: idx === 0 && p.length < 120 ? 'heading' : /^[-•*]\s/.test(p) ? 'list' : 'paragraph',
    text: p,
  }));

  return {
    detectedLanguage: '',
    summary: '',
    sections,
  };
}

function buildSystemInstruction(sourceLang: string, targetLang: string, glossary: string): string {
  const sourceNote =
    sourceLang && sourceLang !== 'auto'
      ? `The source language is primarily ${sourceLang}.`
      : 'Automatically detect the source language on the page.';
  const glossaryNote = glossary.trim()
    ? `\nApply this user glossary / domain guidance consistently:\n${glossary.trim()}`
    : '';

  return [
    `You are an expert document translator. Inspect the rendered PDF page image and produce a complete, publication-grade structured translation into ${targetLang}.`,
    sourceNote,
    'Translate 100% of all readable text on the page in proper logical reading order (header/journal info, title, authors & affiliations, abstract/sections, paragraphs, bullet lists, tables, figures/captions, footnotes, DOI, sidebar notes, and copyright/footer). Do NOT skip or leave sentences untranslated.',
    'Return clean, natural translated text with NO untranslated foreign prose. Do NOT add "box" to text/heading/table sections — ONLY type="image" sections MUST include "box".',
    'Preserve technical accuracy, numbers, units, formulas, emails, URLs, citations, and proper nouns.',
    'Section types:',
    '- "meta": short header/journal label, category banner, DOI, or footer copyright line.',
    '- "heading": main title or major section title.',
    '- "subheading": subsection heading (e.g., Bối cảnh, Phương pháp, Kết quả, Kết luận).',
    '- "paragraph": body paragraph or author/affiliation block.',
    '- "list": bulleted or numbered list items (separate items with newline "\\n").',
    '- "quote": callout or quoted text block.',
    '- "table": tabular data with translated header/data cells inside "rows" (2D string array) and optional table title in "text".',
    '- "image": EVERY visual element on the page — figures, photographs, medical scans (CT/MRI/X-ray/ultrasound), charts, graphs, plots, flowcharts, diagrams, logos/badges, QR codes, and illustrations! You MUST include "box": [ymin, xmin, ymax, xmax] scaled 0..1000 (top=0, bottom=1000, left=0, right=1000) tightly enclosing the entire graphic (including internal axes/labels/legends). Put the translated caption/label in "text" (or empty string if none). Do NOT skip any figure, chart, scan, photo, or QR code!',
    '- "caption": standalone figure or table caption.',
    'Return ONLY valid JSON matching the requested schema.',
    glossaryNote,
  ]
    .filter(Boolean)
    .join('\n');
}

function buildUserPrompt(pageNumber: number, totalPages: number, extractedText: string): string {
  const base = `Translate ALL readable content on page ${pageNumber} of ${totalPages} into clean structured JSON sections ordered for reading in the new PDF document. IMPORTANT: Check the page visually and emit a type="image" section with exact [ymin, xmin, ymax, xmax] (0..1000) coordinates for every figure, chart, photo, diagram, medical scan, emblem/badge, and QR code so each image is cropped and embedded into the translated PDF.`;
  if (!extractedText.trim()) return base;
  return `${base}\n\nReference text layer extracted from this PDF page (use to verify spelling, numbers, and complete coverage; rely on the image for structure, tables, images/figures/QR codes, and scanned text):\n${extractedText.slice(0, MAX_EXTRACTED_TEXT_LENGTH)}`;
}

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    detectedLanguage: { type: 'string', description: 'Detected source language name' },
    summary: { type: 'string', description: 'Short 1-sentence summary of the page in target language' },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          type: {
            type: 'string',
            enum: ['meta', 'heading', 'subheading', 'paragraph', 'list', 'quote', 'table', 'image', 'caption'],
          },
          text: { type: 'string', description: 'Translated text or figure caption in target language' },
          rows: {
            type: 'array',
            items: {
              type: 'array',
              items: { type: 'string' },
            },
            description: 'Only for type="table": translated 2D table rows including header row',
          },
          box: {
            type: 'array',
            items: { type: 'number' },
            description:
              'REQUIRED for type="image": [ymin, xmin, ymax, xmax] normalized 0..1000 (top=0, bottom=1000, left=0, right=1000) tightly enclosing the graphic/figure/chart/scan/QR code',
          },
        },
        required: ['id', 'type', 'text'],
      },
    },
  },
  required: ['detectedLanguage', 'summary', 'sections'],
};

function sanitizeGeminiModel(modelName: unknown): string {
  if (typeof modelName !== 'string' || !modelName.trim()) return DEFAULT_GEMINI_MODEL;
  const trimmed = modelName.trim().slice(0, MAX_MODEL_NAME_LENGTH);
  if (!/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
    throw new Error('Tên model Gemini không hợp lệ.');
  }
  return trimmed;
}

export function formatFriendlyError(err: unknown): { status: number; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();

  if (lower.includes('http 401') || lower.includes('mã lỗi 401')) {
    return {
      status: 401,
      message: rawMessage,
    };
  }
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      message:
        'Khóa API Gemini trên máy chủ không hợp lệ hoặc thiếu quyền truy cập. Vui lòng kiểm tra biến môi trường GEMINI_API_KEY.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message:
        'Đã chạm giới hạn tần suất hoặc hạn mức (429). Vui lòng đợi ít giây rồi thử lại hoặc đổi sang model khác.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 404,
      message:
        'Không tìm thấy model hoặc endpoint AI (404). Vui lòng kiểm tra lại Model Name hoặc API URL.',
    };
  }
  if (lower.includes('abort') || lower.includes('timeout')) {
    return {
      status: 504,
      message:
        'Kết nối đến AI quá thời gian chờ. Vui lòng thử lại hoặc giảm độ phân giải/chọn model nhanh hơn.',
    };
  }

  return {
    status: 500,
    message: rawMessage || 'Đã xảy ra lỗi khi gọi dịch vụ AI.',
  };
}

async function translateWithGemini(params: {
  imageBase64: string;
  mimeType: string;
  extractedText: string;
  pageNumber: number;
  totalPages: number;
  sourceLang: string;
  targetLang: string;
  glossary: string;
  modelName: string;
}): Promise<{ data: TranslationPayload; modelUsed: string }> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ. Vui lòng thêm vào biến môi trường.');
  }

  const model = sanitizeGeminiModel(params.modelName);
  const supportsThinkingLevel =
    model === 'gemini-helium' ||
    model === 'gemini-3.5-flash-lite' ||
    model.startsWith('gemini-4-');

  const geminiClient = getGeminiClient();
  const interaction = await geminiClient.interactions.create({
    model,
    system_instruction: buildSystemInstruction(params.sourceLang, params.targetLang, params.glossary),
    input: [
      {
        type: 'image',
        mime_type: params.mimeType,
        data: params.imageBase64,
      },
      {
        type: 'text',
        text: buildUserPrompt(params.pageNumber, params.totalPages, params.extractedText),
      },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: RESPONSE_SCHEMA,
    },
    ...(supportsThinkingLevel ? { generation_config: { thinking_level: 'low' } } : {}),
    store: false,
  });

  const outputText = interaction.output_text?.trim() || '';
  const parsed = extractJsonFromText(outputText);
  if (parsed) {
    return { data: normalizeTranslationResult(parsed), modelUsed: model };
  }
  if (outputText) {
    return { data: fallbackBlocksFromPlainText(outputText), modelUsed: model };
  }
  throw new Error('AI không trả về nội dung dịch cho trang này.');
}

async function translateWithCustomEndpoint(params: {
  apiUrl: string;
  modelName: string;
  imageBase64: string;
  mimeType: string;
  extractedText: string;
  pageNumber: number;
  totalPages: number;
  sourceLang: string;
  targetLang: string;
  glossary: string;
}): Promise<{ data: TranslationPayload; modelUsed: string }> {
  const endpointUrl = await validatePublicEndpoint(params.apiUrl);
  const model = params.modelName.trim().slice(0, MAX_MODEL_NAME_LENGTH);
  if (!model) {
    throw new Error('Vui lòng nhập Model Name cho API URL tùy chỉnh.');
  }

  const customApiKey = getCustomApiKey();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (customApiKey) {
    headers.Authorization = `Bearer ${customApiKey}`;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const schemaInstruction =
      '\n\nOutput MUST be strictly a JSON object matching: {"detectedLanguage": string, "summary": string, "sections": [{"id": string, "type": "meta"|"heading"|"subheading"|"paragraph"|"list"|"quote"|"table"|"image"|"caption", "text": string, "rows"?: string[][], "box"?: [ymin, xmin, ymax, xmax]}]}. For every figure/chart/photo/diagram/QR code, emit type="image" with its normalized 0..1000 box.';

    const body = {
      model,
      messages: [
        {
          role: 'system',
          content:
            buildSystemInstruction(params.sourceLang, params.targetLang, params.glossary) +
            schemaInstruction,
        },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: buildUserPrompt(params.pageNumber, params.totalPages, params.extractedText),
            },
            {
              type: 'image_url',
              image_url: {
                url: `data:${params.mimeType};base64,${params.imageBase64}`,
              },
            },
          ],
        },
      ],
      temperature: 0.2,
    };

    const response = await fetch(endpointUrl.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: 'error',
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(formatCustomHttpError(response.status, errorText, customApiKey));
    }

    const json = (await response.json()) as Record<string, unknown>;
    let contentText = '';
    const choices = json.choices;
    if (Array.isArray(choices) && choices[0] && typeof choices[0] === 'object') {
      const message = (choices[0] as Record<string, unknown>).message;
      if (message && typeof message === 'object') {
        const content = (message as Record<string, unknown>).content;
        if (typeof content === 'string') {
          contentText = content;
        } else if (Array.isArray(content)) {
          contentText = content
            .map((part) => {
              if (
                part &&
                typeof part === 'object' &&
                typeof (part as Record<string, unknown>).text === 'string'
              ) {
                return (part as Record<string, unknown>).text as string;
              }
              return '';
            })
            .join('\n');
        }
      }
    }

    if (!contentText.trim()) {
      throw new Error('Phản hồi từ API tùy chỉnh không chứa trường choices[0].message.content.');
    }

    const parsed = extractJsonFromText(contentText);
    if (parsed) {
      return { data: normalizeTranslationResult(parsed), modelUsed: model };
    }
    return { data: fallbackBlocksFromPlainText(contentText), modelUsed: model };
  } finally {
    clearTimeout(timeout);
  }
}

export async function runAiHealthCheck(rawBody: unknown): Promise<BackendResult> {
  const body = rawBody && typeof rawBody === 'object' ? (rawBody as Record<string, unknown>) : {};
  const provider = body.provider === 'custom' ? 'custom' : 'gemini';
  const rawApiUrl = typeof body.apiUrl === 'string' ? body.apiUrl.trim() : '';
  const rawModelName = typeof body.modelName === 'string' ? body.modelName.trim() : '';
  const apiUrl =
    rawApiUrl || (provider === 'custom' ? (process.env.CUSTOM_AI_API_URL || '').trim() : '');
  const modelName =
    rawModelName || (provider === 'custom' ? (process.env.CUSTOM_AI_MODEL_NAME || '').trim() : '');

  try {
    if (provider === 'gemini') {
      if (!process.env.GEMINI_API_KEY) {
        return {
          status: 400,
          body: {
            ok: false,
            message: 'Chưa tìm thấy biến môi trường GEMINI_API_KEY trên máy chủ.',
          },
        };
      }
      const model = sanitizeGeminiModel(modelName);
      const geminiClient = getGeminiClient();
      await geminiClient.interactions.create({
        model,
        input: 'Reply with OK',
        store: false,
      });
      return {
        status: 200,
        body: {
          ok: true,
          modelUsed: model,
          message: `Kết nối thành công tới Gemini (${model}).`,
        },
      };
    }

    const endpointUrl = await validatePublicEndpoint(apiUrl);
    const model = modelName.trim().slice(0, MAX_MODEL_NAME_LENGTH);
    if (!model) {
      return { status: 400, body: { ok: false, message: 'Vui lòng nhập Model Name.' } };
    }

    const customApiKey = getCustomApiKey();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (customApiKey) {
      headers.Authorization = `Bearer ${customApiKey}`;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const resp = await fetch(endpointUrl.toString(), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'Reply OK' }],
          max_tokens: 10,
        }),
        signal: controller.signal,
        redirect: 'error',
      });

      if (!resp.ok) {
        const rawText = await resp.text().catch(() => '');
        return {
          status: resp.status === 401 ? 401 : 400,
          body: {
            ok: false,
            message: formatCustomHttpError(resp.status, rawText, customApiKey),
          },
        };
      }

      return {
        status: 200,
        body: {
          ok: true,
          modelUsed: model,
          message: `Kết nối thành công tới ${endpointUrl.hostname} (${model}).`,
        },
      };
    } finally {
      clearTimeout(timeout);
    }
  } catch (err) {
    const formatted = formatFriendlyError(err);
    const status = formatted.status >= 400 && formatted.status < 600 ? formatted.status : 500;
    return { status, body: { ok: false, message: formatted.message } };
  }
}

export async function runTranslatePage(rawBody: unknown): Promise<BackendResult> {
  const body = rawBody && typeof rawBody === 'object' ? (rawBody as Record<string, unknown>) : {};
  const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType : 'image/jpeg';
  const extractedText =
    typeof body.extractedText === 'string'
      ? body.extractedText.slice(0, MAX_EXTRACTED_TEXT_LENGTH)
      : '';
  const pageNumber = Number.isFinite(Number(body.pageNumber)) ? Number(body.pageNumber) : 1;
  const totalPages = Number.isFinite(Number(body.totalPages)) ? Number(body.totalPages) : 1;
  const sourceLang = typeof body.sourceLang === 'string' ? body.sourceLang.slice(0, 60) : 'auto';
  const targetLang =
    typeof body.targetLang === 'string' ? body.targetLang.slice(0, 60) : 'Tiếng Việt';
  const glossary =
    typeof body.glossary === 'string' ? body.glossary.slice(0, MAX_GLOSSARY_LENGTH) : '';

  const rawConfig =
    body.aiConfig && typeof body.aiConfig === 'object'
      ? (body.aiConfig as Record<string, unknown>)
      : {};
  const provider = rawConfig.provider === 'custom' ? 'custom' : 'gemini';
  const rawApiUrl = typeof rawConfig.apiUrl === 'string' ? rawConfig.apiUrl.trim() : '';
  const rawModelName = typeof rawConfig.modelName === 'string' ? rawConfig.modelName.trim() : '';
  const apiUrl =
    rawApiUrl || (provider === 'custom' ? (process.env.CUSTOM_AI_API_URL || '').trim() : '');
  const modelName =
    rawModelName || (provider === 'custom' ? (process.env.CUSTOM_AI_MODEL_NAME || '').trim() : '');

  if (!imageBase64 || !ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
    return {
      status: 400,
      body: { error: 'Dữ liệu hình ảnh trang PDF không hợp lệ.' },
    };
  }

  try {
    const result =
      provider === 'custom'
        ? await translateWithCustomEndpoint({
            apiUrl,
            modelName,
            imageBase64,
            mimeType,
            extractedText,
            pageNumber,
            totalPages,
            sourceLang,
            targetLang,
            glossary,
          })
        : await translateWithGemini({
            imageBase64,
            mimeType,
            extractedText,
            pageNumber,
            totalPages,
            sourceLang,
            targetLang,
            glossary,
            modelName,
          });

    return {
      status: 200,
      body: {
        ...result.data,
        providerUsed: provider,
        modelUsed: result.modelUsed,
        translatedAt: Date.now(),
      },
    };
  } catch (err) {
    const formatted = formatFriendlyError(err);
    return { status: formatted.status, body: { error: formatted.message } };
  }
}

export async function readJsonBody(
  req: IncomingMessage & { body?: unknown }
): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      return req.body.trim() ? JSON.parse(req.body) : {};
    }
    if (Buffer.isBuffer(req.body)) {
      const text = req.body.toString('utf8').trim();
      return text ? JSON.parse(text) : {};
    }
    return req.body;
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new Error('Dữ liệu gửi lên vượt quá giới hạn cho phép.');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

export function sendJson(res: ServerResponse, status: number, payload: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}
