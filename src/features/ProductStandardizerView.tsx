import { useEffect, useMemo, useState } from "react";
import {
  BookmarkPlus,
  Eye,
  FolderOpen,
  Layers,
  Loader2,
  Play,
  Sparkles,
  Trash2,
} from "lucide-react";
import { BatchReportBanner } from "../components/BatchReportBanner";
import { DropQueuePanel } from "../components/DropQueuePanel";
import { ErrorLogPanel } from "../components/ErrorLogPanel";
import {
  pickOutputFolder,
  previewProductStandard,
  standardizeProductsBatch,
} from "../lib/tauriApi";
import {
  BUILTIN_PRODUCT_PRESETS,
  type BatchProgressEvent,
  type BatchReport,
  type ImageInfo,
  type NamedProductPreset,
  type ProductPresetConfig,
  type ProductPreviewResult,
} from "../types/cobalt";

interface ProductStandardizerViewProps {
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

const PRESETS_STORAGE_KEY = "cobalt_studio_custom_presets_v1";

function loadCustomPresets(): NamedProductPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function ProductStandardizerView({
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
}: ProductStandardizerViewProps) {
  const [customPresets, setCustomPresets] =
    useState<NamedProductPreset[]>(loadCustomPresets);
  const allPresets = useMemo(
    () => [...BUILTIN_PRODUCT_PRESETS, ...customPresets],
    [customPresets]
  );

  const [activePresetId, setActivePresetId] = useState<string>(
    BUILTIN_PRODUCT_PRESETS[0].id
  );
  const [config, setConfig] = useState<ProductPresetConfig>(
    BUILTIN_PRODUCT_PRESETS[0].config
  );
  const [newPresetName, setNewPresetName] = useState("");
  const [showSavePreset, setShowSavePreset] = useState(false);

  // Fundo de inspeção no canvas (para detectar halos nas bordas)
  const [inspectBg, setInspectBg] = useState<"checker" | "white" | "black">(
    "checker"
  );

  const [preview, setPreview] = useState<ProductPreviewResult | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [report, setReport] = useState<BatchReport | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const previewTargetPath = selectedPath ?? files[0]?.path ?? null;

  // Atualiza preview em tempo real com debounce curto
  useEffect(() => {
    if (!previewTargetPath) {
      setPreview(null);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setIsPreviewLoading(true);
      try {
        const res = await previewProductStandard(previewTargetPath, config);
        if (!cancelled) setPreview(res);
      } catch (err) {
        if (!cancelled) setErrorMsg(String(err));
      } finally {
        if (!cancelled) setIsPreviewLoading(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [previewTargetPath, config]);

  const updateConfig = <K extends keyof ProductPresetConfig>(
    key: K,
    value: ProductPresetConfig[K]
  ) => {
    setConfig((prev) => ({ ...prev, [key]: value }));
  };

  const applyPreset = (preset: NamedProductPreset) => {
    setActivePresetId(preset.id);
    setConfig({ ...preset.config });
  };

  const handleSaveCustomPreset = () => {
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    const item: NamedProductPreset = {
      id: `custom-${Date.now()}`,
      name: trimmed,
      tag: `${config.canvasWidth}×${config.canvasHeight} • ${config.outputFormat.toUpperCase()}`,
      config: { ...config },
    };
    const next = [...customPresets, item];
    setCustomPresets(next);
    localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(next));
    setActivePresetId(item.id);
    setNewPresetName("");
    setShowSavePreset(false);
  };

  const handleDeleteCustomPreset = (id: string) => {
    const next = customPresets.filter((p) => p.id !== id);
    setCustomPresets(next);
    localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(next));
  };

  const handleExportBatch = async () => {
    setErrorMsg(null);
    setReport(null);

    if (files.length === 0) {
      setErrorMsg("Adicione pelo menos uma foto de produto à fila.");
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
      const res = await standardizeProductsBatch({
        inputPaths: files.map((f) => f.path),
        outputDir: finalDir,
        config,
      });
      setReport(res);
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
            Padronizador de Produtos
          </h2>
          <p className="text-xs text-[#94A3B8]">
            Deixe todas as fotos do catálogo com a mesma proporção, recorte
            automático, margem uniforme, fundo e sombra de estúdio.
          </p>
        </div>

        {/* Presets Bar */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowSavePreset((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#232B3E] bg-[#111520] px-3 py-1.5 text-xs font-medium text-[#60A5FA] hover:border-[#2563EB]"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            <span>Salvar Preset</span>
          </button>
        </div>
      </div>

      {/* Save Preset Inline Bar */}
      {showSavePreset && (
        <div className="flex items-center gap-2 rounded-xl border border-[#2563EB]/40 bg-[#111520] p-2.5">
          <input
            type="text"
            value={newPresetName}
            onChange={(e) => setNewPresetName(e.target.value)}
            placeholder="Nome do preset (ex: Cliente Loja X 1000x1000)"
            className="flex-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-3 py-1.5 text-xs text-white focus:border-[#2563EB] focus:outline-none"
          />
          <button
            onClick={handleSaveCustomPreset}
            className="rounded-lg bg-[#2563EB] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#3B82F6]"
          >
            Salvar
          </button>
        </div>
      )}

      {/* Presets Strip */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {allPresets.map((preset) => {
          const active = activePresetId === preset.id;
          return (
            <div
              key={preset.id}
              onClick={() => applyPreset(preset)}
              className={`group flex shrink-0 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 transition-all ${
                active
                  ? "border-[#2563EB] bg-[#2563EB]/18 text-white"
                  : "border-[#232B3E] bg-[#111520] text-[#94A3B8] hover:border-[#3B82F6]/40 hover:text-white"
              }`}
            >
              <div>
                <p className="text-xs font-medium">{preset.name}</p>
                <p className="font-mono-tech text-[10px] text-[#64748B]">
                  {preset.tag}
                </p>
              </div>
              {!preset.builtIn && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteCustomPreset(preset.id);
                  }}
                  className="rounded p-1 text-[#64748B] hover:text-[#EF4444]"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}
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

      {/* 3-Column Studio Workspace */}
      <div className="grid min-h-0 flex-1 grid-cols-12 gap-4">
        {/* Column 1: Compact Queue */}
        <div className="col-span-3 min-h-0">
          <DropQueuePanel
            files={files}
            selectedPath={previewTargetPath}
            isLoadingFiles={isLoadingFiles}
            isDragging={isDragging}
            onAddFiles={onAddFiles}
            onSelectFile={onSelectFile}
            onRemoveFile={onRemoveFile}
            onClearAll={onClearAll}
            compact
          />
        </div>

        {/* Column 2: Live Canvas Preview */}
        <div className="col-span-5 flex min-h-0 flex-col rounded-2xl border border-[#232B3E] bg-[#111520]">
          <div className="flex items-center justify-between border-b border-[#232B3E] px-4 py-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-[#94A3B8]">
              <Eye className="h-3.5 w-3.5 text-[#60A5FA]" />
              <span>Preview em Tempo Real</span>
            </div>
            <div className="flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#090B10] p-0.5 text-[10px]">
              {(
                [
                  ["checker", "Xadrez"],
                  ["white", "Branco"],
                  ["black", "Preto"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  onClick={() => setInspectBg(mode)}
                  className={`rounded-md px-2 py-1 font-medium transition-colors ${
                    inspectBg === mode
                      ? "bg-[#2563EB] text-white"
                      : "text-[#94A3B8] hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div
            className={`relative flex flex-1 items-center justify-center overflow-hidden p-5 ${
              inspectBg === "checker"
                ? "checkerboard-dark"
                : inspectBg === "white"
                ? "bg-white"
                : "bg-black"
            }`}
          >
            {preview ? (
              <img
                src={preview.previewDataUrl}
                alt="Preview padronizado"
                className="max-h-full max-w-full rounded-lg border border-[#2563EB]/30 object-contain shadow-2xl"
              />
            ) : (
              <div className="rounded-xl border border-[#232B3E] bg-[#090B10]/85 px-6 py-8 text-center">
                <Layers className="mx-auto mb-2 h-7 w-7 text-[#60A5FA]" />
                <p className="text-xs font-medium text-[#F8FAFC]">
                  Adicione uma foto de produto
                </p>
                <p className="mt-1 text-[11px] text-[#94A3B8]">
                  O motor Rust renderiza aqui a padronização ao vivo.
                </p>
              </div>
            )}

            {isPreviewLoading && (
              <div className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-[#2563EB]/40 bg-[#090B10]/90 px-2.5 py-1 text-[10px] text-[#60A5FA]">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>Atualizando...</span>
              </div>
            )}
          </div>

          {preview && (
            <div className="font-mono-tech flex items-center justify-between border-t border-[#232B3E] px-4 py-2 text-[11px] text-[#94A3B8]">
              <span>
                Orig: {preview.originalWidth}×{preview.originalHeight}
              </span>
              <span>
                Recorte: {preview.croppedWidth}×{preview.croppedHeight}
              </span>
              <span className="text-[#60A5FA]">
                Final: {preview.finalWidth}×{preview.finalHeight}
              </span>
            </div>
          )}
        </div>

        {/* Column 3: Controls */}
        <div className="col-span-4 flex min-h-0 flex-col rounded-2xl border border-[#232B3E] bg-[#111520]">
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {/* Dimensões */}
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#F8FAFC]">
                Canvas Final (px)
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={64}
                  max={8000}
                  value={config.canvasWidth}
                  onChange={(e) =>
                    updateConfig("canvasWidth", Number(e.target.value))
                  }
                  className="font-mono-tech rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white focus:border-[#2563EB] focus:outline-none"
                />
                <input
                  type="number"
                  min={64}
                  max={8000}
                  value={config.canvasHeight}
                  onChange={(e) =>
                    updateConfig("canvasHeight", Number(e.target.value))
                  }
                  className="font-mono-tech rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white focus:border-[#2563EB] focus:outline-none"
                />
              </div>
            </div>

            {/* Margem */}
            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="text-[#94A3B8]">Margem / Respiro</span>
                <span className="font-mono-tech font-semibold text-[#60A5FA]">
                  {config.paddingPercent}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={35}
                value={config.paddingPercent}
                onChange={(e) =>
                  updateConfig("paddingPercent", Number(e.target.value))
                }
                className="w-full"
              />
            </div>

            {/* Auto-Crop */}
            <div className="space-y-2 rounded-xl border border-[#232B3E] bg-[#090B10]/70 p-3">
              <label className="flex cursor-pointer items-center justify-between text-xs">
                <span className="text-[#F8FAFC]">Auto-crop (bordas transparentes)</span>
                <input
                  type="checkbox"
                  checked={config.autoCrop}
                  onChange={(e) => updateConfig("autoCrop", e.target.checked)}
                  className="h-4 w-4 accent-[#2563EB]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between text-xs">
                <span className="text-[#94A3B8]">Recortar bordas sólidas (fundo branco)</span>
                <input
                  type="checkbox"
                  checked={config.trimSolidBg}
                  onChange={(e) => updateConfig("trimSolidBg", e.target.checked)}
                  className="h-4 w-4 accent-[#2563EB]"
                />
              </label>
              {config.trimSolidBg && (
                <div className="pt-1">
                  <div className="flex justify-between text-[11px] text-[#64748B]">
                    <span>Tolerância de cor</span>
                    <span className="font-mono-tech">{config.trimTolerance}</span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={50}
                    value={config.trimTolerance}
                    onChange={(e) =>
                      updateConfig("trimTolerance", Number(e.target.value))
                    }
                    className="w-full"
                  />
                </div>
              )}
            </div>

            {/* Fundo */}
            <div className="space-y-2.5 rounded-xl border border-[#232B3E] bg-[#090B10]/70 p-3">
              <span className="block text-xs font-medium text-[#F8FAFC]">
                Fundo Padronizado
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ["transparent", "Transparente"],
                    ["solid", "Cor Sólida"],
                    ["gradient", "Gradiente"],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    onClick={() => updateConfig("backgroundMode", mode)}
                    className={`rounded-lg border py-1.5 text-[11px] font-medium ${
                      config.backgroundMode === mode
                        ? "border-[#2563EB] bg-[#2563EB]/20 text-white"
                        : "border-[#232B3E] bg-[#111520] text-[#94A3B8]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {config.backgroundMode !== "transparent" && (
                <div className="flex items-center gap-3 pt-1">
                  <label className="flex items-center gap-2 text-[11px] text-[#94A3B8]">
                    <input
                      type="color"
                      value={config.backgroundColor}
                      onChange={(e) =>
                        updateConfig("backgroundColor", e.target.value)
                      }
                      className="h-6 w-8 cursor-pointer rounded border border-[#232B3E] bg-transparent"
                    />
                    <span className="font-mono-tech">
                      {config.backgroundColor.toUpperCase()}
                    </span>
                  </label>
                  {config.backgroundMode === "gradient" && (
                    <label className="flex items-center gap-2 text-[11px] text-[#94A3B8]">
                      <input
                        type="color"
                        value={config.backgroundColorEnd}
                        onChange={(e) =>
                          updateConfig("backgroundColorEnd", e.target.value)
                        }
                        className="h-6 w-8 cursor-pointer rounded border border-[#232B3E] bg-transparent"
                      />
                      <span className="font-mono-tech">
                        {config.backgroundColorEnd.toUpperCase()}
                      </span>
                    </label>
                  )}
                </div>
              )}
            </div>

            {/* Sombra */}
            <div className="space-y-2 rounded-xl border border-[#232B3E] bg-[#090B10]/70 p-3">
              <label className="flex cursor-pointer items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium text-[#F8FAFC]">
                  <Sparkles className="h-3.5 w-3.5 text-[#06B6D4]" />
                  Sombra de Estúdio
                </span>
                <input
                  type="checkbox"
                  checked={config.addShadow}
                  onChange={(e) => updateConfig("addShadow", e.target.checked)}
                  className="h-4 w-4 accent-[#2563EB]"
                />
              </label>
              {config.addShadow && (
                <div className="space-y-1.5 pt-1 text-[11px] text-[#94A3B8]">
                  <div className="flex justify-between">
                    <span>Opacidade</span>
                    <span className="font-mono-tech">
                      {Math.round(config.shadowOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={65}
                    value={Math.round(config.shadowOpacity * 100)}
                    onChange={(e) =>
                      updateConfig("shadowOpacity", Number(e.target.value) / 100)
                    }
                    className="w-full"
                  />
                  <div className="flex justify-between">
                    <span>Desfoque (Blur)</span>
                    <span className="font-mono-tech">{config.shadowBlur}px</span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={32}
                    value={config.shadowBlur}
                    onChange={(e) =>
                      updateConfig("shadowBlur", Number(e.target.value))
                    }
                    className="w-full"
                  />
                </div>
              )}
            </div>

            {/* Saída e Renomeação */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-[#94A3B8]">
                  Formato
                </label>
                <select
                  value={config.outputFormat}
                  onChange={(e) =>
                    updateConfig(
                      "outputFormat",
                      e.target.value as ProductPresetConfig["outputFormat"]
                    )
                  }
                  className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="webp">WEBP</option>
                  <option value="png">PNG</option>
                  <option value="jpg">JPG</option>
                  <option value="ico">ICO</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[#94A3B8]">
                  Prefixo Lote
                </label>
                <input
                  type="text"
                  value={config.filenamePrefix}
                  onChange={(e) =>
                    updateConfig("filenamePrefix", e.target.value)
                  }
                  placeholder="produto"
                  className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white focus:border-[#2563EB] focus:outline-none"
                />
              </div>
            </div>

            {/* Pasta */}
            <div className="flex gap-1.5">
              <input
                type="text"
                readOnly
                value={outputDir}
                placeholder="Pasta de destino..."
                className="font-mono-tech min-w-0 flex-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-[11px] text-[#CBD5E1]"
              />
              <button
                onClick={async () => {
                  const dir = await pickOutputFolder();
                  if (dir) onSetOutputDir(dir);
                }}
                className="rounded-lg border border-[#232B3E] bg-[#181E2E] px-2.5 py-1.5 text-[#60A5FA] hover:border-[#2563EB]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="border-t border-[#232B3E] p-3.5">
            {isRunning && progress && (
              <div className="mb-2.5 h-1.5 overflow-hidden rounded-full bg-[#181E2E]">
                <div
                  className="h-full bg-gradient-to-r from-[#2563EB] to-[#06B6D4] transition-all"
                  style={{ width: `${pct}%` }}
                />
              </div>
            )}
            <button
              onClick={handleExportBatch}
              disabled={isRunning || files.length === 0}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-4 py-2.5 text-xs font-semibold text-white shadow-[0_0_24px_rgba(37,99,235,0.35)] hover:bg-[#3B82F6] disabled:opacity-45"
            >
              {isRunning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Padronizando lote...</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Padronizar {files.length || ""} foto(s)</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
