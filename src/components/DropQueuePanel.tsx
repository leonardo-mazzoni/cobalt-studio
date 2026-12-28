import {
  FileImage,
  FolderPlus,
  Loader2,
  Shield,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { formatBytes, type ImageInfo } from "../types/cobalt";

interface DropQueuePanelProps {
  files: ImageInfo[];
  selectedPath: string | null;
  isLoadingFiles: boolean;
  isDragging: boolean;
  onAddFiles: () => void;
  onSelectFile: (path: string) => void;
  onRemoveFile: (path: string) => void;
  onClearAll: () => void;
  compact?: boolean;
}

export function DropQueuePanel({
  files,
  selectedPath,
  isLoadingFiles,
  isDragging,
  onAddFiles,
  onSelectFile,
  onRemoveFile,
  onClearAll,
  compact = false,
}: DropQueuePanelProps) {
  const totalBytes = files.reduce((acc, f) => acc + f.sizeBytes, 0);

  return (
    <div className="flex h-full flex-col rounded-2xl border border-[#232B3E] bg-[#111520]">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#232B3E] px-4 py-3">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
            Fila de Arquivos ({files.length})
          </h2>
          {files.length > 0 && (
            <p className="font-mono-tech text-[11px] text-[#64748B]">
              Total: {formatBytes(totalBytes)}
            </p>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={onAddFiles}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#3B82F6]"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>Adicionar</span>
          </button>
          {files.length > 0 && (
            <button
              onClick={onClearAll}
              title="Limpar fila"
              className="rounded-lg border border-[#232B3E] bg-[#181E2E] p-1.5 text-[#94A3B8] transition-colors hover:border-[#EF4444]/40 hover:text-[#EF4444]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Dropzone / List */}
      <div className="flex-1 overflow-y-auto p-3">
        {isLoadingFiles && (
          <div className="mb-3 flex items-center gap-2 rounded-xl border border-[#2563EB]/40 bg-[#2563EB]/10 px-3 py-2 text-xs text-[#60A5FA]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>Lendo imagens e validando integridade SHA-256...</span>
          </div>
        )}

        {files.length === 0 ? (
          <button
            onClick={onAddFiles}
            className={`flex h-full min-h-[240px] w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 text-center transition-all ${
              isDragging
                ? "border-[#3B82F6] bg-[#2563EB]/15"
                : "border-[#232B3E] bg-[#090B10]/60 hover:border-[#2563EB]/60 hover:bg-[#181E2E]/40"
            }`}
          >
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#2563EB]/15 text-[#60A5FA]">
              <Upload className="h-6 w-6" />
            </div>
            <p className="text-sm font-medium text-[#F8FAFC]">
              Arraste suas imagens aqui
            </p>
            <p className="mt-1 text-xs text-[#94A3B8]">
              ou clique para escolher arquivos do computador
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-1.5">
              {["JPG", "PNG", "WebP", "SVG", "TIFF", "BMP", "GIF", "ICO"].map(
                (fmt) => (
                  <span
                    key={fmt}
                    className="font-mono-tech rounded-md border border-[#232B3E] bg-[#111520] px-2 py-0.5 text-[10px] text-[#94A3B8]"
                  >
                    {fmt}
                  </span>
                )
              )}
            </div>
            <div className="mt-4 inline-flex items-center gap-1.5 text-[11px] text-[#64748B]">
              <Shield className="h-3 w-3 text-[#10B981]" />
              <span>Processamento local • Seus arquivos nunca saem do PC</span>
            </div>
          </button>
        ) : (
          <div className="space-y-2">
            {files.map((file) => {
              const selected = selectedPath === file.path;
              return (
                <div
                  key={file.path}
                  onClick={() => onSelectFile(file.path)}
                  className={`group flex cursor-pointer items-center gap-3 rounded-xl border p-2.5 transition-all ${
                    selected
                      ? "border-[#2563EB] bg-[#2563EB]/12"
                      : "border-[#232B3E] bg-[#090B10]/70 hover:border-[#3B82F6]/40 hover:bg-[#181E2E]/70"
                  }`}
                >
                  <div className="checkerboard-dark relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-[#232B3E]">
                    {file.thumbnailDataUrl ? (
                      <img
                        src={file.thumbnailDataUrl}
                        alt={file.fileName}
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[#64748B]">
                        <FileImage className="h-5 w-5" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-[#F8FAFC]">
                      {file.fileName}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span className="font-mono-tech rounded bg-[#181E2E] px-1.5 py-0.5 text-[10px] font-semibold text-[#60A5FA]">
                        {file.format}
                      </span>
                      <span className="font-mono-tech text-[10px] text-[#94A3B8]">
                        {file.width}×{file.height}
                      </span>
                      <span className="font-mono-tech text-[10px] text-[#64748B]">
                        {formatBytes(file.sizeBytes)}
                      </span>
                      {!compact && file.hasAlpha && (
                        <span className="rounded bg-[#06B6D4]/15 px-1.5 py-0.5 text-[9px] font-medium text-[#06B6D4]">
                          Alpha
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveFile(file.path);
                    }}
                    title="Remover da fila"
                    className="rounded-lg p-1 text-[#64748B] opacity-0 transition-all hover:bg-[#181E2E] hover:text-[#EF4444] group-hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
