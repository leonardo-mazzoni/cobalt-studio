import { useCallback, useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  Eraser,
  FolderOpen,
  HardDrive,
  ImagePlus,
  Layers,
  Loader2,
  Play,
  Save,
  Scissors,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
  Zap,
  ZapOff,
} from "lucide-react";
import { BatchReportBanner } from "../components/BatchReportBanner";
import { BeforeAfterSlider } from "../components/BeforeAfterSlider";
import {
  CutoutEditorCanvas,
  type InspectBgMode,
} from "../components/CutoutEditorCanvas";
import { ErrorLogPanel } from "../components/ErrorLogPanel";
import { MaskPainterCanvas } from "../components/MaskPainterCanvas";
import {
  deleteAiModel,
  downloadAiModel,
  exportAiRefinedCutout,
  getAiStatus,
  getEditorPreview,
  listAiModels,
  openOutputFolder,
  pickOutputFolder,
  previewAiInpaint,
  previewAiRemoveBg,
  previewAiUpscale,
  runAiRemoveBgBatch,
  runAiUpscaleBatch,
  saveAiInpaint,
  unloadAiModel,
} from "../lib/tauriApi";
import {
  BUILTIN_PRODUCT_PRESETS,
  formatBytes,
  type AiPreviewResult,
  type AiRuntimeStatus,
  type BatchProgressEvent,
  type BatchReport,
  type EditorImagePreview,
  type FileProcessResult,
  type ImageInfo,
  type ModelDownloadProgress,
  type ModelStatus,
} from "../types/cobalt";

