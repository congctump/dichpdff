import type { PageStatus, TranslatedPageData, ViewMode } from '../types';

const DB_NAME = 'dich-pdf-ai-db';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_PDF_FILES = 'pdfFiles';
const STORE_TRANSLATIONS = 'translations';
const ACTIVE_DOC_KEY = 'dich_pdf_ai_active_doc_v1';

export interface StoredPageMeta {
  pageNumber: number;
  width: number;
  height: number;
  thumbnailUrl: string;
  status: PageStatus;
  error?: string;
}

export interface SavedProjectSummary {
  docId: string;
  fileName: string;
  fileSize: number;
  totalPages: number;
  translatedCount: number;
  lastPage: number;
  fontSizePt: number;
  viewMode: ViewMode;
  createdAt: number;
  updatedAt: number;
  coverThumbnailUrl: string;
}

export interface SavedProjectRecord extends SavedProjectSummary {
  pagesMeta: StoredPageMeta[];
}

interface StoredTranslationRecord {
  key: string;
  docId: string;
  pageNumber: number;
  translation: TranslatedPageData;
  updatedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function isIndexedDbSupported(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase> {
  if (!isIndexedDbSupported()) {
    return Promise.reject(new Error('Trình duyệt không hỗ trợ lưu trữ IndexedDB.'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'docId' });
      }
      if (!db.objectStoreNames.contains(STORE_PDF_FILES)) {
        db.createObjectStore(STORE_PDF_FILES, { keyPath: 'docId' });
      }
      if (!db.objectStoreNames.contains(STORE_TRANSLATIONS)) {
        const txStore = db.createObjectStore(STORE_TRANSLATIONS, { keyPath: 'key' });
        txStore.createIndex('docId', 'docId', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Không thể mở cơ sở dữ liệu lưu tiến trình.'));
    };
  });

  return dbPromise;
}

function translationKey(docId: string, pageNumber: number): string {
  return `${docId}::${pageNumber}`;
}

function fallbackHash(bytes: Uint8Array, extra: string): string {
  let h1 = 0xdeadbeef ^ extra.length;
  let h2 = 0x41c6ce57 ^ extra.length;
  for (let i = 0; i < bytes.length; i++) {
    const ch = bytes[i];
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  for (let i = 0; i < extra.length; i++) {
    const ch = extra.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Generates a fast deterministic ID from file size + first/last 64KB so
 * re-uploading the exact same PDF automatically resumes saved translations.
 */
export async function computePdfDocId(file: File): Promise<string> {
  const chunkSize = 65536;
  const head = new Uint8Array(await file.slice(0, chunkSize).arrayBuffer());
  const tailStart = Math.max(0, file.size - chunkSize);
  const tail = new Uint8Array(await file.slice(tailStart, file.size).arrayBuffer());
  const meta = new TextEncoder().encode(`${file.size}:${file.name}`);

  const combined = new Uint8Array(meta.length + head.length + tail.length);
  combined.set(meta, 0);
  combined.set(head, meta.length);
  combined.set(tail, meta.length + head.length);

  try {
    if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
      const digest = await crypto.subtle.digest('SHA-256', combined);
      const hex = Array.from(new Uint8Array(digest))
        .slice(0, 12)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return `pdf-${hex}`;
    }
  } catch {
    // Fall back to synchronous hash below
  }

  return `pdf-${fallbackHash(combined, `${file.size}:${file.name}`)}`;
}

export function getLastActiveDocId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_DOC_KEY) || null;
  } catch {
    return null;
  }
}

