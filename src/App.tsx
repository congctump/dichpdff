import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Square,
  AlertCircle,
  PanelRight,
  Languages,
  CheckCircle2,
  X,
} from 'lucide-react';
import type {
  AiSettings,
  ExportOptions,
  PdfPageItem,
  ServerCapabilities,
  TranslatedPageData,
  TranslatedSection,
  ViewMode,
} from './types';
import { loadSavedSettings, saveSettings } from './utils/constants';
import {
  cropImageRegionsFromPage,
  extractPageText,
  loadPdfFromBlob,
  loadPdfFromFile,
  renderPageToDataUrl,
} from './utils/pdfEngine';
import {
  computePdfDocId,
  deleteSavedProject,
  getLastActiveDocId,
  listSavedProjects,
  loadSavedProject,
  savePageTranslation,
  saveProject,
  saveProjectMeta,
  setLastActiveDocId,
} from './utils/historyStore';
import type { SavedProjectSummary, StoredPageMeta } from './utils/historyStore';
import { exportTranslatedFile } from './utils/exportUtils';
import { EmptyDropzone } from './components/EmptyDropzone';
import { TranslatedPageView } from './components/TranslatedPageView';
import { BlockEditorPanel } from './components/BlockEditorPanel';
import { AiSettingsModal } from './components/AiSettingsModal';
import { ExportModal } from './components/ExportModal';
import { HistoryModal } from './components/HistoryModal';

function toPagesMeta(items: PdfPageItem[]): StoredPageMeta[] {
  return items.map((p) => ({
    pageNumber: p.pageNumber,
    width: p.width,
    height: p.height,
    thumbnailUrl: p.thumbnailUrl,
    status: p.status === 'translating' ? 'idle' : p.status,
    ...(p.error ? { error: p.error } : {}),
  }));
}