interface AiStudioViewProps {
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

type AiSubTab = "remove-bg" | "inpaint" | "upscale" | "models";
type OutputBgMode = "transparent" | "solid" | "preset";

export function AiStudioView({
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
}: AiStudioViewProps) {
  const [subTab, setSubTab] = useState<AiSubTab>("remove-bg");
  const [models, setModels] = useState<ModelStatus[]>([]);
  const [runtime, setRuntime] = useState<AiRuntimeStatus | null>(null);
  const [downloads, setDownloads] = useState<
    Record<string, ModelDownloadProgress>
  >({});

  // Remove BG & Refiner options
  const [bgModelId, setBgModelId] = useState("birefnet-lite");
  const [preferGpu, setPreferGpu] = useState(true);
  const [defringe, setDefringe] = useState(true);
  const [edgeSoftness, setEdgeSoftness] = useState(0.45);
  const [showAdvancedAi, setShowAdvancedAi] = useState(false);

  const [outputBgMode, setOutputBgMode] = useState<OutputBgMode>("transparent");
  const [bgOutputFormat, setBgOutputFormat] = useState<"png" | "webp" | "jpg">(
    "png"
  );
  const [bgQuality, setBgQuality] = useState(92);
  const [solidBgHex, setSolidBgHex] = useState("#FFFFFF");
  const [selectedPresetId, setSelectedPresetId] = useState(
    BUILTIN_PRODUCT_PRESETS[0].id
  );
  const [inspectBg, setInspectBg] = useState<InspectBgMode>("checker");

  // Editor high-res source & mask states
  const [editorSource, setEditorSource] = useState<EditorImagePreview | null>(
    null
  );
  const [isLoadingSource, setIsLoadingSource] = useState(false);
  const [bgPreview, setBgPreview] = useState<AiPreviewResult | null>(null);
  const [editedMaskBase64, setEditedMaskBase64] = useState<string | null>(null);
  const [isMaskManuallyEdited, setIsMaskManuallyEdited] = useState(false);
  const [refinedSavedResult, setRefinedSavedResult] =
    useState<FileProcessResult | null>(null);

  // Upscale options
  const [upOutputFormat, setUpOutputFormat] = useState<"png" | "webp" | "jpg">(
    "png"
  );
  const [upQuality, setUpQuality] = useState(94);
  const [upPreview, setUpPreview] = useState<AiPreviewResult | null>(null);

  // Inpaint (Borracha Mágica) states
  const [brushSize, setBrushSize] = useState(36);
  const [inpaintMaskBase64, setInpaintMaskBase64] = useState<string | null>(
    null
  );
  const [inpaintPreview, setInpaintPreview] = useState<AiPreviewResult | null>(
    null
  );
  const [inpaintFormat, setInpaintFormat] = useState<"png" | "webp" | "jpg">(
    "png"
  );
  const [inpaintSavedPath, setInpaintSavedPath] = useState<string | null>(null);

  // Runtime states
  const [isInferring, setIsInferring] = useState(false);
  const [isSavingRefined, setIsSavingRefined] = useState(false);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<BatchReport | null>(null);

  const activeFilePath = selectedPath ?? files[0]?.path ?? null;

  const activeFileInfo = useMemo(
    () => files.find((f) => f.path === activeFilePath) ?? null,
    [files, activeFilePath]
  );

  const refreshModelsAndStatus = useCallback(async () => {
    try {
      const [mList, st] = await Promise.all([listAiModels(), getAiStatus()]);
      setModels(mList);
      setRuntime(st);
    } catch (err) {
      setErrorMsg(String(err));
    }
  }, []);

  useEffect(() => {
    refreshModelsAndStatus();
  }, [refreshModelsAndStatus]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen<ModelDownloadProgress>("cobalt://model-download-progress", (ev) => {
      setDownloads((prev) => ({
        ...prev,
        [ev.payload.modelId]: ev.payload,
      }));
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Carrega a foto selecionada em alta nitidez (1280px) sempre que muda o arquivo ativo
  useEffect(() => {
    setBgPreview(null);
    setEditedMaskBase64(null);
    setIsMaskManuallyEdited(false);
    setRefinedSavedResult(null);
    setInpaintPreview(null);
    setInpaintMaskBase64(null);
    setUpPreview(null);

    if (!activeFilePath) {
      setEditorSource(null);
      return;
    }

    let cancelled = false;
    setIsLoadingSource(true);
    getEditorPreview(activeFilePath)
      .then((res) => {
        if (!cancelled) setEditorSource(res);
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(String(err));
      })
      .finally(() => {
        if (!cancelled) setIsLoadingSource(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeFilePath]);

  const bgModels = useMemo(
    () => models.filter((m) => m.category === "background_removal"),
    [models]
  );
  const currentBgModel = useMemo(
    () => models.find((m) => m.id === bgModelId),
    [models, bgModelId]
  );
  const upscaleModel = useMemo(
    () => models.find((m) => m.id === "swin2sr-x2"),
    [models]
  );
  const lamaModel = useMemo(
    () => models.find((m) => m.id === "lama-inpaint"),
    [models]
  );

  const handleDownloadModel = async (modelId: string) => {
    setErrorMsg(null);
    setDownloads((prev) => ({
      ...prev,
      [modelId]: {
        modelId,
        downloadedBytes: 0,
        totalBytes: 0,
        percent: 0,
        stage: "downloading",
      },
    }));
    try {
      await downloadAiModel(modelId);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
      setDownloads((prev) => {
        const next = { ...prev };
        delete next[modelId];
        return next;
      });
    }
  };

  const handleDeleteModel = async (modelId: string) => {
    setErrorMsg(null);
    try {
      await deleteAiModel(modelId);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleUnloadVram = async () => {
    try {
      await unloadAiModel();
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const buildRemoveBgOptions = () => {
    const presetObj =
      outputBgMode === "preset"
        ? BUILTIN_PRODUCT_PRESETS.find((p) => p.id === selectedPresetId)
            ?.config ?? null
        : null;

    return {
      modelId: bgModelId,
      preferGpu,
      defringe,
      edgeSoftness,
      outputFormat: bgOutputFormat,
      quality: bgQuality,
      solidBgHex: outputBgMode === "solid" ? solidBgHex : null,
      applyProductPreset: presetObj,
      overwriteExisting: false,
    };
  };

  const handleRunBgAi = async () => {
    if (!activeFilePath) {
      setErrorMsg("Adicione uma imagem para recortar.");
      return;
    }
    setErrorMsg(null);
    setRefinedSavedResult(null);
    setIsInferring(true);
    try {
      const res = await previewAiRemoveBg(
        activeFilePath,
        buildRemoveBgOptions()
      );
      setBgPreview(res);
      setIsMaskManuallyEdited(false);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsInferring(false);
    }
  };

  const handleMaskUpdated = useCallback(
    (maskPngBase64: string, manuallyEdited: boolean) => {
      setEditedMaskBase64(maskPngBase64);
      setIsMaskManuallyEdited(manuallyEdited);
    },
    []
  );

  const handleSaveRefinedCutout = async () => {
    if (!activeFilePath || !editedMaskBase64) {
      setErrorMsg(
        "Execute o recorte com IA ou faça ajustes na imagem antes de salvar."
      );
      return;
    }
    let dir = outputDir;
    if (!dir) {
      const picked = await pickOutputFolder();
      if (!picked) return;
      dir = picked;
      onSetOutputDir(picked);
    }

    setErrorMsg(null);
    setRefinedSavedResult(null);
    setIsSavingRefined(true);
    try {
      const res = await exportAiRefinedCutout({
        path: activeFilePath,
        editedMaskPngBase64: editedMaskBase64,
        outputDir: dir,
        options: buildRemoveBgOptions(),
      });
      setRefinedSavedResult(res);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsSavingRefined(false);
    }
  };

  const handleRunBgBatch = async () => {
    setErrorMsg(null);
    setReport(null);
    if (files.length === 0) {
      setErrorMsg("Adicione pelo menos uma imagem na fila.");
      return;
    }
    let dir = outputDir;
    if (!dir) {
      const picked = await pickOutputFolder();
      if (!picked) return;
      dir = picked;
      onSetOutputDir(picked);
    }
    setIsBatchRunning(true);
    try {
      const res = await runAiRemoveBgBatch({
        inputPaths: files.map((f) => f.path),
        outputDir: dir,
        options: buildRemoveBgOptions(),
      });
      setReport(res);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsBatchRunning(false);
    }
  };

  const handleRunUpscalePreview = async () => {
    if (!activeFilePath) {
      setErrorMsg("Adicione uma imagem na fila para testar o Upscaler 2×.");
      return;
    }
    setErrorMsg(null);
    setIsInferring(true);
    try {
      const res = await previewAiUpscale(activeFilePath, {
        modelId: "swin2sr-x2",
        preferGpu,
        outputFormat: upOutputFormat,
        quality: upQuality,
        overwriteExisting: false,
      });
      setUpPreview(res);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsInferring(false);
    }
  };

  const handleRunUpscaleBatch = async () => {
    setErrorMsg(null);
    setReport(null);
    if (files.length === 0) {
      setErrorMsg("Adicione pelo menos uma imagem na fila.");
      return;
    }
    let dir = outputDir;
    if (!dir) {
      const picked = await pickOutputFolder();
      if (!picked) return;
      dir = picked;
      onSetOutputDir(picked);
    }
    setIsBatchRunning(true);
    try {
      const res = await runAiUpscaleBatch({
        inputPaths: files.map((f) => f.path),
        outputDir: dir,
        options: {
          modelId: "swin2sr-x2",
          preferGpu,
          outputFormat: upOutputFormat,
          quality: upQuality,
          overwriteExisting: false,
        },
      });
      setReport(res);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsBatchRunning(false);
    }
  };

  const handleRunInpaintPreview = async () => {
    if (!activeFilePath) {
      setErrorMsg("Selecione uma imagem na fila.");
      return;
    }
    if (!inpaintMaskBase64) {
      setErrorMsg("Pinte com o pincel sobre o objeto/marca que deseja apagar.");
      return;
    }
    setErrorMsg(null);
    setInpaintSavedPath(null);
    setIsInferring(true);
    try {
      const res = await previewAiInpaint(
        activeFilePath,
        inpaintMaskBase64,
        preferGpu
      );
      setInpaintPreview(res);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsInferring(false);
    }
  };

  const handleSaveInpaint = async () => {
    if (!activeFilePath || !inpaintMaskBase64) {
      setErrorMsg("Pinte a área desejada antes de salvar.");
      return;
    }
    let dir = outputDir;
    if (!dir) {
      const picked = await pickOutputFolder();
      if (!picked) return;
      dir = picked;
      onSetOutputDir(picked);
    }
    setErrorMsg(null);
    setIsInferring(true);
    try {
      const res = await saveAiInpaint({
        path: activeFilePath,
        maskPngBase64: inpaintMaskBase64,
        outputDir: dir,
        options: {
          preferGpu,
          outputFormat: inpaintFormat,
          quality: 94,
          overwriteExisting: false,
        },
      });
      if (res.outputPath) setInpaintSavedPath(res.outputPath);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsInferring(false);
    }
  };

  const batchPct =
    progress && progress.total > 0
      ? Math.round((progress.completed / progress.total) * 100)
      : 0;

  // Barra Filmstrip compacta reutilizada nas 3 ferramentas de imagem para maximizar espaço do canvas!
  const renderFilmstrip = () => (
    <div
      className={`flex items-center gap-2 rounded-2xl border px-3 py-2 transition-colors ${
        isDragging
          ? "border-[#06B6D4] bg-[#06B6D4]/10"
          : "border-[#232B3E] bg-[#111520]"
      }`}
    >
      <button
        onClick={onAddFiles}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white shadow-[0_0_16px_rgba(37,99,235,0.3)] hover:bg-[#3B82F6]"
      >
        <ImagePlus className="h-3.5 w-3.5" />
        <span>Adicionar Fotos</span>
      </button>

      {isLoadingFiles && (
        <div className="inline-flex shrink-0 items-center gap-1.5 px-2 text-xs text-[#60A5FA]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>Carregando...</span>
        </div>
      )}

      {files.length === 0 ? (
        <p className="truncate px-2 text-xs text-[#64748B]">
          Arraste imagens para qualquer lugar da janela ou clique em{" "}
          <strong className="text-[#CBD5E1]">Adicionar Fotos</strong> (PNG, JPG,
          WebP, SVG).
        </p>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-0.5">
          {files.map((item) => {
            const selected = item.path === activeFilePath;
            return (
              <div
                key={item.path}
                onClick={() => onSelectFile(item.path)}
                className={`group relative flex shrink-0 cursor-pointer items-center gap-2 rounded-xl border px-2 py-1.5 transition-all ${
                  selected
                    ? "border-[#2563EB] bg-[#2563EB]/20 text-white shadow-[0_0_14px_rgba(37,99,235,0.2)]"
                    : "border-[#232B3E] bg-[#090B10]/80 text-[#94A3B8] hover:border-[#3B82F6]/45 hover:text-white"
                }`}
              >
                <img
                  src={item.thumbnailDataUrl}
                  alt={item.fileName}
                  className="checkerboard-dark h-8 w-8 rounded-lg object-cover"
                />
                <div className="max-w-[130px]">
                  <p className="truncate text-[11px] font-medium">
                    {item.fileName}
                  </p>
                  <p className="font-mono-tech text-[9px] text-[#64748B]">
                    {item.width}×{item.height}
                  </p>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveFile(item.path);
                  }}
                  title="Remover da fila"
                  className="rounded p-0.5 text-[#64748B] opacity-0 transition-opacity hover:text-[#EF4444] group-hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {files.length > 0 && (
        <button
          onClick={onClearAll}
          title="Limpar fila de imagens"
          className="shrink-0 rounded-xl border border-[#232B3E] bg-[#090B10] p-2 text-[#94A3B8] hover:border-[#EF4444]/40 hover:text-[#FCA5A5]"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );

  return (
    <div className="flex h-full flex-col gap-3 overflow-hidden p-5">
      {/* Header + Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight text-[#F8FAFC]">
              Estúdio IA Local
            </h2>
            {runtime?.activeModelId && (
              <span className="font-mono-tech inline-flex items-center gap-1 rounded-full border border-[#06B6D4]/35 bg-[#06B6D4]/10 px-2 py-0.5 text-[10px] text-[#06B6D4]">
                <Zap className="h-2.5 w-2.5" />
                {runtime.activeProvider}
              </span>
            )}
          </div>
          <p className="text-xs text-[#94A3B8]">
            Recorte com IA + retoque manual com Pincel e Varinha Inteligente —
            100% offline na sua máquina.
          </p>
        </div>

        <div className="flex rounded-xl border border-[#232B3E] bg-[#111520] p-1">
          {(
            [
              ["remove-bg", "Remover Fundo & Refinar", Scissors],
              ["inpaint", "Borracha Mágica", Eraser],
              ["upscale", "Upscaler 2×", Sparkles],
              ["models", "Modelos & VRAM", HardDrive],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = subTab === id;
            return (
              <button
                key={id}
                onClick={() => setSubTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                  active
                    ? "bg-[#2563EB] text-white shadow-[0_0_14px_rgba(37,99,235,0.35)]"
                    : "text-[#94A3B8] hover:text-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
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

      {/* SUB-TAB 1: REMOVER FUNDO & EDITOR INTERATIVO DE MÁSCARA */}
      {subTab === "remove-bg" && (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          {renderFilmstrip()}

          <div className="grid min-h-0 flex-1 grid-cols-12 gap-4">
            {/* Palco Amplo (8/12 colunas): CutoutEditorCanvas */}
            <div className="col-span-8 flex min-h-0 flex-col">
              {editorSource ? (
                <CutoutEditorCanvas
                  originalDataUrl={
                    bgPreview?.beforeDataUrl ?? editorSource.dataUrl
                  }
                  initialMaskDataUrl={bgPreview?.maskDataUrl ?? null}
                  inspectBg={inspectBg}
                  onInspectBgChange={setInspectBg}
                  onMaskChange={handleMaskUpdated}
                  isInferring={isInferring}
                  providerBadge={
                    bgPreview
                      ? `${bgPreview.providerUsed} • ${bgPreview.inferenceMs} ms`
                      : null
                  }
                  dimensionsLabel={`${editorSource.width}×${editorSource.height}`}
                />
              ) : (
                <button
                  onClick={onAddFiles}
                  className="checkerboard-dark flex h-full w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#232B3E] p-8 text-center transition-colors hover:border-[#2563EB]/60"
                >
                  {isLoadingSource ? (
                    <Loader2 className="mb-3 h-9 w-9 animate-spin text-[#06B6D4]" />
                  ) : (
                    <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#2563EB]/15 text-[#60A5FA]">
                      <Scissors className="h-7 w-7" />
                    </div>
                  )}
                  <p className="text-base font-semibold text-[#F8FAFC]">
                    {isLoadingSource
                      ? "Carregando foto em alta definição..."
                      : "Arraste uma foto aqui ou clique para abrir"}
                  </p>
                  <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#94A3B8]">
                    1. Clique em <strong className="text-[#60A5FA]">Recortar com IA</strong>{" "}
                    para remover o fundo na hora.
                    <br />
                    2. Use o <strong className="text-[#34D399]">Pincel Restaurar</strong>,{" "}
                    <strong className="text-[#F87171]">Pincel Apagar</strong> ou a{" "}
                    <strong className="text-[#06B6D4]">Varinha Inteligente</strong>{" "}
                    para corrigir qualquer detalhe.
                  </p>
                </button>
              )}
            </div>

            {/* Painel Guiado em 3 Passos (4/12 colunas) */}
            <div className="col-span-4 flex min-h-0 flex-col rounded-2xl border border-[#232B3E] bg-[#111520]">
              <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
                {/* PASSO 1: IA */}
                <div className="rounded-xl border border-[#232B3E] bg-[#090B10]/80 p-3.5">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="flex items-center gap-2 text-xs font-semibold text-white">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#2563EB] text-[10px] font-bold">
                        1
                      </span>
                      Recorte Automático com IA
                    </span>
                    <button
                      onClick={() => setShowAdvancedAi((v) => !v)}
                      className="inline-flex items-center gap-1 text-[10px] text-[#94A3B8] hover:text-white"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      <span>Ajustes</span>
                      {showAdvancedAi ? (
                        <ChevronUp className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                    </button>
                  </div>

                  <select
                    value={bgModelId}
                    onChange={(e) => setBgModelId(e.target.value)}
                    className="w-full rounded-lg border border-[#232B3E] bg-[#111520] px-2.5 py-2 text-xs text-white focus:border-[#2563EB] focus:outline-none"
                  >
                    {bgModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.approxMb} MB) —{" "}
                        {m.installed ? "Pronto ✓" : "Baixar"}
                      </option>
                    ))}
                  </select>

                  {currentBgModel && !currentBgModel.installed ? (
                    <div className="mt-2.5 rounded-lg border border-[#2563EB]/40 bg-[#2563EB]/10 p-2.5">
                      {downloads[currentBgModel.id] &&
                      downloads[currentBgModel.id].stage !== "done" ? (
                        <div className="space-y-1">
                          <div className="flex justify-between text-[10px] text-[#60A5FA]">
                            <span>
                              {downloads[currentBgModel.id].stage ===
                              "verifying"
                                ? "Validando SHA-256..."
                                : "Baixando modelo..."}
                            </span>
                            <span className="font-mono-tech">
                              {downloads[currentBgModel.id].percent}%
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-[#090B10]">
                            <div
                              className="h-full bg-[#06B6D4] transition-all"
                              style={{
                                width: `${downloads[currentBgModel.id].percent}%`,
                              }}
                            />
                          </div>
                        </div>
                      ) : (
                        <button
                          onClick={() => handleDownloadModel(currentBgModel.id)}
                          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#3B82F6]"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>
                            Baixar {currentBgModel.name} (
                            {currentBgModel.approxMb} MB)
                          </span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <button
                      onClick={handleRunBgAi}
                      disabled={
                        isInferring ||
                        isBatchRunning ||
                        !activeFilePath ||
                        !currentBgModel?.installed
                      }
                      className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0284C7] px-3 py-2.5 text-xs font-semibold text-white shadow-[0_0_20px_rgba(37,99,235,0.35)] transition-all hover:brightness-110 disabled:opacity-40"
                    >
                      {isInferring ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Scissors className="h-4 w-4" />
                      )}
                      <span>
                        {bgPreview
                          ? "Refazer Recorte com IA"
                          : "Recortar Fundo com IA"}
                      </span>
                    </button>
                  )}

                  {showAdvancedAi && (
                    <div className="mt-3 space-y-2 border-t border-[#232B3E] pt-2.5">
                      <label className="flex cursor-pointer items-center justify-between text-[11px]">
                        <span className="flex items-center gap-1.5 text-[#CBD5E1]">
                          <Zap className="h-3 w-3 text-[#06B6D4]" />
                          Usar GPU (DirectML)
                        </span>
                        <input
                          type="checkbox"
                          checked={preferGpu}
                          onChange={(e) => setPreferGpu(e.target.checked)}
                          className="h-3.5 w-3.5 accent-[#2563EB]"
                        />
                      </label>
                      <label className="flex cursor-pointer items-center justify-between text-[11px]">
                        <span className="text-[#CBD5E1]">
                          Defringe (limpar halo nas bordas)
                        </span>
                        <input
                          type="checkbox"
                          checked={defringe}
                          onChange={(e) => setDefringe(e.target.checked)}
                          className="h-3.5 w-3.5 accent-[#2563EB]"
                        />
                      </label>
                      <div>
                        <div className="flex justify-between text-[10px] text-[#94A3B8]">
                          <span>Suavidade da borda IA</span>
                          <span className="font-mono-tech">
                            {Math.round(edgeSoftness * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={Math.round(edgeSoftness * 100)}
                          onChange={(e) =>
                            setEdgeSoftness(Number(e.target.value) / 100)
                          }
                          className="w-full"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* PASSO 2: DICA DE REFINO + FUNDO DE SAÍDA */}
                <div className="space-y-3 rounded-xl border border-[#232B3E] bg-[#090B10]/80 p-3.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#06B6D4] text-[10px] font-bold text-[#041820]">
                      2
                    </span>
                    Refino & Fundo de Saída
                  </div>

                  <p className="text-[11px] leading-relaxed text-[#94A3B8]">
                    Errou um detalhe? Use os botões acima da imagem:{" "}
                    <strong className="text-[#34D399]">Restaurar</strong>,{" "}
                    <strong className="text-[#F87171]">Apagar</strong> ou{" "}
                    <strong className="text-[#06B6D4]">Selecionar</strong> por
                    clique inteligente.
                  </p>

                  {/* Modo de fundo final */}
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ["transparent", "Transparente"],
                        ["solid", "Cor Sólida"],
                        ["preset", "Catálogo"],
                      ] as const
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        onClick={() => setOutputBgMode(m)}
                        className={`rounded-lg border py-1.5 text-[11px] font-medium transition-colors ${
                          outputBgMode === m
                            ? "border-[#2563EB] bg-[#2563EB]/20 text-white"
                            : "border-[#232B3E] bg-[#111520] text-[#94A3B8] hover:text-white"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {outputBgMode === "solid" && (
                    <div className="flex items-center justify-between rounded-lg border border-[#232B3E] bg-[#111520] px-2.5 py-1.5">
                      <span className="text-[11px] text-[#94A3B8]">
                        Cor do fundo
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={solidBgHex}
                          onChange={(e) => setSolidBgHex(e.target.value)}
                          className="h-6 w-8 cursor-pointer rounded border border-[#232B3E] bg-transparent"
                        />
                        <span className="font-mono-tech text-[11px] text-[#CBD5E1]">
                          {solidBgHex.toUpperCase()}
                        </span>
                      </div>
                    </div>
                  )}

                  {outputBgMode === "preset" && (
                    <div className="space-y-1.5">
                      <label className="flex items-center gap-1.5 text-[11px] text-[#60A5FA]">
                        <Layers className="h-3.5 w-3.5" />
                        <span>Preset do Padronizador</span>
                      </label>
                      <select
                        value={selectedPresetId}
                        onChange={(e) => setSelectedPresetId(e.target.value)}
                        className="w-full rounded-lg border border-[#232B3E] bg-[#111520] px-2.5 py-1.5 text-xs text-white"
                      >
                        {BUILTIN_PRODUCT_PRESETS.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.tag})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {outputBgMode !== "preset" && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-[10px] text-[#94A3B8]">
                          Formato
                        </label>
                        <select
                          value={bgOutputFormat}
                          onChange={(e) =>
                            setBgOutputFormat(
                              e.target.value as "png" | "webp" | "jpg"
                            )
                          }
                          className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#111520] px-2 py-1.5 text-xs text-white"
                        >
                          <option value="png">PNG (Alpha)</option>
                          <option value="webp">WEBP (Alpha)</option>
                          <option value="jpg">JPG</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] text-[#94A3B8]">
                          Qualidade
                        </label>
                        <input
                          type="number"
                          min={50}
                          max={100}
                          value={bgQuality}
                          onChange={(e) => setBgQuality(Number(e.target.value))}
                          className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#111520] px-2 py-1.5 text-xs text-white"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* PASSO 3: DESTINO & CONFIRMAÇÃO */}
                <div className="space-y-2 rounded-xl border border-[#232B3E] bg-[#090B10]/80 p-3.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#10B981] text-[10px] font-bold text-[#051B11]">
                      3
                    </span>
                    Pasta de Destino
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      readOnly
                      value={outputDir}
                      placeholder="Escolha onde salvar..."
                      className="font-mono-tech min-w-0 flex-1 rounded-lg border border-[#232B3E] bg-[#111520] px-2.5 py-1.5 text-[11px] text-[#CBD5E1]"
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

                  {refinedSavedResult?.outputPath && (
                    <div className="rounded-lg border border-[#10B981]/40 bg-[#10B981]/10 p-2.5 text-[11px] text-[#34D399]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">
                          Salvo em resolução total ({refinedSavedResult.width}×
                          {refinedSavedResult.height})!
                        </span>
                        <button
                          onClick={() => openOutputFolder(outputDir)}
                          className="rounded-md bg-[#2563EB] px-2 py-1 text-[10px] font-medium text-white hover:bg-[#3B82F6]"
                        >
                          Abrir Pasta
                        </button>
                      </div>
                      <p className="font-mono-tech mt-1 truncate text-[10px] text-[#A7F3D0]">
                        {refinedSavedResult.outputPath}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Rodapé de Ações */}
              <div className="space-y-2 border-t border-[#232B3E] p-3.5">
                {isBatchRunning && progress && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] text-[#94A3B8]">
                      <span className="truncate">{progress.currentFile}</span>
                      <span className="font-mono-tech text-[#60A5FA]">
                        {batchPct}%
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-[#181E2E]">
                      <div
                        className="h-full bg-gradient-to-r from-[#2563EB] to-[#06B6D4] transition-all"
                        style={{ width: `${batchPct}%` }}
                      />
                    </div>
                  </div>
                )}

                <button
                  onClick={handleSaveRefinedCutout}
                  disabled={
                    isSavingRefined ||
                    isInferring ||
                    isBatchRunning ||
                    !activeFilePath ||
                    !editedMaskBase64
                  }
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#10B981] px-3 py-2.5 text-xs font-semibold text-[#051B11] shadow-[0_0_20px_rgba(16,185,129,0.3)] transition-all hover:bg-[#34D399] disabled:opacity-40"
                >
                  {isSavingRefined ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  <span>
                    {isMaskManuallyEdited
                      ? "Salvar Recorte Editado (Alta Res.)"
                      : "Salvar Foto Atual (Alta Res.)"}
                  </span>
                </button>

                {files.length > 1 && (
                  <button
                    onClick={handleRunBgBatch}
                    disabled={
                      isBatchRunning ||
                      isInferring ||
                      !currentBgModel?.installed
                    }
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#2563EB]/50 bg-[#2563EB]/15 px-3 py-2 text-xs font-semibold text-[#93C5FD] hover:bg-[#2563EB]/25 disabled:opacity-40"
                  >
                    {isBatchRunning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5 fill-current" />
                    )}
                    <span>Recortar Todas ({files.length} fotos) com IA</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: BORRACHA MÁGICA (LAMA INPAINTING) */}
      {subTab === "inpaint" && (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          {renderFilmstrip()}

          <div className="grid min-h-0 flex-1 grid-cols-12 gap-4">
            {/* Palco Amplo (8/12): Pintura em alta definição ou Antes/Depois */}
            <div className="col-span-8 flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[#232B3E] bg-[#111520]">
              {inpaintPreview ? (
                <>
                  <div className="flex items-center justify-between border-b border-[#232B3E] px-4 py-2">
                    <span className="text-xs font-medium text-[#06B6D4]">
                      Resultado LaMa ({inpaintPreview.providerUsed} •{" "}
                      {inpaintPreview.inferenceMs} ms)
                    </span>
                    <button
                      onClick={() => setInpaintPreview(null)}
                      className="rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#2563EB]"
                    >
                      Voltar ao Pincel
                    </button>
                  </div>
                  <div className="flex-1 p-3">
                    <BeforeAfterSlider
                      beforeUrl={inpaintPreview.beforeDataUrl}
                      afterUrl={inpaintPreview.afterDataUrl}
                      inspectBg="checker"
                      afterLabel="Objeto Apagado (LaMa)"
                    />
                  </div>
                </>
              ) : activeFileInfo && editorSource ? (
                <MaskPainterCanvas
                  imageDataUrl={editorSource.dataUrl}
                  imageWidth={editorSource.width}
                  imageHeight={editorSource.height}
                  brushSize={brushSize}
                  onBrushSizeChange={setBrushSize}
                  onMaskChange={setInpaintMaskBase64}
                />
              ) : (
                <button
                  onClick={onAddFiles}
                  className="checkerboard-dark flex h-full flex-col items-center justify-center p-6 text-center"
                >
                  <Eraser className="mb-3 h-9 w-9 text-[#06B6D4]" />
                  <p className="text-sm font-semibold text-white">
                    Borracha Mágica Local (LaMa ONNX)
                  </p>
                  <p className="mt-1 max-w-md text-xs text-[#94A3B8]">
                    Adicione uma imagem, pinte sobre fios, etiquetas, marcas
                    d&apos;água ou objetos indesejados e a IA reconstrói o fundo
                    na resolução original.
                  </p>
                </button>
              )}
            </div>

            {/* Controles da Borracha (4/12) */}
            <div className="col-span-4 flex min-h-0 flex-col rounded-2xl border border-[#232B3E] bg-[#111520] p-4">
              <div className="flex-1 space-y-4 overflow-y-auto">
                <div className="rounded-xl border border-[#232B3E] bg-[#090B10] p-3.5">
                  <p className="text-xs font-semibold text-white">
                    LaMa Large Mask Inpainting
                  </p>
                  <p className="mt-1 text-[11px] text-[#94A3B8]">
                    Licença Apache 2.0 • 198 MB • Reconstrói a área pintada em
                    CPU multi-core preservando 100% dos pixels ao redor.
                  </p>
                  {lamaModel && !lamaModel.installed && (
                    <button
                      onClick={() => handleDownloadModel("lama-inpaint")}
                      className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-medium text-white hover:bg-[#3B82F6]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>
                        {downloads["lama-inpaint"] &&
                        downloads["lama-inpaint"].stage !== "done"
                          ? `Baixando (${downloads["lama-inpaint"].percent}%)...`
                          : "Baixar LaMa (198 MB)"}
                      </span>
                    </button>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-[#94A3B8]">
                    Formato de saída
                  </label>
                  <select
                    value={inpaintFormat}
                    onChange={(e) =>
                      setInpaintFormat(e.target.value as "png" | "webp" | "jpg")
                    }
                    className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="png">PNG</option>
                    <option value="webp">WEBP</option>
                    <option value="jpg">JPG</option>
                  </select>
                </div>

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
                    className="rounded-lg border border-[#232B3E] bg-[#181E2E] px-2.5 py-1.5 text-[#60A5FA]"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                  </button>
                </div>

                {inpaintSavedPath && (
                  <div className="rounded-xl border border-[#10B981]/40 bg-[#10B981]/10 p-3 text-xs text-[#34D399]">
                    <p className="font-medium">
                      Imagem limpa salva com sucesso!
                    </p>
                    <button
                      onClick={() => openOutputFolder(outputDir)}
                      className="mt-2 inline-flex items-center gap-1 rounded-lg bg-[#2563EB] px-2.5 py-1 text-[11px] text-white"
                    >
                      <FolderOpen className="h-3 w-3" />
                      <span>Abrir Pasta</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-2 border-t border-[#232B3E] pt-3">
                <button
                  onClick={handleRunInpaintPreview}
                  disabled={
                    isInferring ||
                    !activeFilePath ||
                    !inpaintMaskBase64 ||
                    !lamaModel?.installed
                  }
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#06B6D4]/50 bg-[#06B6D4]/15 px-3 py-2 text-xs font-semibold text-[#67E8F9] hover:bg-[#06B6D4]/25 disabled:opacity-40"
                >
                  {isInferring ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Eraser className="h-3.5 w-3.5" />
                  )}
                  <span>Apagar Área Pintada (Preview)</span>
                </button>
                <button
                  onClick={handleSaveInpaint}
                  disabled={
                    isInferring ||
                    !activeFilePath ||
                    !inpaintMaskBase64 ||
                    !lamaModel?.installed
                  }
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-3 py-2.5 text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-40"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>Salvar Imagem Limpa</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: UPSCALER 2X */}
      {subTab === "upscale" && (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          {renderFilmstrip()}

          <div className="grid min-h-0 flex-1 grid-cols-12 gap-4">
            <div className="col-span-8 flex min-h-0 flex-col rounded-2xl border border-[#232B3E] bg-[#111520]">
              <div className="flex items-center justify-between border-b border-[#232B3E] px-4 py-2.5">
                <span className="text-xs font-medium text-[#94A3B8]">
                  Comparador Swin2SR 2×
                </span>
                {upPreview && (
                  <span className="font-mono-tech text-[11px] text-[#06B6D4]">
                    {upPreview.originalWidth}×{upPreview.originalHeight} →{" "}
                    {upPreview.outputWidth}×{upPreview.outputHeight}
                  </span>
                )}
              </div>
              <div className="relative flex-1 p-3">
                {upPreview ? (
                  <BeforeAfterSlider
                    beforeUrl={upPreview.beforeDataUrl}
                    afterUrl={upPreview.afterDataUrl}
                    inspectBg="checker"
                    beforeLabel={`Original (${upPreview.originalWidth}×${upPreview.originalHeight})`}
                    afterLabel={`Upscale 2× (${upPreview.outputWidth}×${upPreview.outputHeight})`}
                  />
                ) : (
                  <div className="checkerboard-dark flex h-full w-full flex-col items-center justify-center rounded-xl border border-[#232B3E] p-6 text-center">
                    <Sparkles className="mb-3 h-8 w-8 text-[#60A5FA]" />
                    <p className="text-sm font-medium text-[#F8FAFC]">
                      Upscaler 2× com Nitidez (Swin2SR)
                    </p>
                    <p className="mt-1 max-w-xs text-xs text-[#94A3B8]">
                      Dobra a resolução de fotos pequenas processando em blocos
                      seguros de 128px na GPU sem estourar VRAM.
                    </p>
                  </div>
                )}
                {isInferring && (
                  <div className="absolute inset-3 flex flex-col items-center justify-center rounded-xl bg-[#090B10]/80 backdrop-blur-xs">
                    <Loader2 className="mb-2 h-7 w-7 animate-spin text-[#60A5FA]" />
                    <p className="text-xs font-medium text-white">
                      Aumentando resolução 2× com IA...
                    </p>
                  </div>
                )}
              </div>
              {upPreview && (
                <div className="font-mono-tech flex items-center justify-between border-t border-[#232B3E] px-4 py-2 text-[11px] text-[#94A3B8]">
                  <span className="text-[#06B6D4]">
                    {upPreview.providerUsed}
                  </span>
                  <span>{upPreview.inferenceMs} ms</span>
                </div>
              )}
            </div>

            <div className="col-span-4 flex min-h-0 flex-col rounded-2xl border border-[#232B3E] bg-[#111520] p-4">
              <div className="flex-1 space-y-4">
                <div className="rounded-xl border border-[#232B3E] bg-[#090B10] p-3.5">
                  <p className="text-xs font-semibold text-white">
                    Swin2SR Classical SR 2×
                  </p>
                  <p className="mt-1 text-[11px] text-[#94A3B8]">
                    Licença Apache 2.0 • 52 MB • Tiling 128×128 com sobreposição
                    suave e preservação de transparência.
                  </p>
                  {upscaleModel && !upscaleModel.installed && (
                    <button
                      onClick={() => handleDownloadModel("swin2sr-x2")}
                      className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-medium text-white hover:bg-[#3B82F6]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>
                        {downloads["swin2sr-x2"] &&
                        downloads["swin2sr-x2"].stage !== "done"
                          ? `Baixando (${downloads["swin2sr-x2"].percent}%)...`
                          : "Baixar Swin2SR 2× (52 MB)"}
                      </span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-[#94A3B8]">
                      Formato
                    </label>
                    <select
                      value={upOutputFormat}
                      onChange={(e) =>
                        setUpOutputFormat(
                          e.target.value as "png" | "webp" | "jpg"
                        )
                      }
                      className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="png">PNG</option>
                      <option value="webp">WEBP</option>
                      <option value="jpg">JPG</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[#94A3B8]">
                      Qualidade
                    </label>
                    <input
                      type="number"
                      min={60}
                      max={100}
                      value={upQuality}
                      onChange={(e) => setUpQuality(Number(e.target.value))}
                      className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                </div>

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
                    className="rounded-lg border border-[#232B3E] bg-[#181E2E] px-2.5 py-1.5 text-[#60A5FA]"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-2 border-t border-[#232B3E] pt-3">
                <button
                  onClick={handleRunUpscalePreview}
                  disabled={
                    isInferring ||
                    isBatchRunning ||
                    !activeFilePath ||
                    !upscaleModel?.installed
                  }
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#06B6D4]/50 bg-[#06B6D4]/15 px-3 py-2 text-xs font-semibold text-[#67E8F9] hover:bg-[#06B6D4]/25 disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Gerar Preview 2×</span>
                </button>
                <button
                  onClick={handleRunUpscaleBatch}
                  disabled={
                    isBatchRunning ||
                    isInferring ||
                    files.length === 0 ||
                    !upscaleModel?.installed
                  }
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-3 py-2.5 text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-40"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Upscale {files.length || ""} imagem(ns) 2×</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 4: MODEL MANAGER & VRAM */}
      {subTab === "models" && (
        <div className="flex-1 space-y-4 overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#06B6D4]/35 bg-[#111520] p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#06B6D4]/15 text-[#06B6D4]">
                <Cpu className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">
                  Runtime ONNX:{" "}
                  <span className="text-[#06B6D4]">
                    {runtime?.activeModelId
                      ? `${runtime.activeModelId} (${runtime.activeProvider})`
                      : "VRAM Livre (nenhum modelo carregado)"}
                  </span>
                </p>
                <p className="font-mono-tech text-[11px] text-[#94A3B8]">
                  Pasta segura (preservada em updates):{" "}
                  {runtime?.modelsDirectory ?? "—"}
                </p>
              </div>
            </div>

            <button
              onClick={handleUnloadVram}
              disabled={!runtime?.activeModelId}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#232B3E] bg-[#181E2E] px-3.5 py-2 text-xs font-medium text-[#F8FAFC] hover:border-[#EF4444]/50 hover:text-[#FCA5A5] disabled:opacity-40"
            >
              <ZapOff className="h-3.5 w-3.5" />
              <span>Liberar VRAM</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {models.map((model) => {
              const dl = downloads[model.id];
              const isDownloading =
                dl && (dl.stage === "downloading" || dl.stage === "verifying");

              return (
                <div
                  key={model.id}
                  className="flex flex-col justify-between rounded-2xl border border-[#232B3E] bg-[#111520] p-5"
                >
                  <div>
                    <div className="mb-2 flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-semibold text-white">
                            {model.name}
                          </h3>
                          {model.recommended && (
                            <span className="rounded-full bg-[#2563EB]/20 px-2 py-0.5 text-[10px] font-medium text-[#60A5FA]">
                              Recomendado
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
                          {model.description}
                        </p>
                      </div>
                      {model.installed && (
                        <CheckCircle2 className="h-5 w-5 shrink-0 text-[#10B981]" />
                      )}
                    </div>

                    <div className="font-mono-tech mt-3 flex flex-wrap gap-1.5 text-[10px]">
                      <span className="rounded-md bg-[#10B981]/12 px-2 py-0.5 text-[#34D399]">
                        {model.license}
                      </span>
                      <span className="rounded-md bg-[#06B6D4]/12 px-2 py-0.5 text-[#06B6D4]">
                        {model.vramEstimate}
                      </span>
                      <span className="rounded-md bg-[#181E2E] px-2 py-0.5 text-[#94A3B8]">
                        {model.installed
                          ? formatBytes(model.installedBytes)
                          : `~${model.approxMb} MB`}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#181E2E] px-2 py-0.5 text-[#64748B]">
                        <ShieldCheck className="h-3 w-3 text-[#10B981]" />
                        SHA256:{model.sha256Short}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 border-t border-[#232B3E] pt-3">
                    {isDownloading ? (
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[11px] text-[#60A5FA]">
                          <span>
                            {dl.stage === "verifying"
                              ? "Validando hash criptográfico SHA-256..."
                              : `Baixando (${formatBytes(dl.downloadedBytes)} / ${formatBytes(dl.totalBytes)})`}
                          </span>
                          <span className="font-mono-tech">{dl.percent}%</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-[#090B10]">
                          <div
                            className="h-full bg-gradient-to-r from-[#2563EB] to-[#06B6D4] transition-all"
                            style={{ width: `${dl.percent}%` }}
                          />
                        </div>
                      </div>
                    ) : model.installed ? (
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-[#34D399]">
                          Pronto para uso 100% offline
                        </span>
                        <button
                          onClick={() => handleDeleteModel(model.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#181E2E] px-2.5 py-1.5 text-xs text-[#94A3B8] hover:border-[#EF4444]/40 hover:text-[#FCA5A5]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Remover</span>
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => handleDownloadModel(model.id)}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B82F6]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Baixar Modelo ({model.approxMb} MB)</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