export function setLastActiveDocId(docId: string | null): void {
  try {
    if (docId) {
      localStorage.setItem(ACTIVE_DOC_KEY, docId);
    } else {
      localStorage.removeItem(ACTIVE_DOC_KEY);
    }
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
}

export async function listSavedProjects(): Promise<SavedProjectSummary[]> {
  try {
    const db = await openDb();
    return await new Promise<SavedProjectSummary[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const req = tx.objectStore(STORE_PROJECTS).getAll();
      req.onsuccess = () => {
        const items = (req.result as SavedProjectRecord[]) ?? [];
        const summaries: SavedProjectSummary[] = items
          .map((p) => ({
            docId: p.docId,
            fileName: p.fileName,
            fileSize: p.fileSize,
            totalPages: p.totalPages,
            translatedCount: p.translatedCount,
            lastPage: p.lastPage,
            fontSizePt: p.fontSizePt,
            viewMode: p.viewMode,
            createdAt: p.createdAt,
            updatedAt: p.updatedAt,
            coverThumbnailUrl: p.coverThumbnailUrl,
          }))
          .sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(summaries);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveProject(record: SavedProjectRecord, pdfBlob?: Blob): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const stores = pdfBlob ? [STORE_PROJECTS, STORE_PDF_FILES] : [STORE_PROJECTS];
    const tx = db.transaction(stores, 'readwrite');
    tx.objectStore(STORE_PROJECTS).put(record);
    if (pdfBlob) {
      tx.objectStore(STORE_PDF_FILES).put({ docId: record.docId, blob: pdfBlob });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Không thể lưu tài liệu PDF.'));
    tx.onabort = () => reject(tx.error ?? new Error('Thao tác lưu tài liệu bị hủy.'));
  });
}

export async function saveProjectMeta(
  docId: string,
  patch: Partial<SavedProjectRecord>
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    const store = tx.objectStore(STORE_PROJECTS);
    const getReq = store.get(docId);
    getReq.onsuccess = () => {
      const existing = getReq.result as SavedProjectRecord | undefined;
      if (!existing) return;
      store.put({
        ...existing,
        ...patch,
        docId: existing.docId,
        updatedAt: Date.now(),
      });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function savePageTranslation(
  docId: string,
  pageNumber: number,
  translation: TranslatedPageData,
  translatedCount: number,
  pagesMeta?: StoredPageMeta[]
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_TRANSLATIONS, STORE_PROJECTS], 'readwrite');
    const record: StoredTranslationRecord = {
      key: translationKey(docId, pageNumber),
      docId,
      pageNumber,
      translation,
      updatedAt: Date.now(),
    };
    tx.objectStore(STORE_TRANSLATIONS).put(record);

    const projectStore = tx.objectStore(STORE_PROJECTS);
    const getReq = projectStore.get(docId);
    getReq.onsuccess = () => {
      const existing = getReq.result as SavedProjectRecord | undefined;
      if (!existing) return;
      projectStore.put({
        ...existing,
        translatedCount,
        ...(pagesMeta ? { pagesMeta } : {}),
        updatedAt: Date.now(),
      });
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Không thể lưu bản dịch trang.'));
  });
}

export async function loadSavedProject(docId: string): Promise<{
  project: SavedProjectRecord;
  blob: Blob | null;
  translations: Map<number, TranslatedPageData>;
} | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_PROJECTS, STORE_PDF_FILES, STORE_TRANSLATIONS], 'readonly');
      const projectReq = tx.objectStore(STORE_PROJECTS).get(docId);
      const fileReq = tx.objectStore(STORE_PDF_FILES).get(docId);
      const transReq = tx.objectStore(STORE_TRANSLATIONS).index('docId').getAll(docId);

      tx.oncomplete = () => {
        const project = projectReq.result as SavedProjectRecord | undefined;
        if (!project) {
          resolve(null);
          return;
        }
        const fileRow = fileReq.result as { docId: string; blob?: Blob } | undefined;
        const transRows = (transReq.result as StoredTranslationRecord[]) ?? [];
        const translations = new Map<number, TranslatedPageData>();
        for (const row of transRows) {
          if (row && typeof row.pageNumber === 'number' && row.translation) {
            translations.set(row.pageNumber, row.translation);
          }
        }
        resolve({
          project,
          blob: fileRow?.blob ?? null,
          translations,
        });
      };

      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return null;
  }
}

export async function deleteSavedProject(docId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_PDF_FILES, STORE_TRANSLATIONS], 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(docId);
    tx.objectStore(STORE_PDF_FILES).delete(docId);

    const transStore = tx.objectStore(STORE_TRANSLATIONS);
    const index = transStore.index('docId');
    const cursorReq = index.openCursor(IDBKeyRange.only(docId));
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };

    tx.oncomplete = () => {
      if (getLastActiveDocId() === docId) {
        setLastActiveDocId(null);
      }
      resolve();
    };
    tx.onerror = () => reject(tx.error ?? new Error('Không thể xóa tài liệu đã lưu.'));
  });
}

export function formatSavedTime(timestamp: number): string {
  const d = new Date(timestamp);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) {
    return `Hôm nay ${hh}:${mm}`;
  }
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mo}/${d.getFullYear()} ${hh}:${mm}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
