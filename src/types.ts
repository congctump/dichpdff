export type AiProvider = 'gemini' | 'custom';

export interface SavedEndpointProfile {
  id: string;
  apiUrl: string;
  modelName: string;
  updatedAt: number;
}

export interface AiSettings {
  provider: AiProvider;
  apiUrl: string;
  modelName: string;
  geminiModelName?: string;
  customModelName?: string;
  savedProfiles?: SavedEndpointProfile[];
  sourceLang: string;
  targetLang: string;
  glossary: string;
  includeTextLayer: boolean;
}

export interface ServerCapabilities {
  geminiConfigured: boolean;
  customKeyConfigured: boolean;
  defaultGeminiModel: string;
  defaultCustomApiUrl?: string;
  defaultCustomModel?: string;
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

export interface TranslatedSection {
  id: string;
  type: SectionType;
  text: string;
  /** Optional rows for type === 'table' */
  rows?: string[][];
  /** Optional normalized bounding box [ymin, xmin, ymax, xmax] (0..1000) for type === 'image' */
  box?: [number, number, number, number];
  /** Cropped data URL from the original PDF page for type === 'image' */
  imageDataUrl?: string;
}

export type PageStatus = 'idle' | 'translating' | 'done' | 'error';

export interface TranslatedPageData {
  detectedLanguage?: string;
  summary?: string;
  sections: TranslatedSection[];
  providerUsed: AiProvider;
  modelUsed: string;
  translatedAt: number;
}

export interface PdfPageItem {
  pageNumber: number;
  width: number;
  height: number;
  thumbnailUrl: string;
  status: PageStatus;
  error?: string;
  translation?: TranslatedPageData;
}

export type ViewMode = 'split' | 'translated';

export type ExportFormat = 'pdf-clean' | 'pdf-split' | 'html' | 'markdown' | 'txt' | 'json';

export interface ExportOptions {
  format: ExportFormat;
  scope: 'all-translated' | 'current';
  fontSizePt: number;
  includePageHeader: boolean;
}
