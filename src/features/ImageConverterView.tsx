import { useState } from "react";
import {
  ArrowRight,
  FolderOpen,
  Loader2,
  Play,
  ShieldCheck,
  Sliders,
} from "lucide-react";
import { BatchReportBanner } from "../components/BatchReportBanner";
import { DropQueuePanel } from "../components/DropQueuePanel";
import { ErrorLogPanel } from "../components/ErrorLogPanel";
import { convertImagesBatch, pickOutputFolder } from "../lib/tauriApi";
import type {
  BatchProgressEvent,
  BatchReport,
  ImageInfo,
} from "../types/cobalt";

interface ImageConverterViewProps {
  files: ImageInfo[];
  selectedPath: string | null;
  outputDir: string;
  isLoadingFiles: boolean;
  isDragging: boolean;
  progress: BatchProgressEvent | null;
  onSetOutputDir: (dir: string) => void;
  onAddFiles: () => void;
  onSelectFile: (path: string) => void;
  onRemoveFile: (path: string) => void;
  onClearAll: () => void;
  onOpenLogs: () => void;
}

const FORMATS = [
  { id: "webp", label: "WebP", desc: "Ideal para sites (leve + alpha)" },
  { id: "png", label: "PNG", desc: "Sem perda + transparência" },
  { id: "jpg", label: "JPG", desc: "Fotos e marketplaces" },
  { id: "ico", label: "ICO", desc: "Favicon / ícone Windows" },
  { id: "tiff", label: "TIFF", desc: "Impressão / alta fidelidade" },
  { id: "bmp", label: "BMP", desc: "Bitmap sem compressão" },
  { id: "gif", label: "GIF", desc: "Web legado" },
];

