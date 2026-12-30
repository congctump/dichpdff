import { useState } from 'react';
import { X, Trash2, FolderOpen, Upload, History } from 'lucide-react';
import type { SavedProjectSummary } from '../utils/historyStore';
import { formatFileSize, formatSavedTime } from '../utils/historyStore';

interface HistoryModalProps {
  isOpen: boolean;
  projects: SavedProjectSummary[];
  activeDocId: string | null;
  onOpenProject: (docId: string) => void;
  onDeleteProject: (docId: string) => void;
  onUploadNew: () => void;
  onClose: () => void;
}

export function HistoryModal({
  isOpen,
  projects,
  activeDocId,
  onOpenProject,
  onDeleteProject,
  onUploadNew,
  onClose,
}: HistoryModalProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="history-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setConfirmDeleteId(null);
          onClose();
        }
      }}
    >
      <div className="w-full max-w-xl rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[82vh]">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 id="history-modal-title" className="text-base font-bold text-slate-900">
              Tiến trình đã lưu
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tự động lưu trên trình duyệt này (gồm file gốc, bản dịch và hình ảnh) để mở lại bất cứ lúc nào.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setConfirmDeleteId(null);
              onClose();
            }}
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto workspace-scroll divide-y divide-slate-100">
          {projects.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-2">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                <History className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium text-slate-800">Chưa có tài liệu nào được lưu</p>
              <p className="text-xs text-slate-500">
                Khi bạn tải và dịch một file PDF, tiến trình sẽ tự động được lưu lại tại đây.
              </p>
            </div>
          ) : (
            projects.map((item) => {
              const isActive = item.docId === activeDocId;
              const isConfirming = confirmDeleteId === item.docId;
              return (
                <div
                  key={item.docId}
                  className={`px-5 py-3.5 flex items-center gap-3.5 transition-colors ${
                    isActive ? 'bg-teal-50/45' : 'hover:bg-slate-50/80'
                  }`}
                >
                  <div className="w-11 h-14 shrink-0 rounded border border-slate-200 bg-white overflow-hidden">
                    {item.coverThumbnailUrl && (
                      <img
                        src={item.coverThumbnailUrl}
                        alt={item.fileName}
                        className="w-full h-full object-cover object-top block"
                      />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {item.fileName}
                      </p>
                      {isActive && (
                        <span className="text-[11px] font-medium text-teal-700 whitespace-nowrap shrink-0">
                          Đang mở
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 tabular-nums">
                      <span className="text-slate-700 font-medium">
                        Đã dịch {item.translatedCount}/{item.totalPages} trang
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Trang {item.lastPage}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatFileSize(item.fileSize)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatSavedTime(item.updatedAt)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteProject(item.docId);
                            setConfirmDeleteId(null);
                          }}
                          className="px-2.5 py-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors whitespace-nowrap"
                        >
                          Xóa
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-md"
                        >
                          Hủy
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onOpenProject(item.docId);
                            onClose();
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            isActive
                              ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                              : 'bg-teal-700 text-white hover:bg-teal-800'
                          }`}
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          {isActive ? 'Xem' : 'Mở lại'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.docId)}
                          className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                          title="Xóa bản lưu"
                          aria-label={`Xóa ${item.fileName}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose();
              onUploadNew();
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 hover:text-teal-800 transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            Tải file PDF mới
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirmDeleteId(null);
              onClose();
            }}
            className="px-4 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