export default function App() {
  const [aiSettings, setAiSettings] = useState<AiSettings>(() => loadSavedSettings());
  const [capabilities, setCapabilities] = useState<ServerCapabilities | null>(null);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const pdfDestroyRef = useRef<(() => Promise<void>) | null>(null);
  const [fileName, setFileName] = useState('');
  const [pages, setPages] = useState<PdfPageItem[]>([]);
  const [currentPage, setCurrentPage] = useState(1);

  const [isLoadingPdf, setIsLoadingPdf] = useState(false);
  const [loadingProgress, setLoadingProgress] = useState('');

  const [currentImageUrl, setCurrentImageUrl] = useState('');
  const [isRenderingPage, setIsRenderingPage] = useState(false);
  const imageCacheRef = useRef<Map<number, string>>(new Map());

  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [fontSizePt, setFontSizePt] = useState(10.5);
  const [showEditorPanel, setShowEditorPanel] = useState(false);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);

  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0 });
  const batchCancelRef = useRef(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState('');

  const [savedProjects, setSavedProjects] = useState<SavedProjectSummary[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const activeDocIdRef = useRef<string | null>(null);
  const pagesRef = useRef<PdfPageItem[]>([]);
  const metaSaveTimerRef = useRef<number | null>(null);
  const pageEditSaveTimerRef = useRef<number | null>(null);
  const didAutoRestoreRef = useRef(false);

  const [notice, setNotice] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const hiddenFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    activeDocIdRef.current = activeDocId;
  }, [activeDocId]);

  useEffect(() => {
    pagesRef.current = pages;
  }, [pages]);

  const refreshSavedProjects = useCallback(async () => {
    const list = await listSavedProjects();
    setSavedProjects(list);
  }, []);

  const activePageItem = useMemo(
    () => pages.find((p) => p.pageNumber === currentPage) ?? null,
    [pages, currentPage]
  );

  const translatedCount = useMemo(
    () => pages.filter((p) => p.status === 'done' && p.translation).length,
    [pages]
  );

  useEffect(() => {
    fetch('/api/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ServerCapabilities | null) => {
        if (!data) return;
        setCapabilities(data);
        if (data.defaultCustomApiUrl || data.defaultCustomModel) {
          setAiSettings((prev) => {
            const nextApiUrl = prev.apiUrl || data.defaultCustomApiUrl || '';
            const nextCustomModel = prev.customModelName || data.defaultCustomModel || '';
            if (nextApiUrl === prev.apiUrl && nextCustomModel === prev.customModelName) {
              return prev;
            }
            return {
              ...prev,
              apiUrl: nextApiUrl,
              customModelName: nextCustomModel,
              ...(prev.provider === 'custom' && !prev.modelName && nextCustomModel
                ? { modelName: nextCustomModel }
                : {}),
            };
          });
        }
      })
      .catch(() => {
        // Ignore initial capability check failure
      });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5500);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSettingsOpen(false);
        setExportOpen(false);
        setHistoryOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      const isEditing =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if (isEditing || settingsOpen || exportOpen || historyOpen || pages.length === 0) return;

      if (e.key === 'ArrowLeft') {
        setCurrentPage((p) => Math.max(1, p - 1));
      } else if (e.key === 'ArrowRight') {
        setCurrentPage((p) => Math.min(pages.length, p + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pages.length, settingsOpen, exportOpen, historyOpen]);

  // Persist reading position & layout preferences for the active saved PDF
  useEffect(() => {
    const docId = activeDocIdRef.current;
    if (!docId || !pdfDoc) return;
    if (metaSaveTimerRef.current) window.clearTimeout(metaSaveTimerRef.current);
    metaSaveTimerRef.current = window.setTimeout(() => {
      saveProjectMeta(docId, {
        lastPage: currentPage,
        fontSizePt,
        viewMode,
      }).catch(() => {});
    }, 300);
    return () => {
      if (metaSaveTimerRef.current) window.clearTimeout(metaSaveTimerRef.current);
    };
  }, [pdfDoc, currentPage, fontSizePt, viewMode]);

  const schedulePageEditSave = useCallback((pageNumber: number) => {
    const docId = activeDocIdRef.current;
    if (!docId) return;
    if (pageEditSaveTimerRef.current) window.clearTimeout(pageEditSaveTimerRef.current);
    pageEditSaveTimerRef.current = window.setTimeout(() => {
      const currentPages = pagesRef.current;
      const target = currentPages.find((p) => p.pageNumber === pageNumber);
      if (!target?.translation) return;
      const doneCount = currentPages.filter((p) => p.status === 'done' && p.translation).length;
      savePageTranslation(docId, pageNumber, target.translation, doneCount, toPagesMeta(currentPages))
        .then(() => refreshSavedProjects())
        .catch(() => {});
    }, 350);
  }, [refreshSavedProjects]);

  useEffect(() => {
    if (!pdfDoc || !currentPage) {
      setCurrentImageUrl('');
      return;
    }

    let cancelled = false;
    setSelectedSectionId(null);

    const cached = imageCacheRef.current.get(currentPage);
    if (cached) {
      setCurrentImageUrl(cached);
      setIsRenderingPage(false);
      return;
    }

    setIsRenderingPage(true);
    renderPageToDataUrl(pdfDoc, currentPage, 1320, 'image/jpeg', 0.86)
      .then((res) => {
        if (cancelled) return;
        imageCacheRef.current.set(currentPage, res.dataUrl);
        setCurrentImageUrl(res.dataUrl);
      })
      .catch((err) => {
        if (cancelled) return;
        setNotice({
          type: 'error',
          text: err instanceof Error ? err.message : 'Không thể hiển thị trang PDF này.',
        });
      })
      .finally(() => {
        if (!cancelled) setIsRenderingPage(false);
      });

    return () => {
      cancelled = true;
    };
  }, [pdfDoc, currentPage]);

  const handleSaveSettings = (next: AiSettings) => {
    setAiSettings(next);
    saveSettings(next);
    setNotice({
      type: 'success',
      text: `Đã lưu cấu hình AI (${next.provider === 'gemini' ? 'Gemini' : 'API tùy chỉnh'} · ${next.modelName}).`,
    });
  };

  const handleOpenSavedProject = useCallback(
    async (docId: string, silentIfMissing = false): Promise<boolean> => {
      if (isBatchRunning) {
        batchCancelRef.current = true;
      }
      setNotice(null);
      setIsLoadingPdf(true);
      setLoadingProgress('Đang khôi phục bản dịch đã lưu...');

      try {
        const stored = await loadSavedProject(docId);
        if (!stored) {
          if (!silentIfMissing) {
            setNotice({ type: 'error', text: 'Không tìm thấy bản lưu này trong trình duyệt.' });
          }
          setLastActiveDocId(null);
          await refreshSavedProjects();
          return false;
        }
        if (!stored.blob) {
          if (!silentIfMissing) {
            setNotice({
              type: 'error',
              text: 'File PDF gốc không còn trong bộ nhớ trình duyệt. Vui lòng chọn lại đúng file đó để khôi phục các trang đã dịch.',
            });
          }
          return false;
        }

        const opened = await loadPdfFromBlob(stored.blob);
        if (pdfDestroyRef.current) {
          pdfDestroyRef.current().catch(() => {});
        }

        const restoredPages: PdfPageItem[] = stored.project.pagesMeta.map((meta) => {
          const translation = stored.translations.get(meta.pageNumber);
          return {
            ...meta,
            status: translation ? 'done' : meta.status === 'translating' ? 'idle' : meta.status,
            ...(translation ? { translation } : {}),
          };
        });

        const safeLastPage = Math.max(
          1,
          Math.min(restoredPages.length || 1, stored.project.lastPage || 1)
        );
        const doneCount = restoredPages.filter((p) => p.status === 'done' && p.translation).length;

        pdfDestroyRef.current = opened.destroy;
        imageCacheRef.current.clear();
        activeDocIdRef.current = docId;
        pagesRef.current = restoredPages;
        setActiveDocId(docId);
        setLastActiveDocId(docId);
        setPdfDoc(opened.doc);
        setFileName(stored.project.fileName);
        setPages(restoredPages);
        setCurrentPage(safeLastPage);
        setFontSizePt(stored.project.fontSizePt || 10.5);
        setViewMode(stored.project.viewMode || 'split');
        setCurrentImageUrl('');
        setSelectedSectionId(null);

        if (doneCount > 0) {
          setNotice({
            type: 'success',
            text: `Đã mở lại "${stored.project.fileName}" (${doneCount}/${restoredPages.length} trang đã dịch).`,
          });
        }
        return true;
      } catch (err) {
        if (!silentIfMissing) {
          setNotice({
            type: 'error',
            text: err instanceof Error ? `Không thể mở bản lưu: ${err.message}` : 'Không thể mở bản lưu.',
          });
        }
        return false;
      } finally {
        setIsLoadingPdf(false);
        setLoadingProgress('');
      }
    },
    [isBatchRunning, refreshSavedProjects]
  );

  // Load saved history and auto-restore last opened PDF on startup
  useEffect(() => {
    if (didAutoRestoreRef.current) return;
    didAutoRestoreRef.current = true;

    (async () => {
      await refreshSavedProjects();
      const lastId = getLastActiveDocId();
      if (lastId) {
        await handleOpenSavedProject(lastId, true);
      }
    })();
  }, [refreshSavedProjects, handleOpenSavedProject]);

  const handleDeleteSavedProject = useCallback(
    async (docId: string) => {
      try {
        await deleteSavedProject(docId);
        if (activeDocIdRef.current === docId) {
          if (isBatchRunning) batchCancelRef.current = true;
          if (pdfDestroyRef.current) {
            pdfDestroyRef.current().catch(() => {});
            pdfDestroyRef.current = null;
          }
          imageCacheRef.current.clear();
          activeDocIdRef.current = null;
          setActiveDocId(null);
          setPdfDoc(null);
          setFileName('');
          setPages([]);
          setCurrentPage(1);
          setCurrentImageUrl('');
          setSelectedSectionId(null);
        }
        await refreshSavedProjects();
        setNotice({ type: 'success', text: 'Đã xóa bản lưu khỏi trình duyệt.' });
      } catch (err) {
        setNotice({
          type: 'error',
          text: err instanceof Error ? err.message : 'Không thể xóa bản lưu.',
        });
      }
    },
    [isBatchRunning, refreshSavedProjects]
  );

  const handleLoadFile = async (file: File) => {
    if (isBatchRunning) {
      batchCancelRef.current = true;
    }
    setNotice(null);
    setIsLoadingPdf(true);
    setLoadingProgress('Đang đọc cấu trúc file...');

    try {
      const [docId, loaded] = await Promise.all([
        computePdfDocId(file),
        loadPdfFromFile(file, (curr, total) => {
          setLoadingProgress(`Đang tạo ảnh xem trước trang ${curr}/${total}...`);
        }),
      ]);

      const existing = await loadSavedProject(docId);
      const mergedPages: PdfPageItem[] = existing
        ? loaded.pages.map((p) => {
            const savedTx = existing.translations.get(p.pageNumber);
            if (!savedTx) return p;
            return { ...p, status: 'done', translation: savedTx };
          })
        : loaded.pages;
      const doneCount = mergedPages.filter((p) => p.status === 'done' && p.translation).length;
      const startPage = existing
        ? Math.max(1, Math.min(mergedPages.length, existing.project.lastPage || 1))
        : 1;
      const nextFontSize = existing?.project.fontSizePt || fontSizePt;
      const nextViewMode = existing?.project.viewMode || 'split';

      if (pdfDestroyRef.current) {
        pdfDestroyRef.current().catch(() => {});
      }

      pdfDestroyRef.current = loaded.destroy;
      imageCacheRef.current.clear();
      activeDocIdRef.current = docId;
      pagesRef.current = mergedPages;
      setActiveDocId(docId);
      setLastActiveDocId(docId);
      setPdfDoc(loaded.doc);
      setFileName(loaded.fileName);
      setPages(mergedPages);
      setCurrentPage(startPage);
      setFontSizePt(nextFontSize);
      setCurrentImageUrl('');
      setSelectedSectionId(null);
      setViewMode(nextViewMode);

      const now = Date.now();
      saveProject(
        {
          docId,
          fileName: loaded.fileName,
          fileSize: file.size,
          totalPages: mergedPages.length,
          translatedCount: doneCount,
          lastPage: startPage,
          fontSizePt: nextFontSize,
          viewMode: nextViewMode,
          createdAt: existing?.project.createdAt ?? now,
          updatedAt: now,
          coverThumbnailUrl: mergedPages[0]?.thumbnailUrl ?? '',
          pagesMeta: toPagesMeta(mergedPages),
        },
        file
      )
        .then(() => refreshSavedProjects())
        .catch(() => {
          // Storage quota exceeded or unavailable; keep working in-memory
        });

      if (doneCount > 0) {
        setNotice({
          type: 'success',
          text: `Đã tự động khôi phục ${doneCount}/${mergedPages.length} trang đã dịch trước đó.`,
        });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof Error
            ? `Không thể mở file PDF: ${err.message}`
            : 'Không thể mở file PDF. Vui lòng kiểm tra file không bị hỏng hoặc khóa mật khẩu.',
      });
    } finally {
      setIsLoadingPdf(false);
      setLoadingProgress('');
    }
  };

  const translateSinglePage = useCallback(
    async (pageNumber: number): Promise<boolean> => {
      if (!pdfDoc) return false;

      if (aiSettings.provider === 'custom' && (!aiSettings.apiUrl.trim() || !aiSettings.modelName.trim())) {
        setNotice({
          type: 'error',
          text: 'Vui lòng cấu hình API URL và Model Name trước khi dịch.',
        });
        setSettingsOpen(true);
        return false;
      }

      setPages((prev) =>
        prev.map((p) =>
          p.pageNumber === pageNumber ? { ...p, status: 'translating', error: undefined } : p
        )
      );

      try {
        let rendered = await renderPageToDataUrl(pdfDoc, pageNumber, 1200, 'image/jpeg', 0.8, 1800);
        // Keep payload comfortably under Vercel Serverless 4.5 MB request body limit
        if (rendered.base64.length > 2_800_000) {
          rendered = await renderPageToDataUrl(pdfDoc, pageNumber, 960, 'image/jpeg', 0.62, 1500);
        }
        if (rendered.base64.length > 3_100_000) {
          rendered = await renderPageToDataUrl(pdfDoc, pageNumber, 760, 'image/jpeg', 0.5, 1200);
        }
        const extractedText = aiSettings.includeTextLayer
          ? await extractPageText(pdfDoc, pageNumber)
          : '';

        const response = await fetch('/api/translate-page', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: rendered.base64,
            mimeType: 'image/jpeg',
            extractedText,
            pageNumber,
            totalPages: pdfDoc.numPages,
            sourceLang: aiSettings.sourceLang,
            targetLang: aiSettings.targetLang,
            glossary: aiSettings.glossary,
            aiConfig: {
              provider: aiSettings.provider,
              apiUrl: aiSettings.apiUrl,
              modelName: aiSettings.modelName,
            },
          }),
        });

        const rawText = await response.text();
        let payload: (TranslatedPageData & { error?: string }) | null = null;
        try {
          payload = rawText ? (JSON.parse(rawText) as TranslatedPageData & { error?: string }) : null;
        } catch {
          payload = null;
        }

        if (!response.ok || !payload) {
          const fallbackMessage =
            response.status === 413
              ? 'Ảnh trang PDF quá lớn vượt giới hạn 4.5 MB của Vercel (HTTP 413). Vui lòng thử lại hoặc nén file PDF.'
              : response.status === 404
                ? 'Không tìm thấy endpoint máy chủ /api/translate-page (HTTP 404). Hãy đảm bảo đã push thư mục api/, lib/ và vercel.json lên Vercel.'
                : response.status === 504
                  ? 'Yêu cầu dịch quá thời gian chờ trên máy chủ (HTTP 504). Vui lòng thử lại hoặc chọn model nhanh hơn.'
                  : `Máy chủ phản hồi lỗi (${response.status}). Vui lòng thử lại.`;
          throw new Error(payload?.error || fallbackMessage);
        }

        const sectionsWithImages = await cropImageRegionsFromPage(
          pdfDoc,
          pageNumber,
          payload.sections ?? []
        );

        const finalTranslation: TranslatedPageData = {
          ...payload,
          sections: sectionsWithImages,
        };

        const nextPagesSnapshot = pagesRef.current.map((p) =>
          p.pageNumber === pageNumber
            ? {
                ...p,
                status: 'done' as const,
                error: undefined,
                translation: finalTranslation,
              }
            : p
        );
        pagesRef.current = nextPagesSnapshot;
        setPages(nextPagesSnapshot);

        const docId = activeDocIdRef.current;
        if (docId) {
          const doneCount = nextPagesSnapshot.filter((p) => p.status === 'done' && p.translation).length;
          savePageTranslation(
            docId,
            pageNumber,
            finalTranslation,
            doneCount,
            toPagesMeta(nextPagesSnapshot)
          )
            .then(() => refreshSavedProjects())
            .catch(() => {});
        }
        return true;
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : '';
        const isNetworkDrop =
          /load failed|failed to fetch|networkerror|aborted/i.test(rawMsg);
        const message = isNetworkDrop
          ? 'Mất kết nối hoặc quá thời gian chờ khi dịch trang này. Vui lòng thử lại hoặc kiểm tra API URL / Model.'
          : rawMsg || 'Đã xảy ra lỗi khi dịch trang này.';
        setPages((prev) =>
          prev.map((p) =>
            p.pageNumber === pageNumber ? { ...p, status: 'error', error: message } : p
          )
        );
        setNotice({ type: 'error', text: `Trang ${pageNumber}: ${message}` });
        return false;
      }
    },
    [pdfDoc, aiSettings, refreshSavedProjects]
  );

  const handleTranslateAll = async () => {
    if (!pdfDoc || isBatchRunning) return;
    const targets = pages.filter((p) => p.status !== 'done').map((p) => p.pageNumber);
    if (targets.length === 0) {
      setNotice({ type: 'success', text: 'Tất cả các trang đã được dịch xong.' });
      return;
    }

    batchCancelRef.current = false;
    setIsBatchRunning(true);
    setBatchProgress({ current: 0, total: targets.length });

    let succeeded = 0;
    for (let i = 0; i < targets.length; i++) {
      if (batchCancelRef.current) break;
      const pageNum = targets[i];
      setCurrentPage(pageNum);
      setBatchProgress({ current: i + 1, total: targets.length });
      const ok = await translateSinglePage(pageNum);
      if (ok) succeeded++;
    }

    setIsBatchRunning(false);
    if (!batchCancelRef.current) {
      setNotice({
        type: succeeded === targets.length ? 'success' : 'error',
        text: `Đã dịch xong ${succeeded}/${targets.length} trang. Bạn có thể bấm "Xuất PDF" để tải về.`,
      });
    }
  };

  const handleUpdateSection = (sectionId: string, patch: Partial<TranslatedSection>) => {
    setPages((prev) =>
      prev.map((p) => {
        if (p.pageNumber !== currentPage || !p.translation) return p;
        return {
          ...p,
          translation: {
            ...p.translation,
            sections: p.translation.sections.map((s) =>
              s.id === sectionId ? { ...s, ...patch } : s
            ),
          },
        };
      })
    );
    schedulePageEditSave(currentPage);
  };

  const handleMoveSection = (sectionId: string, direction: -1 | 1) => {
    setPages((prev) =>
      prev.map((p) => {
        if (p.pageNumber !== currentPage || !p.translation) return p;
        const list = [...p.translation.sections];
        const idx = list.findIndex((s) => s.id === sectionId);
        const target = idx + direction;
        if (idx < 0 || target < 0 || target >= list.length) return p;
        const [item] = list.splice(idx, 1);
        list.splice(target, 0, item);
        return {
          ...p,
          translation: { ...p.translation, sections: list },
        };
      })
    );
    schedulePageEditSave(currentPage);
  };

  const handleDeleteSection = (sectionId: string) => {
    setPages((prev) =>
      prev.map((p) => {
        if (p.pageNumber !== currentPage || !p.translation) return p;
        return {
          ...p,
          translation: {
            ...p.translation,
            sections: p.translation.sections.filter((s) => s.id !== sectionId),
          },
        };
      })
    );
    schedulePageEditSave(currentPage);
  };

  const handleAddSection = () => {
    const newId = `manual-${Date.now()}`;
    const newSection: TranslatedSection = {
      id: newId,
      type: 'paragraph',
      text: 'Nhập nội dung tiếng Việt tại đây...',
    };

    setPages((prev) =>
      prev.map((p) => {
        if (p.pageNumber !== currentPage) return p;
        const base: TranslatedPageData = p.translation ?? {
          sections: [],
          providerUsed: aiSettings.provider,
          modelUsed: aiSettings.modelName,
          translatedAt: Date.now(),
        };
        return {
          ...p,
          status: 'done',
          translation: {
            ...base,
            sections: [...base.sections, newSection],
          },
        };
      })
    );
    setSelectedSectionId(newId);
    setShowEditorPanel(true);
    schedulePageEditSave(currentPage);
  };

  const handleExport = async (options: ExportOptions) => {
    if (!pdfDoc) return;
    setIsExporting(true);
    setExportProgress('Đang chuẩn bị dữ liệu...');

    try {
      await exportTranslatedFile({
        doc: pdfDoc,
        fileName,
        pages,
        currentPageNumber: currentPage,
        options,
        onProgress: (_curr, _total, label) => setExportProgress(label),
      });
      setExportOpen(false);
      setNotice({ type: 'success', text: 'Đã xuất và tải xuống file bản dịch thành công.' });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể xuất file dịch.',
      });
    } finally {
      setIsExporting(false);
      setExportProgress('');
    }
  };

  const isCurrentTranslating = activePageItem?.status === 'translating';

  return (
    <div className="h-screen w-full flex flex-col bg-[#F4F5F7] text-slate-900 overflow-hidden">
      <input
        ref={hiddenFileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleLoadFile(file);
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Zone 1 - Zone 2 - Zone 3 Top Bar */}
      <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-5 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => {
            if (!pdfDoc) hiddenFileInputRef.current?.click();
          }}
          className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          Dịch PDF AI
        </button>

        <nav className="flex items-center gap-6 text-sm font-medium text-slate-600">
          <button
            type="button"
            onClick={() => hiddenFileInputRef.current?.click()}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Tải PDF
          </button>
          <button
            type="button"
            onClick={() => {
              refreshSavedProjects();
              setHistoryOpen(true);
            }}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Lịch sử
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Cấu hình AI
          </button>
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            disabled={!pdfDoc}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40"
          >
            Xuất file
          </button>
        </nav>

        <div className="flex items-center shrink-0">
          {pdfDoc ? (
            <button
              type="button"
              onClick={() => translateSinglePage(currentPage)}
              disabled={isCurrentTranslating || isBatchRunning}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-55"
            >
              {isCurrentTranslating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Languages className="w-3.5 h-3.5" />
              )}
              {activePageItem?.status === 'done' ? 'Dịch lại trang' : 'Dịch trang này'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => hiddenFileInputRef.current?.click()}
              className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Chọn file PDF
            </button>
          )}
        </div>
      </header>

      {notice && (
        <div
          className={`shrink-0 px-5 py-2 border-b text-xs flex items-center justify-between gap-4 ${
            notice.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {notice.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span className="truncate">{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="p-0.5 hover:opacity-70 shrink-0"
            aria-label="Đóng thông báo"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {!pdfDoc ? (
        <EmptyDropzone
          isLoadingPdf={isLoadingPdf}
          loadingProgress={loadingProgress}
          aiSettings={aiSettings}
          savedProjects={savedProjects}
          onSelectFile={handleLoadFile}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenProject={(docId) => handleOpenSavedProject(docId)}
          onDeleteProject={(docId) => handleDeleteSavedProject(docId)}
        />
      ) : (
        <>
          {/* Clean workspace toolbar */}
          <div className="shrink-0 bg-white border-b border-slate-200 px-4 py-2 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg shrink-0">
                {(
                  [
                    { id: 'split', label: 'Song song' },
                    { id: 'translated', label: 'Trang PDF dịch' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setViewMode(mode.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      viewMode === mode.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              <div className="hidden md:flex items-center gap-1.5 text-xs text-slate-500 min-w-0">
                <span className="truncate max-w-[180px] text-slate-700 font-medium">
                  {fileName}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums whitespace-nowrap">
                  Đã dịch {translatedCount}/{pages.length}
                </span>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  title={
                    aiSettings.provider === 'custom'
                      ? `${aiSettings.apiUrl || capabilities?.defaultCustomApiUrl || ''} · ${aiSettings.modelName}`
                      : `Gemini · ${aiSettings.modelName || 'gemini-helium'}`
                  }
                  className="font-mono truncate max-w-[190px] text-slate-600 hover:text-teal-700 transition-colors"
                >
                  {aiSettings.provider === 'custom' && (aiSettings.apiUrl || capabilities?.defaultCustomApiUrl)
                    ? `${aiSettings.modelName || capabilities?.defaultCustomModel || 'custom'} (${(() => {
                        try {
                          return new URL(aiSettings.apiUrl || capabilities?.defaultCustomApiUrl || '').hostname;
                        } catch {
                          return 'API';
                        }
                      })()})`
                    : aiSettings.modelName || 'gemini-helium'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 border border-slate-200 rounded-md px-1 py-0.5 bg-white">
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage <= 1}
                  className="p-1 text-slate-600 hover:text-slate-900 disabled:opacity-35"
                  aria-label="Trang trước"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-xs font-mono text-slate-700 px-1.5 tabular-nums whitespace-nowrap">
                  {currentPage} / {pages.length}
                </span>
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.min(pages.length, p + 1))}
                  disabled={currentPage >= pages.length}
                  className="p-1 text-slate-600 hover:text-slate-900 disabled:opacity-35"
                  aria-label="Trang sau"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-1.5 px-1">
                <span className="text-[11px] text-slate-500 whitespace-nowrap">Cỡ chữ</span>
                <input
                  type="range"
                  min={8.5}
                  max={13}
                  step={0.5}
                  value={fontSizePt}
                  onChange={(e) => setFontSizePt(Number(e.target.value))}
                  className="w-16 accent-teal-700"
                  aria-label="Cỡ chữ trang PDF dịch"
                />
                <span className="text-[11px] font-mono text-slate-600 tabular-nums w-9">
                  {fontSizePt}pt
                </span>
              </div>

              {isBatchRunning ? (
                <button
                  type="button"
                  onClick={() => {
                    batchCancelRef.current = true;
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 transition-colors whitespace-nowrap tabular-nums"
                >
                  <Square className="w-3 h-3 fill-current" />
                  Dừng ({batchProgress.current}/{batchProgress.total})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleTranslateAll}
                  disabled={isCurrentTranslating || translatedCount === pages.length}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap disabled:opacity-45"
                >
                  Dịch tất cả
                </button>
              )}

              <button
                type="button"
                onClick={() => setExportOpen(true)}
                disabled={translatedCount === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100 transition-colors whitespace-nowrap disabled:opacity-45"
              >
                <Download className="w-3.5 h-3.5" />
                Xuất PDF
              </button>

              <button
                type="button"
                onClick={() => setShowEditorPanel((prev) => !prev)}
                className={`p-1.5 rounded-md border transition-colors ${
                  showEditorPanel
                    ? 'bg-slate-100 text-slate-900 border-slate-300'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
                title="Ẩn/hiện bảng biên tập"
                aria-label="Ẩn/hiện bảng biên tập"
              >
                <PanelRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Main Workspace */}
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Thumbnail Sidebar */}
            <aside className="hidden md:flex w-44 shrink-0 bg-white border-r border-slate-200 flex-col min-h-0">
              <div className="px-3 py-2.5 border-b border-slate-100 text-xs font-medium text-slate-500 tabular-nums">
                {pages.length} trang
              </div>
              <div className="flex-1 overflow-y-auto workspace-scroll p-2.5 space-y-2.5">
                {pages.map((p) => {
                  const active = p.pageNumber === currentPage;
                  const statusText =
                    p.status === 'done'
                      ? 'Đã dịch'
                      : p.status === 'translating'
                        ? 'Đang dịch'
                        : p.status === 'error'
                          ? 'Lỗi'
                          : 'Chưa dịch';
                  const statusClass =
                    p.status === 'done'
                      ? 'text-emerald-700'
                      : p.status === 'translating'
                        ? 'text-amber-700'
                        : p.status === 'error'
                          ? 'text-red-700'
                          : 'text-slate-400';

                  return (
                    <button
                      key={p.pageNumber}
                      type="button"
                      onClick={() => setCurrentPage(p.pageNumber)}
                      className={`w-full text-left rounded-lg p-1.5 transition-colors border ${
                        active
                          ? 'border-teal-700 bg-teal-50/40'
                          : 'border-transparent hover:bg-slate-50'
                      }`}
                    >
                      <div className="w-full overflow-hidden rounded border border-slate-200 bg-white">
                        <img
                          src={p.thumbnailUrl}
                          alt={`Trang ${p.pageNumber}`}
                          className="w-full h-auto block"
                        />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-1 text-[11px] px-0.5">
                        <span className="font-mono text-slate-700 tabular-nums">
                          Trang {p.pageNumber}
                        </span>
                        <span className={`${statusClass} font-medium whitespace-nowrap`}>
                          {statusText}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* Center Viewport: Original PDF vs Clean Translated Vietnamese PDF Page */}
            <main className="flex-1 overflow-auto workspace-scroll px-5 sm:px-7 py-6 min-w-0">
              {activePageItem?.status === 'error' && activePageItem.error && (
                <div className="max-w-5xl mx-auto mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2 text-xs text-red-800 min-w-0">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{activePageItem.error}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true)}
                      className="text-xs font-medium text-red-900 underline underline-offset-2"
                    >
                      Mở cấu hình AI
                    </button>
                    <button
                      type="button"
                      onClick={() => translateSinglePage(currentPage)}
                      className="px-3 py-1 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-md"
                    >
                      Thử lại
                    </button>
                  </div>
                </div>
              )}

              {viewMode === 'translated' ? (
                <div className="max-w-3xl mx-auto">
                  <TranslatedPageView
                    pageNumber={currentPage}
                    isTranslating={Boolean(isCurrentTranslating)}
                    translation={activePageItem?.translation}
                    fontSizePt={fontSizePt}
                    selectedSectionId={selectedSectionId}
                    onSelectSection={(id) => {
                      setSelectedSectionId(id);
                      setShowEditorPanel(true);
                    }}
                    onTranslatePage={() => translateSinglePage(currentPage)}
                  />
                </div>
              ) : (
                <div className="max-w-7xl mx-auto grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
                  {/* Left: Original PDF page */}
                  <div className="w-full bg-white border border-slate-200 shadow-sm rounded-sm overflow-hidden">
                    <div className="px-5 py-3 border-b border-slate-100 text-[12px] font-medium text-slate-500">
                      Bản gốc · Trang {currentPage}
                    </div>
                    <div className="bg-slate-50/40 min-h-[520px] flex items-center justify-center">
                      {isRenderingPage || !currentImageUrl ? (
                        <div className="py-24 flex flex-col items-center gap-2 text-slate-500 text-xs">
                          <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
                          <span>Đang hiển thị trang {currentPage}...</span>
                        </div>
                      ) : (
                        <img
                          src={currentImageUrl}
                          alt={`Trang gốc ${currentPage}`}
                          className="w-full h-auto block"
                        />
                      )}
                    </div>
                  </div>

                  {/* Right: Clean Translated Vietnamese PDF sheet */}
                  <TranslatedPageView
                    pageNumber={currentPage}
                    isTranslating={Boolean(isCurrentTranslating)}
                    translation={activePageItem?.translation}
                    fontSizePt={fontSizePt}
                    selectedSectionId={selectedSectionId}
                    onSelectSection={(id) => {
                      setSelectedSectionId(id);
                      setShowEditorPanel(true);
                    }}
                    onTranslatePage={() => translateSinglePage(currentPage)}
                  />
                </div>
              )}
            </main>

            {/* Optional Right Section Editor */}
            {showEditorPanel && (
              <BlockEditorPanel
                pageNumber={currentPage}
                summary={activePageItem?.translation?.summary}
                detectedLanguage={activePageItem?.translation?.detectedLanguage}
                modelUsed={activePageItem?.translation?.modelUsed}
                sections={activePageItem?.translation?.sections ?? []}
                selectedSectionId={selectedSectionId}
                onSelectSection={setSelectedSectionId}
                onUpdateSection={handleUpdateSection}
                onMoveSection={handleMoveSection}
                onDeleteSection={handleDeleteSection}
                onAddSection={handleAddSection}
                onClose={() => setShowEditorPanel(false)}
              />
            )}
          </div>
        </>
      )}

      <AiSettingsModal
        isOpen={settingsOpen}
        settings={aiSettings}
        capabilities={capabilities}
        onSave={handleSaveSettings}
        onClose={() => setSettingsOpen(false)}
      />

      <ExportModal
        isOpen={exportOpen}
        translatedCount={translatedCount}
        currentPageNumber={currentPage}
        currentPageTranslated={activePageItem?.status === 'done' && Boolean(activePageItem.translation)}
        defaultFontSizePt={fontSizePt}
        isExporting={isExporting}
        exportProgress={exportProgress}
        onExport={handleExport}
        onClose={() => setExportOpen(false)}
      />

      <HistoryModal
        isOpen={historyOpen}
        projects={savedProjects}
        activeDocId={activeDocId}
        onOpenProject={(docId) => handleOpenSavedProject(docId)}
        onDeleteProject={(docId) => handleDeleteSavedProject(docId)}
        onUploadNew={() => hiddenFileInputRef.current?.click()}
        onClose={() => setHistoryOpen(false)}
      />
    </div>
  );
}
