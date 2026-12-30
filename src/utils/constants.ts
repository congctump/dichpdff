import type { AiSettings, SavedEndpointProfile } from '../types';

export const SETTINGS_STORAGE_KEY = 'dich_pdf_ai_settings_v1';
const MAX_SAVED_PROFILES = 10;

export const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: 'gemini',
  apiUrl: '',
  modelName: 'gemini-helium',
  geminiModelName: 'gemini-helium',
  customModelName: '',
  savedProfiles: [],
  sourceLang: 'auto',
  targetLang: 'Tiếng Việt',
  glossary: '',
  includeTextLayer: true,
};

export const GEMINI_MODEL_PRESETS = [
  { id: 'gemini-helium', label: 'gemini-helium (Nhanh, mặc định)' },
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (Siêu nhẹ)' },
];

export const SOURCE_LANGUAGES = [
  { value: 'auto', label: 'Tự phát hiện' },
  { value: 'English', label: 'Tiếng Anh' },
  { value: 'Japanese', label: 'Tiếng Nhật' },
  { value: 'Korean', label: 'Tiếng Hàn' },
  { value: 'Chinese', label: 'Tiếng Trung' },
  { value: 'French', label: 'Tiếng Pháp' },
  { value: 'German', label: 'Tiếng Đức' },
  { value: 'Russian', label: 'Tiếng Nga' },
  { value: 'Spanish', label: 'Tiếng Tây Ban Nha' },
];

export const TARGET_LANGUAGES = [
  { value: 'Tiếng Việt', label: 'Tiếng Việt' },
  { value: 'Tiếng Anh (English)', label: 'Tiếng Anh' },
  { value: 'Tiếng Nhật (Japanese)', label: 'Tiếng Nhật' },
  { value: 'Tiếng Hàn (Korean)', label: 'Tiếng Hàn' },
  { value: 'Tiếng Trung Giản thể (Simplified Chinese)', label: 'Tiếng Trung' },
  { value: 'Tiếng Pháp (French)', label: 'Tiếng Pháp' },
];

function sanitizeSavedProfiles(raw: unknown): SavedEndpointProfile[] {
  if (!Array.isArray(raw)) return [];
  const clean: SavedEndpointProfile[] = [];
  for (const item of raw.slice(0, MAX_SAVED_PROFILES)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const apiUrl = typeof obj.apiUrl === 'string' ? obj.apiUrl.trim() : '';
    const modelName = typeof obj.modelName === 'string' ? obj.modelName.trim() : '';
    if (!apiUrl || !modelName) continue;
    clean.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `${apiUrl}::${modelName}`,
      apiUrl,
      modelName,
      updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now(),
    });
  }
  return clean.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function upsertEndpointProfile(
  profiles: SavedEndpointProfile[] | undefined,
  apiUrl: string,
  modelName: string
): SavedEndpointProfile[] {
  const cleanUrl = apiUrl.trim();
  const cleanModel = modelName.trim();
  if (!cleanUrl || !cleanModel) return profiles ?? [];
  const id = `${cleanUrl.toLowerCase()}::${cleanModel.toLowerCase()}`;
  const rest = (profiles ?? []).filter(
    (p) => `${p.apiUrl.trim().toLowerCase()}::${p.modelName.trim().toLowerCase()}` !== id
  );
  return [{ id, apiUrl: cleanUrl, modelName: cleanModel, updatedAt: Date.now() }, ...rest].slice(
    0,
    MAX_SAVED_PROFILES
  );
}

export function loadSavedSettings(): AiSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AI_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AiSettings>;
    const provider = parsed.provider === 'custom' ? 'custom' : 'gemini';
    const rawModel = typeof parsed.modelName === 'string' ? parsed.modelName.trim() : '';
    const geminiModelName =
      typeof parsed.geminiModelName === 'string' && parsed.geminiModelName.trim()
        ? parsed.geminiModelName.trim()
        : provider === 'gemini' && rawModel
          ? rawModel
          : DEFAULT_AI_SETTINGS.geminiModelName!;
    const customModelName =
      typeof parsed.customModelName === 'string'
        ? parsed.customModelName.trim()
        : provider === 'custom'
          ? rawModel
          : '';
    const apiUrl = typeof parsed.apiUrl === 'string' ? parsed.apiUrl.trim() : '';
    const savedProfiles = sanitizeSavedProfiles(parsed.savedProfiles);

    return {
      provider,
      apiUrl,
      modelName: provider === 'custom' ? customModelName : geminiModelName,
      geminiModelName,
      customModelName,
      savedProfiles,
      sourceLang:
        typeof parsed.sourceLang === 'string' ? parsed.sourceLang : DEFAULT_AI_SETTINGS.sourceLang,
      targetLang:
        typeof parsed.targetLang === 'string' ? parsed.targetLang : DEFAULT_AI_SETTINGS.targetLang,
      glossary: typeof parsed.glossary === 'string' ? parsed.glossary : '',
      includeTextLayer:
        typeof parsed.includeTextLayer === 'boolean'
          ? parsed.includeTextLayer
          : DEFAULT_AI_SETTINGS.includeTextLayer,
    };
  } catch {
    return { ...DEFAULT_AI_SETTINGS };
  }
}

export function saveSettings(settings: AiSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}