export function ImageConverterView({
  files,
  selectedPath,
  outputDir,
  isLoadingFiles,
  isDragging,
  progress,
  onSetOutputDir,
  onAddFiles,
  onSelectFile,
  onRemoveFile,
  onClearAll,
  onOpenLogs,
}: ImageConverterViewProps) {
  const [targetFormat, setTargetFormat] = useState("webp");
  const [quality, setQuality] = useState(90);
  const [pngCompression, setPngCompression] = useState<
    "fast" | "default" | "best"
  >("default");
  const [resizeEnabled, setResizeEnabled] = useState(false);
  const [maxWidth, setMaxWidth] = useState(1920);
  const [maxHeight, setMaxHeight] = useState(1920);
  const [jpegBgColor, setJpegBgColor] = useState("#FFFFFF");
  const [nameSuffix, setNameSuffix] = useState("");
  const [overwriteExisting, setOverwriteExisting] = useState(false);

  const [isRunning, setIsRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<BatchReport | null>(null);

  const handleChooseOutput = async () => {
    const dir = await pickOutputFolder();
    if (dir) onSetOutputDir(dir);
  };

  const handleConvert = async () => {
    setErrorMsg(null);
    setReport(null);

    if (files.length === 0) {
      setErrorMsg("Adicione pelo menos uma imagem à fila.");
      return;
    }

    let finalDir = outputDir;
    if (!finalDir) {
      const picked = await pickOutputFolder();
      if (!picked) return;
      finalDir = picked;
      onSetOutputDir(picked);
    }

    setIsRunning(true);
    try {
      const result = await convertImagesBatch({
        inputPaths: files.map((f) => f.path),
        outputDir: finalDir,
        targetFormat,
        quality,
        pngCompression,
        resizeEnabled,
        maxWidth: resizeEnabled ? maxWidth : null,
        maxHeight: resizeEnabled ? maxHeight : null,
        jpegBgColor,
        overwriteExisting,
        nameSuffix,
      });
      setReport(result);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsRunning(false);
    }
  };

  const pct =
    progress && progress.total > 0
      ? Math.round((progress.completed / progress.total) * 100)
      : 0;

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[#F8FAFC]">
            Conversor de Imagens
          </h2>
          <p className="text-xs text-[#94A3B8]">
            Converta lotes inteiros em paralelo usando Rust nativo — zero upload
            na nuvem, EXIF removido automaticamente.
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-[#232B3E] bg-[#111520] px-3 py-1.5 text-xs text-[#94A3B8]">
          <ShieldCheck className="h-4 w-4 text-[#10B981]" />
          <span>Originais protegidos (nunca sobrescritos)</span>
        </div>
      </div>

      {report && (
        <BatchReportBanner
          report={report}
          onDismiss={() => setReport(null)}
          onOpenLogs={onOpenLogs}
        />
      )}

      {errorMsg && (
        <ErrorLogPanel
          message={errorMsg}
          onDismiss={() => setErrorMsg(null)}
          onOpenLogs={onOpenLogs}
        />
      )}

      {/* Main Grid */}
      <div className="grid min-h-0 flex-1 grid-cols-12 gap-5">
        {/* Left: Queue */}
        <div className="col-span-7 min-h-0">
          <DropQueuePanel
            files={files}
            selectedPath={selectedPath}
            isLoadingFiles={isLoadingFiles}
            isDragging={isDragging}
            onAddFiles={onAddFiles}
            onSelectFile={onSelectFile}
            onRemoveFile={onRemoveFile}
            onClearAll={onClearAll}
          />
        </div>

        {/* Right: Settings */}
        <div className="col-span-5 flex min-h-0 flex-col rounded-2xl border border-[#232B3E] bg-[#111520]">
          <div className="flex items-center gap-2 border-b border-[#232B3E] px-5 py-3.5">
            <Sliders className="h-4 w-4 text-[#60A5FA]" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
              Configurações de Saída
            </h3>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto p-5">
            {/* Formato */}
            <div>
              <label className="mb-2 block text-xs font-medium text-[#F8FAFC]">
                Formato de Destino
              </label>
              <div className="grid grid-cols-3 gap-2">
                {FORMATS.map((fmt) => {
                  const active = targetFormat === fmt.id;
                  return (
                    <button
                      key={fmt.id}
                      onClick={() => setTargetFormat(fmt.id)}
                      className={`rounded-xl border px-3 py-2 text-left transition-all ${
                        active
                          ? "border-[#2563EB] bg-[#2563EB]/20 text-white"
                          : "border-[#232B3E] bg-[#090B10] text-[#94A3B8] hover:border-[#3B82F6]/40 hover:text-white"
                      }`}
                    >
                      <div className="font-mono-tech text-xs font-semibold">
                        .{fmt.label}
                      </div>
                      <div className="truncate text-[10px] text-[#64748B]">
                        {fmt.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Qualidade JPG */}
            {targetFormat === "jpg" && (
              <div className="space-y-3 rounded-xl border border-[#232B3E] bg-[#090B10]/70 p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#94A3B8]">Qualidade JPEG</span>
                  <span className="font-mono-tech font-semibold text-[#60A5FA]">
                    {quality}%
                  </span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={100}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full"
                />
                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs text-[#94A3B8]">
                    Cor para fundo transparente
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={jpegBgColor}
                      onChange={(e) => setJpegBgColor(e.target.value)}
                      className="h-6 w-8 cursor-pointer rounded border border-[#232B3E] bg-transparent"
                    />
                    <span className="font-mono-tech text-[11px] text-[#94A3B8]">
                      {jpegBgColor.toUpperCase()}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Compressão PNG */}
            {targetFormat === "png" && (
              <div className="rounded-xl border border-[#232B3E] bg-[#090B10]/70 p-3.5">
                <label className="mb-2 block text-xs text-[#94A3B8]">
                  Nível de Compressão PNG (sem perda)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ["fast", "Rápida"],
                      ["default", "Equilibrada"],
                      ["best", "Máxima"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      onClick={() => setPngCompression(val)}
                      className={`rounded-lg border py-1.5 text-xs font-medium transition-colors ${
                        pngCompression === val
                          ? "border-[#2563EB] bg-[#2563EB]/20 text-white"
                          : "border-[#232B3E] bg-[#111520] text-[#94A3B8]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Redimensionar */}
            <div className="rounded-xl border border-[#232B3E] bg-[#090B10]/70 p-3.5">
              <label className="flex cursor-pointer items-center justify-between">
                <div>
                  <span className="text-xs font-medium text-[#F8FAFC]">
                    Limitar resolução máxima
                  </span>
                  <p className="text-[11px] text-[#64748B]">
                    Mantém a proporção original sem distorcer
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={resizeEnabled}
                  onChange={(e) => setResizeEnabled(e.target.checked)}
                  className="h-4 w-4 accent-[#2563EB]"
                />
              </label>
              {resizeEnabled && (
                <div className="mt-3 grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] text-[#94A3B8]">
                      Largura máx. (px)
                    </label>
                    <input
                      type="number"
                      min={32}
                      max={16000}
                      value={maxWidth}
                      onChange={(e) => setMaxWidth(Number(e.target.value))}
                      className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#111520] px-2.5 py-1.5 text-xs text-white focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[#94A3B8]">
                      Altura máx. (px)
                    </label>
                    <input
                      type="number"
                      min={32}
                      max={16000}
                      value={maxHeight}
                      onChange={(e) => setMaxHeight(Number(e.target.value))}
                      className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#111520] px-2.5 py-1.5 text-xs text-white focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Pasta de saída e sufixo */}
            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#F8FAFC]">
                  Pasta de Saída
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    readOnly
                    value={outputDir}
                    placeholder="Selecione onde salvar os arquivos..."
                    className="font-mono-tech min-w-0 flex-1 rounded-xl border border-[#232B3E] bg-[#090B10] px-3 py-2 text-[11px] text-[#CBD5E1] placeholder:text-[#475569]"
                  />
                  <button
                    onClick={handleChooseOutput}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#232B3E] bg-[#181E2E] px-3 py-2 text-xs font-medium text-[#F8FAFC] hover:border-[#2563EB]"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-[#60A5FA]" />
                    <span>Pasta</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] text-[#94A3B8]">
                    Sufixo opcional
                  </label>
                  <input
                    type="text"
                    value={nameSuffix}
                    onChange={(e) => setNameSuffix(e.target.value)}
                    placeholder="ex: _web"
                    className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white placeholder:text-[#475569] focus:border-[#2563EB] focus:outline-none"
                  />
                </div>
                <label className="flex cursor-pointer items-center gap-2 pt-5 text-xs text-[#94A3B8]">
                  <input
                    type="checkbox"
                    checked={overwriteExisting}
                    onChange={(e) => setOverwriteExisting(e.target.checked)}
                    className="h-4 w-4 accent-[#2563EB]"
                  />
                  <span>Sobrescrever saída</span>
                </label>
              </div>
            </div>
          </div>

          {/* Action Footer */}
          <div className="border-t border-[#232B3E] p-4">
            {isRunning && progress && (
              <div className="mb-3 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
                  <span className="truncate">{progress.currentFile}</span>
                  <span className="font-mono-tech text-[#60A5FA]">
                    {progress.completed}/{progress.total} ({pct}%)
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-[#181E2E]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#06B6D4] transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            )}

            <button
              onClick={handleConvert}
              disabled={isRunning || files.length === 0}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-4 py-3 text-sm font-semibold text-white shadow-[0_0_24px_rgba(37,99,235,0.35)] transition-all hover:bg-[#3B82F6] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isRunning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Convertendo em Rust...</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 fill-current" />
                  <span>
                    Converter {files.length || ""} imagem(ns)
                  </span>
                  <ArrowRight className="h-4 w-4" />
                  <span className="font-mono-tech uppercase">
                    .{targetFormat}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
